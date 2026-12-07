import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { AuthUser, UserRole } from '@fjnu-schedule/core'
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
    expiresAt: number
  }): void {
    const now = Date.now()
    this.adapter.transaction(() => {
      this.adapter.run('DELETE FROM oidc_flows WHERE expires_at <= ?', [now])
      this.adapter.run(
        `INSERT OR REPLACE INTO oidc_flows
           (browser_hash, state, nonce, pkce_verifier, return_to, mode, mobile_code_challenge, callback_used, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          flow.browserHash,
          flow.state,
          flow.nonce,
          flow.pkceVerifier,
          flow.returnTo,
          flow.mode ?? 'web',
          flow.mobileCodeChallenge ?? null,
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

  close(): void {
    this.adapter.close()
  }
}
