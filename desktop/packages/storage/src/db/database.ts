import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DatabaseHealthReport } from '@fjnu-schedule/core'
import {
  LATEST_SCHEMA_VERSION,
  SCHEMA_COLUMN_SPECS,
  SCHEMA_META_DDL,
  SCHEMA_V2_DDL,
  SCHEMA_V3_DDL,
  SCHEMA_V4_DDL,
} from './schema.js'

export type SqliteEngine = 'better-sqlite3' | 'sql.js'
export type SqlParam = string | number | null | Uint8Array

/** sql.js 为纯内存引擎，落盘以整库导出方式实现，因此合并写入以避免逐语句全库重写。 */
const SQLJS_PERSIST_DEBOUNCE_MS = 150

/** SQLite WAL 模式的附属文件后缀。 */
const WAL_SIDECAR_SUFFIXES = ['-wal', '-shm'] as const

/** 一次结构迁移：`up` 在独立事务内执行，成功后才写入版本号。 */
interface MigrationStep {
  version: number
  description: string
  up: () => void
}

export interface SqliteAdapter {
  readonly engine: SqliteEngine
  exec(sql: string): void
  run(sql: string, params?: SqlParam[]): { changes: number; lastInsertRowid: number }
  get<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T[]
  transaction<T>(fn: () => T): T
  /** 立即把内存中的改动写入磁盘；better-sqlite3 无需实现。 */
  flush(): void
  journalMode(): string
  close(): void
}

/**
 * 回退到 sql.js 之前必须确认没有未合并的 WAL。
 *
 * sql.js 只能读取主库文件，看不到 `-wal` 中已提交的事务；若此时以内存镜像整库覆盖主库，
 * 会同时把 WAL 里的新数据抹掉，并留下与主库不匹配的 `-wal`，下次以 better-sqlite3 打开时
 * 会重放旧帧导致数据损坏。因此这里选择拒绝打开并给出可执行的修复提示，绝不改写原库。
 */
function assertNoPendingWal(dbPath: string): void {
  const walPath = `${dbPath}-wal`
  if (!existsSync(walPath)) {
    removeWalSidecars(dbPath)
    return
  }
  const size = statSync(walPath).size
  if (size > 0) {
    throw new Error(
      `检测到未合并的 WAL 日志（${walPath}，${size} 字节），sql.js 回退引擎无法读取其中已提交的数据。` +
        '请先在 desktop 目录执行 `pnpm rebuild better-sqlite3` 恢复原生驱动后重开应用；' +
        '或用 sqlite3 命令行执行 `PRAGMA wal_checkpoint(TRUNCATE);` 合并日志后重试。',
    )
  }
  removeWalSidecars(dbPath)
}

function removeWalSidecars(dbPath: string): void {
  for (const suffix of WAL_SIDECAR_SUFFIXES) {
    const sidecar = `${dbPath}${suffix}`
    if (existsSync(sidecar)) {
      rmSync(sidecar, { force: true })
    }
  }
}

/** 缓存语句的最小结构：只需要执行与取行，不关心 better-sqlite3 的泛型绑定元组。 */
interface CachedStatement {
  run(...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint }
  get(...params: SqlParam[]): unknown
  all(...params: SqlParam[]): unknown[]
}

function createBetterSqliteAdapter(dbPath: string): SqliteAdapter {
  const localRequire = createRequire(import.meta.url)
  const BetterSqlite3 = localRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db = new BetterSqlite3(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  db.prepare('SELECT 1 AS ok').get()

  let fatalError: string | null = null
  let closed = false

  // 语句缓存：better-sqlite3 的 prepare 有解析开销，而仓储层大量复用同一批 SQL。
  // 上限 128 条，超出后按插入顺序淘汰最旧的一条（SQL 文本种类有限，不会无限增长）。
  // 只用结构类型描述缓存里的语句：better-sqlite3 的 Statement 是按绑定参数泛型化的，
  // 直接取 ReturnType<typeof db.prepare> 会把参数固定成 unknown 元组，导致展开 SqlParam[] 报错。
  const statementCache = new Map<string, CachedStatement>()
  const STATEMENT_CACHE_LIMIT = 128

  const prepareCached = (sql: string): CachedStatement => {
    const cached = statementCache.get(sql)
    if (cached) {
      return cached
    }
    const statement = db.prepare(sql) as unknown as CachedStatement
    if (statementCache.size >= STATEMENT_CACHE_LIMIT) {
      const oldest = statementCache.keys().next()
      if (!oldest.done) {
        statementCache.delete(oldest.value)
      }
    }
    statementCache.set(sql, statement)
    return statement
  }

  const assertUsable = (): void => {
    if (closed) {
      throw new Error('数据库连接已关闭，无法继续执行查询。')
    }
    if (fatalError) {
      throw new Error(`数据库连接已损坏：${fatalError}。请重启应用以重新打开数据库。`)
    }
  }

  return {
    engine: 'better-sqlite3',
    exec(sql: string) {
      assertUsable()
      db.exec(sql)
    },
    run(sql: string, params: SqlParam[] = []) {
      assertUsable()
      const info = prepareCached(sql).run(...params)
      return {
        changes: info.changes,
        lastInsertRowid: Number(info.lastInsertRowid),
      }
    },
    get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      assertUsable()
      return prepareCached(sql).get(...params) as T | undefined
    },
    all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      assertUsable()
      return prepareCached(sql).all(...params) as T[]
    },
    transaction<T>(fn: () => T): T {
      assertUsable()
      const tx = db.transaction(fn)
      try {
        return tx()
      } catch (error) {
        // better-sqlite3 会自行回滚；若事务仍未结束，说明回滚失败，连接不可继续使用。
        if (db.inTransaction) {
          try {
            db.exec('ROLLBACK')
          } catch (rollbackError) {
            fatalError =
              rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
          }
        }
        throw error
      }
    },
    flush() {
      // better-sqlite3 每次语句即落盘，无需额外刷新。
    },
    journalMode() {
      const row = db.pragma('journal_mode', { simple: true })
      return String(row)
    },
    close() {
      if (closed) return
      closed = true
      // 语句句柄依赖连接，必须先释放缓存再关闭连接。
      statementCache.clear()
      db.close()
    },
  }
}

function resolveSqlJsAssets(localRequire: NodeRequire): { jsPath: string; wasmPath: string } {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    const packagedDir = join(resourcesPath, 'sql.js')
    const packagedJs = join(packagedDir, 'sql-wasm.js')
    const packagedWasm = join(packagedDir, 'sql-wasm.wasm')
    if (existsSync(packagedJs) && existsSync(packagedWasm)) {
      return { jsPath: packagedJs, wasmPath: packagedWasm }
    }
  }
  const wasmPath = localRequire.resolve('sql.js/dist/sql-wasm.wasm')
  const jsPath = localRequire.resolve('sql.js')
  return {
    jsPath: jsPath.includes('app.asar') ? jsPath.replace('app.asar', 'app.asar.unpacked') : jsPath,
    wasmPath: wasmPath.includes('app.asar')
      ? wasmPath.replace('app.asar', 'app.asar.unpacked')
      : wasmPath,
  }
}

async function createSqlJsAdapter(
  dbPath: string,
  persistDebounceMs: number = SQLJS_PERSIST_DEBOUNCE_MS,
): Promise<SqliteAdapter> {
  const localRequire = createRequire(import.meta.url)
  const { jsPath, wasmPath } = resolveSqlJsAssets(localRequire)
  const loaded = localRequire(jsPath) as
    | typeof import('sql.js').default
    | { default: typeof import('sql.js').default }
  const initSqlJs = typeof loaded === 'function' ? loaded : loaded.default
  const wasmBuf = readFileSync(wasmPath)
  const wasmBinary = wasmBuf.buffer.slice(
    wasmBuf.byteOffset,
    wasmBuf.byteOffset + wasmBuf.byteLength,
  ) as ArrayBuffer
  const SQL = await initSqlJs({
    wasmBinary,
  })

  // 回退引擎无法读取 WAL 中已提交的事务，必须在此之前确认没有未合并日志。
  assertNoPendingWal(dbPath)

  const initialBuffer = existsSync(dbPath) ? readFileSync(dbPath) : undefined
  const db = initialBuffer ? new SQL.Database(initialBuffer) : new SQL.Database()
  db.run('PRAGMA foreign_keys = ON;')
  db.run('PRAGMA busy_timeout = 5000;')
  // 导出的镜像固定为 rollback journal 模式，避免后续以 better-sqlite3 打开时重放陈旧 WAL 帧。
  db.run('PRAGMA journal_mode = DELETE;')

  let txDepth = 0
  let dirty = false
  let flushTimer: NodeJS.Timeout | null = null
  let fatalError: string | null = null
  let closed = false

  const persist = (): void => {
    const data = db.export()
    const tempPath = `${dbPath}.tmp`
    writeFileSync(tempPath, Buffer.from(data))
    renameSync(tempPath, dbPath)
    // 整库覆盖后，任何残留的 WAL 附属文件都会与主库不一致，必须一并清除。
    removeWalSidecars(dbPath)
    dirty = false
  }

  const flush = (): void => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (dirty) {
      persist()
    }
  }

  const schedulePersist = (): void => {
    dirty = true
    if (persistDebounceMs <= 0) {
      persist()
      return
    }
    if (flushTimer) {
      return
    }
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (dirty) {
        persist()
      }
    }, persistDebounceMs)
    flushTimer.unref?.()
  }

  const assertUsable = (): void => {
    if (closed) {
      throw new Error('数据库连接已关闭，无法继续执行查询。')
    }
    if (fatalError) {
      throw new Error(`数据库连接已损坏：${fatalError}。请重启应用以重新打开数据库。`)
    }
  }

  return {
    engine: 'sql.js',
    exec(sql: string) {
      assertUsable()
      db.exec(sql)
      if (txDepth === 0) {
        schedulePersist()
      }
    },
    run(sql: string, params: SqlParam[] = []) {
      assertUsable()
      db.run(sql, params)
      const changesRow = db.exec('SELECT changes() AS changes, last_insert_rowid() AS lastId')
      const values = changesRow[0]?.values[0]
      if (txDepth === 0) {
        schedulePersist()
      }
      return {
        changes: Number(values?.[0] ?? 0),
        lastInsertRowid: Number(values?.[1] ?? 0),
      }
    },
    get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      assertUsable()
      const stmt = db.prepare(sql)
      try {
        stmt.bind(params)
        if (!stmt.step()) {
          return undefined
        }
        return stmt.getAsObject() as T
      } finally {
        stmt.free()
      }
    },
    all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      assertUsable()
      const stmt = db.prepare(sql)
      const rows: T[] = []
      try {
        stmt.bind(params)
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T)
        }
        return rows
      } finally {
        stmt.free()
      }
    },
    transaction<T>(fn: () => T): T {
      assertUsable()
      const isOuter = txDepth === 0
      if (isOuter) {
        db.run('BEGIN')
      }
      txDepth += 1
      try {
        const result = fn()
        txDepth -= 1
        if (isOuter) {
          db.run('COMMIT')
          // 事务提交是持久化边界：立即落盘，避免崩溃时丢失已提交的整批改动。
          flush()
        }
        return result
      } catch (error) {
        txDepth -= 1
        if (isOuter) {
          try {
            db.run('ROLLBACK')
          } catch (rollbackError) {
            // 回滚失败意味着内存库状态不可信，标记为不可用，避免后续写入污染磁盘镜像。
            fatalError =
              rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
          }
        }
        throw error
      }
    },
    flush() {
      flush()
    },
    journalMode() {
      const result = db.exec('PRAGMA journal_mode')
      const value = result[0]?.values[0]?.[0]
      return value === undefined ? 'unknown' : String(value)
    },
    close() {
      if (closed) return
      closed = true
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      try {
        if (dirty) {
          persist()
        }
      } finally {
        db.close()
      }
    },
  }
}

/** 打开适配器的结果：`fallbackReason` 记录回退到 sql.js 的原因，正常为 null。 */
export interface OpenedSqliteAdapter {
  adapter: SqliteAdapter
  fallbackReason: string | null
}

export interface OpenSqliteAdapterOptions {
  /** 强制使用某个引擎；默认优先 better-sqlite3，失败后回退 sql.js。 */
  preferEngine?: SqliteEngine
  /**
   * sql.js 的落盘去抖窗口（毫秒）。默认 150ms 合并连续写入；
   * 传 0 表示每条语句后立即整库落盘，用于认证库这类「写入极少但每条都必须落地」的场景。
   */
  persistDebounceMs?: number
}

/**
 * 打开一个 SQLite 适配器（供桌面业务库与认证库共用）。
 *
 * 业务库与认证库此前各自实现了一份 better-sqlite3/sql.js 适配器，导致修复只在其中一侧生效：
 * 认证库缺 WAL 前置检查、缺回滚失败标记、缺语句缓存。抽成单一工厂后两侧共享同一套可靠性处理。
 */
export async function openSqliteAdapter(
  dbPath: string,
  options: OpenSqliteAdapterOptions = {},
): Promise<OpenedSqliteAdapter> {
  let adapter: SqliteAdapter | null = null
  let fallbackReason: string | null = null

  if (options.preferEngine !== 'sql.js') {
    try {
      adapter = createBetterSqliteAdapter(dbPath)
    } catch (error) {
      fallbackReason = error instanceof Error ? error.message : String(error)
    }
  }

  if (!adapter) {
    adapter = await createSqlJsAdapter(dbPath, options.persistDebounceMs)
  }

  return { adapter, fallbackReason }
}

/**
 * 桌面端唯一 SQLite 数据库实例。
 * 优先加载 better-sqlite3 原生驱动，若 ABI 或原生环境不可用则自动回退至零编译依赖的 sql.js (WASM)。
 */
export class DesktopDatabase {
  private readonly adapter: SqliteAdapter
  public readonly databasePath: string
  public readonly fallbackReason: string | null

  private constructor(adapter: SqliteAdapter, databasePath: string, fallbackReason: string | null) {
    this.adapter = adapter
    this.databasePath = databasePath
    this.fallbackReason = fallbackReason
  }

  static async open(
    dbPath: string,
    options: { preferEngine?: SqliteEngine } = {},
  ): Promise<DesktopDatabase> {
    mkdirSync(dirname(dbPath), { recursive: true })

    const { adapter, fallbackReason } = await openSqliteAdapter(dbPath, {
      preferEngine: options.preferEngine,
    })

    const instance = new DesktopDatabase(adapter, dbPath, fallbackReason)
    try {
      instance.runMigrations()
    } catch (error) {
      // 迁移失败时关闭句柄，避免 sql.js 回退引擎把半成品内存库留在内存中继续被写入。
      try {
        adapter.close()
      } catch {
        // 关闭失败不掩盖原始迁移错误。
      }
      throw error
    }
    return instance
  }

  get engine(): SqliteEngine {
    return this.adapter.engine
  }

  private migrationSteps(): MigrationStep[] {
    return [
      {
        version: 2,
        description: '基线：12 张业务表与索引',
        up: () => {
          this.adapter.exec(SCHEMA_V2_DDL)
          const existingSettings = this.adapter.get<{ id: number }>(
            'SELECT id FROM app_settings WHERE id = 0',
          )
          if (!existingSettings) {
            this.adapter.run(
              'INSERT INTO app_settings (id, active_semester_id, preferences_json) VALUES (0, NULL, ?)',
              ['{}'],
            )
          }
        },
      },
      {
        version: 3,
        description: '结构对账：补齐缺失列、清理悬空覆盖规则并安装级联触发器',
        up: () => {
          this.reconcileColumns()
          this.adapter.exec(SCHEMA_V3_DDL)
        },
      },
      {
        version: 4,
        description: '业务不变式下沉：修正存量脏数据并安装星期/节次/周次校验触发器',
        up: () => {
          this.adapter.exec(SCHEMA_V4_DDL)
        },
      },
    ]
  }

  /**
   * 按版本号逐步执行迁移。
   *
   * 旧实现只在 DDL（全部 `IF NOT EXISTS`）后抬高 `schema_version`，历史库缺少的列与约束永远不会被补上。
   * 现在每一步在自己的事务里执行，成功后才写版本号；失败则整步回滚，版本号保持不变，下次启动可重试。
   */
  private runMigrations(): void {
    this.adapter.exec(SCHEMA_META_DDL)
    const currentVersion = this.getSchemaVersion()
    if (currentVersion > LATEST_SCHEMA_VERSION) {
      throw new Error(
        `数据库结构版本（v${currentVersion}）高于当前应用支持的 v${LATEST_SCHEMA_VERSION}，请升级应用后再打开。`,
      )
    }

    for (const step of this.migrationSteps()) {
      if (step.version <= currentVersion) continue
      this.transaction(() => {
        step.up()
        this.writeSchemaVersion(step.version)
      })
    }
  }

  private writeSchemaVersion(version: number): void {
    this.adapter.run(
      `INSERT INTO schema_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['schema_version', String(version), Date.now()],
    )
  }

  /**
   * 结构对账：把历史库中缺失的列按当前 schema 补齐。
   *
   * 只做可安全追加的列（`ALTER TABLE ADD COLUMN` 的限制由 SQLite 判定）；若某列无法追加，
   * 抛出带表名/列名的错误而不是静默跳过，避免应用在结构不完整的库上继续写入。
   */
  private reconcileColumns(): void {
    for (const [table, specs] of Object.entries(SCHEMA_COLUMN_SPECS)) {
      const exists = this.adapter.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        [table],
      )
      if (!exists) continue
      const columns = new Set(
        this.adapter.all<{ name: string }>(`PRAGMA table_info(${table})`).map((row) => String(row.name)),
      )
      for (const spec of specs) {
        if (columns.has(spec.name)) continue
        try {
          this.adapter.exec(`ALTER TABLE ${table} ADD COLUMN ${spec.name} ${spec.ddl}`)
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new Error(`结构对账失败：无法为 ${table} 补齐列 ${spec.name}（${detail}）`)
        }
      }
    }
  }

  getSchemaVersion(): number {
    const row = this.adapter.get<{ value: string }>(
      'SELECT value FROM schema_meta WHERE key = ?',
      ['schema_version'],
    )
    return row ? Number(row.value) : 0
  }

  countSemesters(): number {
    const row = this.adapter.get<{ total: number }>('SELECT COUNT(*) AS total FROM semesters')
    return Number(row?.total ?? 0)
  }

  /**
   * 健康检查：只跑 `SELECT 1` 无法发现「只读挂载」「外键被关闭」「结构落后」这三类问题，
   * 因此额外做一次临时表写探针、读 `PRAGMA foreign_keys` 并比对结构版本。
   */
  healthCheck(): DatabaseHealthReport {
    const started = performance.now()
    try {
      const probe = this.adapter.get<{ ok: number }>('SELECT 1 AS ok')
      const foreignKeys = Number(
        this.adapter.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys ?? 0,
      )
      let writable = true
      try {
        // 对主库做一次无副作用的写探针：值不变但行被更新，changes 能证明库确实可写。
        const touched = this.adapter.run(
          'UPDATE schema_meta SET updated_at = updated_at WHERE key = ?',
          ['schema_version'],
        )
        writable = touched.changes > 0
      } catch {
        writable = false
      }
      const schemaVersion = this.getSchemaVersion()
      const latencyMs = Number((performance.now() - started).toFixed(2))
      const versionOk = schemaVersion === LATEST_SCHEMA_VERSION
      const ok = Number(probe?.ok) === 1 && foreignKeys === 1 && writable && versionOk
      const problems: string[] = []
      if (Number(probe?.ok) !== 1) problems.push('基础查询失败')
      if (foreignKeys !== 1) problems.push('外键约束未开启')
      if (!writable) problems.push('数据库不可写')
      if (!versionOk) {
        problems.push(
          `结构版本 v${schemaVersion} 与当前应用 v${LATEST_SCHEMA_VERSION} 不一致`,
        )
      }
      return {
        ok,
        engine: this.engine,
        databasePath: this.databasePath,
        schemaVersion,
        latestSchemaVersion: LATEST_SCHEMA_VERSION,
        foreignKeysEnabled: foreignKeys === 1,
        writable,
        latencyMs,
        checkedAt: Date.now(),
        journalMode: this.adapter.journalMode(),
        fallbackReason: this.fallbackReason,
        ...(problems.length > 0 ? { error: problems.join('；') } : {}),
      }
    } catch (error) {
      return {
        ok: false,
        engine: this.engine,
        databasePath: this.databasePath,
        schemaVersion: 0,
        latestSchemaVersion: LATEST_SCHEMA_VERSION,
        foreignKeysEnabled: false,
        writable: false,
        latencyMs: Number((performance.now() - started).toFixed(2)),
        checkedAt: Date.now(),
        journalMode: 'unknown',
        fallbackReason: this.fallbackReason,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** 立即把内存中的改动落盘；better-sqlite3 为空实现。 */
  flush(): void {
    this.adapter.flush()
  }

  journalMode(): string {
    return this.adapter.journalMode()
  }

  transaction<T>(fn: () => T): T {
    return this.adapter.transaction(fn)
  }

  exec(sql: string): void {
    this.adapter.exec(sql)
  }

  run(sql: string, params?: SqlParam[]): { changes: number; lastInsertRowid: number } {
    return this.adapter.run(sql, params)
  }

  get<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined {
    return this.adapter.get<T>(sql, params)
  }

  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T[] {
    return this.adapter.all<T>(sql, params)
  }

  close(): void {
    this.adapter.close()
  }
}
