import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type {
  AuthUser,
  CampusAuditAction,
  CampusAuditLogEntry,
  CampusDatasetType,
  RedeemedScheduleShare,
  ScheduleShareSummary,
  SharedScheduleSnapshot,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  UserRole,
  UserSessionSummary,
} from '@fjnu-schedule/core'
import type { SqlParam, SqliteEngine } from '@fjnu-schedule/storage'

interface SqliteAdapter {
  readonly engine: SqliteEngine
  exec(sql: string): void
  run(sql: string, params?: SqlParam[]): { changes: number; lastInsertRowid: number }
  get<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): T[]
  transaction<T>(fn: () => T): T
  close(): void
}

const AUTH_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  nickname TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  UNIQUE(issuer, subject)
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  user_agent TEXT,
  ip TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS oidc_flows (
  browser_hash TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL,
  nonce TEXT NOT NULL,
  pkce_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'web',
  mobile_code_challenge TEXT,
  auth_channel TEXT NOT NULL DEFAULT 'primary',
  callback_origin TEXT,
  callback_used INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oidc_flows_expires_at ON oidc_flows(expires_at);

CREATE TABLE IF NOT EXISTS mobile_auth_tickets (
  ticket_hash TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL,
  code_challenge TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mobile_auth_tickets_expires_at ON mobile_auth_tickets(expires_at);

CREATE TABLE IF NOT EXISTS share_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_preview TEXT NOT NULL,
  owner_user_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  privacy_mode TEXT NOT NULL DEFAULT 'BUSY_ONLY',
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(owner_user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_share_keys_owner ON share_keys(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_share_keys_expires ON share_keys(expires_at);

CREATE TABLE IF NOT EXISTS schedule_share_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  code_preview TEXT NOT NULL,
  owner_user_id INTEGER NOT NULL,
  owner_nickname TEXT NOT NULL,
  label TEXT NOT NULL,
  semester_name TEXT NOT NULL,
  course_count INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(owner_user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_schedule_share_codes_owner ON schedule_share_codes(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_schedule_share_codes_expires ON schedule_share_codes(expires_at);

CREATE TABLE IF NOT EXISTS calendar_subscriptions (
  user_id INTEGER PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_encrypted TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON UPDATE NO ACTION ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campus_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_user_id INTEGER NOT NULL,
  operator_nickname TEXT NOT NULL,
  action TEXT NOT NULL,
  dataset_type TEXT NOT NULL,
  source_name TEXT,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_campus_audit_logs_created ON campus_audit_logs(created_at DESC, id DESC);
`

function createBetterSqliteAdapter(dbPath: string): SqliteAdapter {
  const localRequire = createRequire(import.meta.url)
  const BetterSqlite3 = localRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db = new BetterSqlite3(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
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

async function createSqlJsAdapter(dbPath: string): Promise<SqliteAdapter> {
  const localRequire = createRequire(import.meta.url)
  const wasmPath = localRequire.resolve('sql.js/dist/sql-wasm.wasm')
  const jsPath = localRequire.resolve('sql.js')
  const loaded = localRequire(jsPath) as
    | typeof import('sql.js').default
    | { default: typeof import('sql.js').default }
  const initSqlJs = typeof loaded === 'function' ? loaded : loaded.default
  const wasmBuf = readFileSync(wasmPath)
  const wasmBinary = wasmBuf.buffer.slice(
    wasmBuf.byteOffset,
    wasmBuf.byteOffset + wasmBuf.byteLength,
  ) as ArrayBuffer
  const SQL = await initSqlJs({ wasmBinary })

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
      if (txDepth === 0) persist()
    },
    run(sql: string, params: SqlParam[] = []) {
      db.run(sql, params)
      const changesRow = db.exec('SELECT changes() AS changes, last_insert_rowid() AS lastId')
      const values = changesRow[0]?.values[0]
      if (txDepth === 0) persist()
      return {
        changes: Number(values?.[0] ?? 0),
        lastInsertRowid: Number(values?.[1] ?? 0),
      }
    },
    get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
      const stmt = db.prepare(sql)
      try {
        stmt.bind(params)
        if (!stmt.step()) return undefined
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
      if (isOuter) db.run('BEGIN')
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
            // ignore rollback error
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

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

const SHARE_KEY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export function generateShareKeyCode(): string {
  const bytes = randomBytes(12)
  let chars = ''
  for (let i = 0; i < 12; i += 1) {
    chars += SHARE_KEY_ALPHABET[bytes[i]! % SHARE_KEY_ALPHABET.length]
  }
  return `KB-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`
}

export function normalizeShareKeyCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = cleaned.startsWith('KB') ? cleaned.slice(2) : cleaned
  if (body.length !== 12) return null
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(body)) return null
  return `KB-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`
}

/** 课表分享码字母表：大写字母数字，去除易混字符 0/O/1/I */
const SCHEDULE_SHARE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** 生成课表分享码明文 `SC-XXXX-XXXX-XXXX`（与 `KB-...` 比对密钥前缀清晰区分） */
export function generateScheduleShareCode(): string {
  const bytes = randomBytes(12)
  let chars = ''
  for (let i = 0; i < 12; i += 1) {
    chars += SCHEDULE_SHARE_ALPHABET[bytes[i]! % SCHEDULE_SHARE_ALPHABET.length]
  }
  return `SC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`
}

/** 归一化分享码：容忍大小写、空格与缺失的连字符，非法时返回 null */
export function normalizeScheduleShareCode(raw: string): string | null {
  const cleaned = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = cleaned.startsWith('SC') ? cleaned.slice(2) : cleaned
  if (body.length !== 12) return null
  if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(body)) return null
  return `SC-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`
}

/** 脱敏预览：仅保留首尾段，中间段以 **** 掩码 */
export function buildScheduleSharePreview(code: string): string {
  const normalized = normalizeScheduleShareCode(code)
  if (!normalized) return 'SC-****-****-****'
  return `${normalized.slice(0, 9)}-****-${normalized.slice(14)}`
}

interface ScheduleShareRow extends Record<string, unknown> {
  id: number
  code_hash: string
  code_preview: string
  owner_user_id: number
  owner_nickname: string
  label: string
  semester_name: string
  course_count: number
  payload_json: string
  max_uses: number | null
  used_count: number
  expires_at: number
  revoked: number
  created_at: number
}

function hydrateScheduleShare(row: ScheduleShareRow): ScheduleShareSummary {
  return {
    id: Number(row.id),
    codePreview: String(row.code_preview),
    label: String(row.label),
    semesterName: String(row.semester_name),
    courseCount: Number(row.course_count),
    maxUses: row.max_uses !== null && row.max_uses !== undefined ? Number(row.max_uses) : null,
    usedCount: Number(row.used_count),
    expiresAt: Number(row.expires_at),
    revoked: Number(row.revoked) === 1,
    createdAt: Number(row.created_at),
  }
}

/** 容错解析快照：损坏的历史数据不应导致兑换接口 500 */
function parseScheduleSharePayload(raw: string): SharedScheduleSnapshot | null {
  try {
    const parsed = JSON.parse(raw) as SharedScheduleSnapshot
    if (!parsed || typeof parsed !== 'object') return null
    if (!Array.isArray(parsed.courses) || !Array.isArray(parsed.sectionTimes)) return null
    return parsed
  } catch {
    return null
  }
}

interface ShareKeyRow extends Record<string, unknown> {
  id: number
  key_hash: string
  key_preview: string
  owner_user_id: number
  label: string
  privacy_mode: string
  max_uses: number | null
  used_count: number
  expires_at: number
  revoked: number
  created_at: number
}

interface SessionRow extends Record<string, unknown> {
  token_hash: string
  user_id: number
  expires_at: number
  created_at: number
  user_agent: string | null
  ip: string | null
}

function hydrateShareKey(row: ShareKeyRow): ShareKeySummary {
  return {
    id: Number(row.id),
    label: String(row.label),
    keyPreview: String(row.key_preview),
    privacyMode: row.privacy_mode === 'FULL_SCHEDULE' ? 'FULL_SCHEDULE' : 'BUSY_ONLY',
    maxUses: row.max_uses !== null && row.max_uses !== undefined ? Number(row.max_uses) : null,
    usedCount: Number(row.used_count),
    expiresAt: Number(row.expires_at),
    revoked: Number(row.revoked) === 1,
    createdAt: Number(row.created_at),
  }
}

interface UserRow extends Record<string, unknown> {
  id: number
  issuer: string
  subject: string
  nickname: string
  email: string | null
  role: string
  created_at: number
  updated_at: number
  last_login_at: number
}

export interface OidcFlowRecord {
  browserHash: string
  state: string
  nonce: string
  pkceVerifier: string
  returnTo: string
  mode: 'web' | 'mobile'
  mobileCodeChallenge: string | null
  authChannel: 'primary' | 'fallback'
  callbackOrigin: string | null
  callbackUsed: boolean
  expiresAt: number
}

interface OidcFlowRow extends Record<string, unknown> {
  browser_hash: string
  state: string
  nonce: string
  pkce_verifier: string
  return_to: string
  mode?: string
  mobile_code_challenge?: string | null
  auth_channel?: string | null
  callback_origin?: string | null
  callback_used: number
  expires_at: number
}

function hydrateUser(row: UserRow): AuthUser {
  return {
    id: Number(row.id),
    issuer: String(row.issuer),
    subject: String(row.subject),
    nickname: String(row.nickname),
    email: row.email ? String(row.email) : null,
    role: row.role === 'admin' ? 'admin' : 'user',
    createdAt: Number(row.created_at),
    lastLoginAt: Number(row.last_login_at),
  }
}

interface CampusAuditLogRow extends Record<string, unknown> {
  id: number
  operator_user_id: number
  operator_nickname: string
  action: string
  dataset_type: string
  source_name: string | null
  summary: string
  created_at: number
}

function hydrateAuditAction(value: string): CampusAuditAction {
  return value === 'clear' ? 'clear' : 'upload'
}

function hydrateDatasetType(value: string): CampusDatasetType {
  if (value === 'campus_snapshot') return 'campus_snapshot'
  if (value === 'forecast_reference') return 'forecast_reference'
  return 'class_archive'
}

function hydrateCampusAuditLog(row: CampusAuditLogRow): CampusAuditLogEntry {
  return {
    id: Number(row.id),
    operatorUserId: Number(row.operator_user_id),
    operatorNickname: String(row.operator_nickname),
    action: hydrateAuditAction(String(row.action)),
    datasetType: hydrateDatasetType(String(row.dataset_type)),
    sourceName: row.source_name ? String(row.source_name) : null,
    summary: String(row.summary),
    createdAt: Number(row.created_at),
  }
}

export class AuthDatabase {
  private constructor(
    private readonly adapter: SqliteAdapter,
    public readonly databasePath: string,
  ) {}

  static async open(dbPath: string): Promise<AuthDatabase> {
    mkdirSync(dirname(dbPath), { recursive: true })
    let adapter: SqliteAdapter | null = null
    try {
      adapter = createBetterSqliteAdapter(dbPath)
    } catch {
      adapter = await createSqlJsAdapter(dbPath)
    }
    adapter.exec(AUTH_SCHEMA_DDL)
    // 兼容存量 auth.sqlite 增量补列
    const cols = adapter.all<{ name: string }>('PRAGMA table_info(oidc_flows)')
    const colNames = new Set(cols.map((c) => String(c.name)))
    if (!colNames.has('mode')) {
      adapter.exec("ALTER TABLE oidc_flows ADD COLUMN mode TEXT NOT NULL DEFAULT 'web'")
    }
    if (!colNames.has('mobile_code_challenge')) {
      adapter.exec('ALTER TABLE oidc_flows ADD COLUMN mobile_code_challenge TEXT')
    }
    if (!colNames.has('auth_channel')) {
      adapter.exec("ALTER TABLE oidc_flows ADD COLUMN auth_channel TEXT NOT NULL DEFAULT 'primary'")
    }
    if (!colNames.has('callback_origin')) {
      adapter.exec('ALTER TABLE oidc_flows ADD COLUMN callback_origin TEXT')
    }
    return new AuthDatabase(adapter, dbPath)
  }

  get engine(): SqliteEngine {
    return this.adapter.engine
  }

  upsertUser(input: {
    issuer: string
    subject: string
    nickname: string
    email: string | null
    role: UserRole
  }): AuthUser {
    const now = Date.now()
    return this.adapter.transaction(() => {
      const existing = this.adapter.get<UserRow>(
        'SELECT * FROM users WHERE issuer = ? AND subject = ?',
        [input.issuer, input.subject],
      )
      if (existing) {
        this.adapter.run(
          `UPDATE users
           SET nickname = ?, email = ?, role = ?, updated_at = ?, last_login_at = ?
           WHERE id = ?`,
          [input.nickname, input.email, input.role, now, now, Number(existing.id)],
        )
        const updated = this.adapter.get<UserRow>('SELECT * FROM users WHERE id = ?', [
          Number(existing.id),
        ])
        return hydrateUser(updated!)
      }

      const inserted = this.adapter.run(
        `INSERT INTO users (issuer, subject, nickname, email, role, created_at, updated_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [input.issuer, input.subject, input.nickname, input.email, input.role, now, now, now],
      )
      const created = this.adapter.get<UserRow>('SELECT * FROM users WHERE id = ?', [
        inserted.lastInsertRowid,
      ])
      return hydrateUser(created!)
    })
  }

  createSession(
    userId: number,
    ttlMs: number,
    meta: { userAgent?: string | null; ip?: string | null } = {},
  ): { rawToken: string; expiresAt: number } {
    const rawToken = randomBytes(32).toString('base64url')
    const tokenHash = hashToken(rawToken)
    const now = Date.now()
    const expiresAt = now + ttlMs
    this.adapter.run('DELETE FROM sessions WHERE expires_at <= ?', [now])
    this.adapter.run(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        tokenHash,
        userId,
        expiresAt,
        now,
        meta.userAgent ? meta.userAgent.slice(0, 255) : null,
        meta.ip ? meta.ip.slice(0, 64) : null,
      ],
    )
    return { rawToken, expiresAt }
  }

  findUserBySessionToken(rawToken: string): AuthUser | null {
    if (!rawToken || rawToken.length < 32 || rawToken.length > 128) return null
    const tokenHash = hashToken(rawToken)
    const now = Date.now()
    const row = this.adapter.get<UserRow & { expires_at: number }>(
      `SELECT u.*, s.expires_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      [tokenHash],
    )
    if (!row) return null
    if (Number(row.expires_at) <= now) {
      this.adapter.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash])
      return null
    }
    return hydrateUser(row)
  }

  revokeSession(rawToken: string): void {
    if (!rawToken) return
    this.adapter.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(rawToken)])
  }

  createOidcFlow(flow: {
    browserHash: string
    state: string
    nonce: string
    pkceVerifier: string
    returnTo: string
    mode?: 'web' | 'mobile'
    mobileCodeChallenge?: string | null
    authChannel?: 'primary' | 'fallback'
    callbackOrigin?: string | null
    expiresAt: number
  }): void {
    const now = Date.now()
    this.adapter.transaction(() => {
      this.adapter.run('DELETE FROM oidc_flows WHERE expires_at <= ?', [now])
      this.adapter.run(
        `INSERT OR REPLACE INTO oidc_flows
           (browser_hash, state, nonce, pkce_verifier, return_to, mode, mobile_code_challenge, auth_channel, callback_origin, callback_used, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          flow.browserHash,
          flow.state,
          flow.nonce,
          flow.pkceVerifier,
          flow.returnTo,
          flow.mode ?? 'web',
          flow.mobileCodeChallenge ?? null,
          flow.authChannel ?? 'primary',
          flow.callbackOrigin ?? null,
          flow.expiresAt,
        ],
      )
    })
  }

  claimOidcFlow(browserHash: string, state: string): OidcFlowRecord | null {
    const now = Date.now()
    return this.adapter.transaction(() => {
      const updated = this.adapter.run(
        `UPDATE oidc_flows
         SET callback_used = 1
         WHERE browser_hash = ? AND state = ? AND callback_used = 0 AND expires_at > ?`,
        [browserHash, state, now],
      )
      if (updated.changes === 0) return null
      const row = this.adapter.get<OidcFlowRow>(
        'SELECT * FROM oidc_flows WHERE browser_hash = ?',
        [browserHash],
      )
      if (!row) return null
      return {
        browserHash: String(row.browser_hash),
        state: String(row.state),
        nonce: String(row.nonce),
        pkceVerifier: String(row.pkce_verifier),
        returnTo: String(row.return_to),
        mode: row.mode === 'mobile' ? 'mobile' : 'web',
        mobileCodeChallenge: row.mobile_code_challenge ? String(row.mobile_code_challenge) : null,
        authChannel: row.auth_channel === 'fallback' ? 'fallback' : 'primary',
        callbackOrigin: row.callback_origin ? String(row.callback_origin) : null,
        callbackUsed: Number(row.callback_used) === 1,
        expiresAt: Number(row.expires_at),
      }
    })
  }

  createMobileTicket(
    userId: number,
    codeChallenge: string,
    ttlMs = 2 * 60 * 1000,
  ): { rawTicket: string; expiresAt: number } {
    const rawTicket = randomBytes(32).toString('base64url')
    const ticketHash = hashToken(rawTicket)
    const now = Date.now()
    const expiresAt = now + ttlMs
    this.adapter.transaction(() => {
      this.adapter.run('DELETE FROM mobile_auth_tickets WHERE expires_at <= ?', [now])
      this.adapter.run(
        `INSERT INTO mobile_auth_tickets (ticket_hash, user_id, code_challenge, used, expires_at)
         VALUES (?, ?, ?, 0, ?)`,
        [ticketHash, userId, codeChallenge, expiresAt],
      )
    })
    return { rawTicket, expiresAt }
  }

  consumeMobileTicket(rawTicket: string, codeVerifier: string): AuthUser | null {
    if (!rawTicket || !codeVerifier || codeVerifier.length < 32 || codeVerifier.length > 128) {
      return null
    }
    const ticketHash = hashToken(rawTicket)
    const expectedChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const now = Date.now()
    return this.adapter.transaction(() => {
      const row = this.adapter.get<UserRow & { code_challenge: string; used: number; expires_at: number }>(
        `SELECT u.*, t.code_challenge, t.used, t.expires_at
         FROM mobile_auth_tickets t
         INNER JOIN users u ON u.id = t.user_id
         WHERE t.ticket_hash = ?`,
        [ticketHash],
      )
      if (!row || Number(row.used) !== 0 || Number(row.expires_at) <= now) {
        return null
      }
      if (String(row.code_challenge) !== expectedChallenge) {
        return null
      }
      const updated = this.adapter.run(
        'UPDATE mobile_auth_tickets SET used = 1 WHERE ticket_hash = ? AND used = 0',
        [ticketHash],
      )
      if (updated.changes !== 1) return null
      return hydrateUser(row)
    })
  }

  deleteOidcFlow(browserHash: string): void {
    this.adapter.run('DELETE FROM oidc_flows WHERE browser_hash = ?', [browserHash])
  }

  countUsers(): number {
    const row = this.adapter.get<{ total: number }>('SELECT COUNT(*) AS total FROM users')
    return Number(row?.total ?? 0)
  }

  // ==================== 多端会话管理 ====================

  listUserSessions(userId: number, currentRawToken: string | null): UserSessionSummary[] {
    const now = Date.now()
    const currentHash = currentRawToken ? hashToken(currentRawToken) : null
    const rows = this.adapter.all<SessionRow>(
      `SELECT token_hash, user_id, expires_at, created_at, user_agent, ip
       FROM sessions
       WHERE user_id = ? AND expires_at > ?
       ORDER BY created_at DESC`,
      [userId, now],
    )
    return rows.map((row) => {
      const hash = String(row.token_hash)
      return {
        id: hash.slice(0, 16),
        isCurrent: currentHash !== null && hash === currentHash,
        userAgent: row.user_agent ? String(row.user_agent) : null,
        ip: row.ip ? String(row.ip) : null,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
      }
    })
  }

  revokeUserSessionById(userId: number, sessionIdPrefix: string): boolean {
    if (!/^[a-f0-9]{16}$/i.test(sessionIdPrefix)) return false
    const res = this.adapter.run(
      'DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?',
      [userId, sessionIdPrefix.toLowerCase()],
    )
    return res.changes > 0
  }

  revokeOtherSessions(userId: number, currentRawToken: string | null): number {
    if (!currentRawToken) return 0
    const currentHash = hashToken(currentRawToken)
    const res = this.adapter.run(
      'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?',
      [userId, currentHash],
    )
    return res.changes
  }

  // ==================== 限时隐私比对密钥 ====================

  createShareKey(input: {
    ownerUserId: number
    label: string
    privacyMode: ShareKeyPrivacyMode
    ttlMs: number
    maxUses: number | null
  }): { key: string; summary: ShareKeySummary } {
    const now = Date.now()
    const key = generateShareKeyCode()
    const keyHash = hashToken(key)
    const keyPreview = `${key.slice(0, 8)}-****-****`
    const expiresAt = now + input.ttlMs

    const inserted = this.adapter.run(
      `INSERT INTO share_keys
         (key_hash, key_preview, owner_user_id, label, privacy_mode, max_uses, used_count, expires_at, revoked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`,
      [
        keyHash,
        keyPreview,
        input.ownerUserId,
        input.label,
        input.privacyMode,
        input.maxUses,
        expiresAt,
        now,
      ],
    )
    const row = this.adapter.get<ShareKeyRow>('SELECT * FROM share_keys WHERE id = ?', [
      inserted.lastInsertRowid,
    ])
    return { key, summary: hydrateShareKey(row!) }
  }

  listShareKeys(ownerUserId: number): ShareKeySummary[] {
    const rows = this.adapter.all<ShareKeyRow>(
      `SELECT * FROM share_keys
       WHERE owner_user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [ownerUserId],
    )
    return rows.map(hydrateShareKey)
  }

  revokeShareKey(ownerUserId: number, shareKeyId: number): boolean {
    const res = this.adapter.run(
      'UPDATE share_keys SET revoked = 1 WHERE id = ? AND owner_user_id = ?',
      [shareKeyId, ownerUserId],
    )
    return res.changes > 0
  }

  /**
   * 只读校验分享码：不消耗使用次数。
   *
   * 兑换流程需要先确认对方确实有可比对的活动学期，再扣减配额；
   * 否则对方临时清空课表时，用户每点一次兑换都会永久消耗一次配额。
   */
  peekShareKey(rawKey: string): {
    owner: AuthUser
    label: string
    privacyMode: ShareKeyPrivacyMode
    expiresAt: number
  } | null {
    const normalized = normalizeShareKeyCode(rawKey)
    if (!normalized) return null
    const keyHash = hashToken(normalized)
    const now = Date.now()
    const row = this.adapter.get<ShareKeyRow>('SELECT * FROM share_keys WHERE key_hash = ?', [
      keyHash,
    ])
    if (!row) return null
    if (Number(row.revoked) === 1 || Number(row.expires_at) <= now) return null
    if (
      row.max_uses !== null &&
      row.max_uses !== undefined &&
      Number(row.used_count) >= Number(row.max_uses)
    ) {
      return null
    }
    const ownerRow = this.adapter.get<UserRow>('SELECT * FROM users WHERE id = ?', [
      Number(row.owner_user_id),
    ])
    if (!ownerRow) return null
    return {
      owner: hydrateUser(ownerRow),
      label: String(row.label),
      privacyMode: row.privacy_mode === 'FULL_SCHEDULE' ? 'FULL_SCHEDULE' : 'BUSY_ONLY',
      expiresAt: Number(row.expires_at),
    }
  }

  redeemShareKey(rawKey: string): {
    owner: AuthUser
    label: string
    privacyMode: ShareKeyPrivacyMode
    expiresAt: number
  } | null {
    const normalized = normalizeShareKeyCode(rawKey)
    if (!normalized) return null
    const keyHash = hashToken(normalized)
    const now = Date.now()
    return this.adapter.transaction(() => {
      const row = this.adapter.get<ShareKeyRow>(
        'SELECT * FROM share_keys WHERE key_hash = ?',
        [keyHash],
      )
      if (!row) return null
      if (Number(row.revoked) === 1 || Number(row.expires_at) <= now) return null
      if (row.max_uses !== null && row.max_uses !== undefined && Number(row.used_count) >= Number(row.max_uses)) {
        return null
      }
      const ownerRow = this.adapter.get<UserRow>('SELECT * FROM users WHERE id = ?', [
        Number(row.owner_user_id),
      ])
      if (!ownerRow) return null
      // 条件更新把「还有剩余次数」的判断交给数据库：并发兑换时只有一个请求能拿到 changes > 0，
      // 不会出现先读后写导致 used_count 超过 max_uses 的情况。
      const consumed = this.adapter.run(
        `UPDATE share_keys
            SET used_count = used_count + 1
          WHERE id = ?
            AND revoked = 0
            AND expires_at > ?
            AND (max_uses IS NULL OR used_count < max_uses)`,
        [Number(row.id), now],
      )
      if (consumed.changes === 0) return null
      return {
        owner: hydrateUser(ownerRow),
        label: String(row.label),
        privacyMode: row.privacy_mode === 'FULL_SCHEDULE' ? 'FULL_SCHEDULE' : 'BUSY_ONLY',
        expiresAt: Number(row.expires_at),
      }
    })
  }

  // ==================== 课表分享码（SC-XXXX-XXXX-XXXX） ====================

  createScheduleShare(input: {
    ownerUserId: number
    ownerNickname: string
    label: string
    snapshot: SharedScheduleSnapshot
    ttlMs: number
    maxUses: number | null
  }): { code: string; summary: ScheduleShareSummary } {
    const now = Date.now()
    const code = generateScheduleShareCode()
    const codeHash = hashToken(code)
    const codePreview = buildScheduleSharePreview(code)
    const expiresAt = now + input.ttlMs
    const payloadJson = JSON.stringify(input.snapshot)
    const inserted = this.adapter.run(
      `INSERT INTO schedule_share_codes
         (code_hash, code_preview, owner_user_id, owner_nickname, label, semester_name, course_count, payload_json, max_uses, used_count, expires_at, revoked, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`,
      [
        codeHash,
        codePreview,
        input.ownerUserId,
        input.ownerNickname.slice(0, 80),
        input.label.slice(0, 60),
        input.snapshot.semesterName.slice(0, 80),
        input.snapshot.courses.length,
        payloadJson,
        input.maxUses,
        expiresAt,
        now,
      ],
    )
    const row = this.adapter.get<ScheduleShareRow>(
      'SELECT * FROM schedule_share_codes WHERE id = ?',
      [inserted.lastInsertRowid],
    )
    return { code, summary: hydrateScheduleShare(row!) }
  }

  listScheduleSharesByOwner(ownerUserId: number): ScheduleShareSummary[] {
    const rows = this.adapter.all<ScheduleShareRow>(
      `SELECT * FROM schedule_share_codes
       WHERE owner_user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [ownerUserId],
    )
    return rows.map(hydrateScheduleShare)
  }

  revokeScheduleShare(ownerUserId: number, shareId: number): boolean {
    const res = this.adapter.run(
      'UPDATE schedule_share_codes SET revoked = 1 WHERE id = ? AND owner_user_id = ?',
      [shareId, ownerUserId],
    )
    return res.changes > 0
  }

  /** 兑换分享码：原子校验存在性/未作废/未过期/未超次数，并递增使用次数 */
  redeemScheduleShare(rawCode: string): RedeemedScheduleShare | null {
    const normalized = normalizeScheduleShareCode(rawCode)
    if (!normalized) return null
    const codeHash = hashToken(normalized)
    const now = Date.now()
    return this.adapter.transaction(() => {
      const row = this.adapter.get<ScheduleShareRow>(
        'SELECT * FROM schedule_share_codes WHERE code_hash = ?',
        [codeHash],
      )
      if (!row) return null
      if (Number(row.revoked) === 1 || Number(row.expires_at) <= now) return null
      if (
        row.max_uses !== null &&
        row.max_uses !== undefined &&
        Number(row.used_count) >= Number(row.max_uses)
      ) {
        return null
      }
      const snapshot = parseScheduleSharePayload(String(row.payload_json))
      if (!snapshot) return null
      const updated = this.adapter.run(
        'UPDATE schedule_share_codes SET used_count = used_count + 1 WHERE id = ? AND revoked = 0',
        [Number(row.id)],
      )
      if (updated.changes !== 1) return null
      return {
        ownerLabel: String(row.owner_nickname || '同学'),
        ownerNickname: String(row.owner_nickname || '同学'),
        label: String(row.label),
        semesterName: snapshot.semesterName || String(row.semester_name),
        firstWeekMonday: snapshot.firstWeekMonday,
        totalWeeks: snapshot.totalWeeks,
        totalSections: snapshot.totalSections,
        sectionTimes: snapshot.sectionTimes,
        courses: snapshot.courses,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
      }
    })
  }

  // ==================== 动态日历订阅链接（Webcal ICS） ====================

  private encryptSecret(plain: string, secretSeed: string): string {
    const key = createHash('sha256').update(secretSeed).digest()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return Buffer.concat([iv, tag, encrypted]).toString('base64')
  }

  private decryptSecret(encoded: string, secretSeed: string): string | null {
    try {
      const buf = Buffer.from(encoded, 'base64')
      if (buf.length < 28) return null
      const key = createHash('sha256').update(secretSeed).digest()
      const iv = buf.subarray(0, 12)
      const tag = buf.subarray(12, 28)
      const ciphertext = buf.subarray(28)
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    } catch {
      return null
    }
  }

  getCalendarSubscription(
    userId: number,
    secretSeed: string,
  ): { enabled: boolean; token: string | null; updatedAt: number | null } {
    const row = this.adapter.get<{
      token_encrypted: string
      enabled: number
      updated_at: number
    }>('SELECT token_encrypted, enabled, updated_at FROM calendar_subscriptions WHERE user_id = ?', [
      userId,
    ])
    if (!row || Number(row.enabled) !== 1) {
      return { enabled: false, token: null, updatedAt: row ? Number(row.updated_at) : null }
    }
    const token = this.decryptSecret(String(row.token_encrypted), secretSeed)
    if (!token) {
      return { enabled: false, token: null, updatedAt: Number(row.updated_at) }
    }
    return { enabled: true, token, updatedAt: Number(row.updated_at) }
  }

  enableOrRotateCalendarSubscription(
    userId: number,
    secretSeed: string,
    forceRotate: boolean,
  ): { token: string; updatedAt: number } {
    if (!forceRotate) {
      const existing = this.getCalendarSubscription(userId, secretSeed)
      if (existing.enabled && existing.token && existing.updatedAt) {
        return { token: existing.token, updatedAt: existing.updatedAt }
      }
    }
    const now = Date.now()
    const rawToken = randomBytes(24).toString('base64url')
    const tokenHash = hashToken(rawToken)
    const tokenEncrypted = this.encryptSecret(rawToken, secretSeed)
    this.adapter.run(
      `INSERT INTO calendar_subscriptions (user_id, token_hash, token_encrypted, enabled, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         token_hash = excluded.token_hash,
         token_encrypted = excluded.token_encrypted,
         enabled = 1,
         updated_at = excluded.updated_at`,
      [userId, tokenHash, tokenEncrypted, now, now],
    )
    return { token: rawToken, updatedAt: now }
  }

  disableCalendarSubscription(userId: number): void {
    this.adapter.run('DELETE FROM calendar_subscriptions WHERE user_id = ?', [userId])
  }

  findUserIdByCalendarToken(rawToken: string): number | null {
    if (!rawToken || !/^[a-zA-Z0-9_-]{24,80}$/.test(rawToken)) return null
    const row = this.adapter.get<{ user_id: number; enabled: number }>(
      'SELECT user_id, enabled FROM calendar_subscriptions WHERE token_hash = ?',
      [hashToken(rawToken)],
    )
    if (!row || Number(row.enabled) !== 1) return null
    return Number(row.user_id)
  }

  // ==================== 管理端校园数据集操作审计 ====================

  appendCampusAuditLog(input: {
    operatorUserId: number
    operatorNickname: string
    action: CampusAuditAction
    datasetType: CampusDatasetType
    sourceName?: string | null
    summary: string
  }): CampusAuditLogEntry {
    const now = Date.now()
    const inserted = this.adapter.run(
      `INSERT INTO campus_audit_logs
         (operator_user_id, operator_nickname, action, dataset_type, source_name, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        input.operatorUserId,
        input.operatorNickname.slice(0, 120),
        input.action,
        input.datasetType,
        input.sourceName ?? null,
        input.summary.slice(0, 500),
        now,
      ],
    )
    const row = this.adapter.get<CampusAuditLogRow>(
      'SELECT * FROM campus_audit_logs WHERE id = ?',
      [inserted.lastInsertRowid],
    )
    return hydrateCampusAuditLog(row!)
  }

  listCampusAuditLogs(limit = 50): CampusAuditLogEntry[] {
    const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit) || 50))
    const rows = this.adapter.all<CampusAuditLogRow>(
      `SELECT * FROM campus_audit_logs
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [safeLimit],
    )
    return rows.map(hydrateCampusAuditLog)
  }

  close(): void {
    this.adapter.close()
  }
}
