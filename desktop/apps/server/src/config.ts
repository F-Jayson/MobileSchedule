import { resolve } from 'node:path'

export interface OidcConfig {
  issuerUrl: URL
  publicOrigin: URL
  clientId: string
  clientSecret: string
  accountCenterUrl: string
}

export interface ServerConfig {
  nodeEnv: 'development' | 'production' | 'test'
  host: string
  port: number
  trustProxy: boolean
  clientOrigin: string
  dataDir: string
  webDistDir: string | null
  sessionTtlDays: number
  maxUploadMb: number
  maxOpenUserDbs: number
  oidc: OidcConfig | null
  adminSubs: Set<string>
  adminEmails: Set<string>
  devAuthEnabled: boolean
  webDavEncryptionKey: string | null
}

function parseBool(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return fallback
}

function parseCsvSet(value: string | undefined, lowercase = false): Set<string> {
  if (!value) return new Set()
  return new Set(
    value
      .split(',')
      .map((item) => (lowercase ? item.trim().toLowerCase() : item.trim()))
      .filter(Boolean),
  )
}

function parsePublicUrl(value: string, label: string, nodeEnv: string): URL {
  const url = new URL(value)
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(nodeEnv !== 'production' && isLoopback && url.protocol === 'http:')) {
    throw new Error(`${label} requires HTTPS (HTTP is only allowed on loopback in non-production)`)
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`Invalid ${label}: must not contain credentials, query, or hash`)
  }
  return url
}

function deriveAccountCenterUrl(issuerUrl: URL, explicitUrl: string | undefined): string {
  if (explicitUrl?.trim()) {
    return explicitUrl.trim()
  }
  const normalized = issuerUrl.href.replace(/\/+$/, '')
  return `${normalized}/account`
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawEnv = env.NODE_ENV?.trim().toLowerCase()
  const nodeEnv: ServerConfig['nodeEnv'] =
    rawEnv === 'production' ? 'production' : rawEnv === 'test' ? 'test' : 'development'

  const host = env.HOST?.trim() || '127.0.0.1'
  const port = Math.max(1, Math.min(65535, Number(env.PORT || 5280) || 5280))
  const trustProxy = parseBool(env.TRUST_PROXY, false)
  const clientOrigin = env.CLIENT_ORIGIN?.trim() || 'http://localhost:5175'
  const dataDir = resolve(env.DATA_DIR?.trim() || resolve(process.cwd(), 'data'))
  const webDistDir = env.WEB_DIST_DIR?.trim() ? resolve(env.WEB_DIST_DIR.trim()) : null
  const sessionTtlDays = Math.max(1, Math.min(90, Number(env.SESSION_TTL_DAYS || 30) || 30))
  const maxUploadMb = Math.max(2, Math.min(100, Number(env.MAX_UPLOAD_MB || 40) || 40))
  const maxOpenUserDbs = Math.max(4, Math.min(256, Number(env.MAX_OPEN_USER_DBS || 48) || 48))

  const issuer = env.SCHEDULE_OIDC_ISSUER?.trim()
  const clientId = env.SCHEDULE_OIDC_CLIENT_ID?.trim()
  const clientSecret = env.SCHEDULE_OIDC_CLIENT_SECRET?.trim()

  let oidc: OidcConfig | null = null
  if (issuer || clientId || clientSecret) {
    if (!issuer || !clientId || !clientSecret) {
      throw new Error(
        'Set SCHEDULE_OIDC_ISSUER, SCHEDULE_OIDC_CLIENT_ID and SCHEDULE_OIDC_CLIENT_SECRET together',
      )
    }
    const issuerUrl = parsePublicUrl(issuer, 'SCHEDULE_OIDC_ISSUER', nodeEnv)
    if (Buffer.byteLength(issuerUrl.href) > 512) {
      throw new Error('SCHEDULE_OIDC_ISSUER is too long')
    }
    const publicOrigin = parsePublicUrl(
      env.SCHEDULE_OIDC_PUBLIC_ORIGIN?.trim() || clientOrigin,
      'SCHEDULE_OIDC_PUBLIC_ORIGIN',
      nodeEnv,
    )
    if (publicOrigin.pathname !== '/') {
      throw new Error('SCHEDULE_OIDC_PUBLIC_ORIGIN must be a single site origin without path')
    }
    oidc = {
      issuerUrl,
      publicOrigin,
      clientId,
      clientSecret,
      accountCenterUrl: deriveAccountCenterUrl(issuerUrl, env.SCHEDULE_OIDC_ACCOUNT_URL),
    }
  }

  const adminSubs = parseCsvSet(env.SCHEDULE_ADMIN_SUBS, false)
  const adminEmails = parseCsvSet(env.SCHEDULE_ADMIN_EMAILS, true)
  const devAuthEnabled = nodeEnv !== 'production' && parseBool(env.DEV_AUTH_ENABLED, !oidc)
  const webDavEncryptionKey = env.WEBDAV_ENCRYPTION_KEY?.trim() || null

  return {
    nodeEnv,
    host,
    port,
    trustProxy,
    clientOrigin,
    dataDir,
    webDistDir,
    sessionTtlDays,
    maxUploadMb,
    maxOpenUserDbs,
    oidc,
    adminSubs,
    adminEmails,
    devAuthEnabled,
    webDavEncryptionKey,
  }
}
