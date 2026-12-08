import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { DatabaseHealthReport } from '@fjnu-schedule/core'
import { LATEST_SCHEMA_VERSION, SCHEMA_V2_DDL } from './schema.js'

export type SqliteEngine = 'better-sqlite3' | 'sql.js'
export type SqlParam = string | number | null | Uint8Array

interface SqliteAdapter {
  readonly engine: SqliteEngine
  exec(sql: string): void
  run(sql: string, params?: SqlParam[]): { changes: number; lastInsertRowid: number }
  get<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T[]
  transaction<T>(fn: () => T): T
  close(): void
}

function createBetterSqliteAdapter(dbPath: string): SqliteAdapter {
  const localRequire = createRequire(import.meta.url)
  const BetterSqlite3 = localRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db = new BetterSqlite3(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.prepare('SELECT 1 AS ok').get()

  return {
    engine: 'better-sqlite3',
    exec(sql: string) {
      db.exec(sql)
    },
    run(sql: string, params: SqlParam[] = []) {
      const info = db.prepare(sql).run(...params)
      return {
        changes: info.changes,
        lastInsertRowid: Number(info.lastInsertRowid),
      }
    },
    get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      return db.prepare(sql).get(...params) as T | undefined
    },
    all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      return db.prepare(sql).all(...params) as T[]
    },
    transaction<T>(fn: () => T): T {
      const tx = db.transaction(fn)
      return tx()
    },
    close() {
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

async function createSqlJsAdapter(dbPath: string): Promise<SqliteAdapter> {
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

  const initialBuffer = existsSync(dbPath) ? readFileSync(dbPath) : undefined
  const db = initialBuffer ? new SQL.Database(initialBuffer) : new SQL.Database()
  db.run('PRAGMA foreign_keys = ON;')

  let txDepth = 0

  const persist = (): void => {
    const data = db.export()
    const tempPath = `${dbPath}.tmp`
    writeFileSync(tempPath, Buffer.from(data))
    renameSync(tempPath, dbPath)
  }

  return {
    engine: 'sql.js',
    exec(sql: string) {
      db.exec(sql)
      if (txDepth === 0) {
        persist()
      }
    },
    run(sql: string, params: SqlParam[] = []) {
      db.run(sql, params)
      const changesRow = db.exec('SELECT changes() AS changes, last_insert_rowid() AS lastId')
      const values = changesRow[0]?.values[0]
      if (txDepth === 0) {
        persist()
      }
      return {
        changes: Number(values?.[0] ?? 0),
        lastInsertRowid: Number(values?.[1] ?? 0),
      }
    },
    get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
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
          persist()
        }
        return result
      } catch (error) {
        txDepth -= 1
        if (isOuter) {
          try {
            db.run('ROLLBACK')
          } catch {
            // 忽略回滚次生错误，保留原始异常
          }
        }
        throw error
      }
    },
    close() {
      persist()
      db.close()
    },
  }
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
      adapter = await createSqlJsAdapter(dbPath)
    }

    const instance = new DesktopDatabase(adapter, dbPath, fallbackReason)
    instance.runMigrations()
    return instance
  }

  get engine(): SqliteEngine {
    return this.adapter.engine
  }

  private runMigrations(): void {
    this.transaction(() => {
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

      const now = Date.now()
      const existingVersion = this.adapter.get<{ value: string }>(
        'SELECT value FROM schema_meta WHERE key = ?',
        ['schema_version'],
      )
      if (!existingVersion) {
        this.adapter.run(
          'INSERT INTO schema_meta (key, value, updated_at) VALUES (?, ?, ?)',
          ['schema_version', String(LATEST_SCHEMA_VERSION), now],
        )
      } else if (Number(existingVersion.value) < LATEST_SCHEMA_VERSION) {
        this.adapter.run(
          'UPDATE schema_meta SET value = ?, updated_at = ? WHERE key = ?',
          [String(LATEST_SCHEMA_VERSION), now, 'schema_version'],
        )
      }
    })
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

  healthCheck(): DatabaseHealthReport {
    const started = performance.now()
    try {
      const probe = this.adapter.get<{ ok: number }>('SELECT 1 AS ok')
      const latencyMs = Number((performance.now() - started).toFixed(2))
      return {
        ok: Number(probe?.ok) === 1,
        engine: this.engine,
        databasePath: this.databasePath,
        schemaVersion: this.getSchemaVersion(),
        latencyMs,
        checkedAt: Date.now(),
      }
    } catch (error) {
      return {
        ok: false,
        engine: this.engine,
        databasePath: this.databasePath,
        schemaVersion: 0,
        latencyMs: Number((performance.now() - started).toFixed(2)),
        checkedAt: Date.now(),
        error: error instanceof Error ? error.message : String(error),
      }
    }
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
