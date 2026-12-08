import { createHash, randomBytes } from 'node:crypto'
import { Router, type CookieOptions, type Request, type Response } from 'express'
import * as oidc from 'openid-client'
import { z } from 'zod'
import type { AuthSessionStatus, AuthUser, UserRole } from '@fjnu-schedule/core'
import type { OidcConfig, ServerConfig } from '../config.js'
import type { AuthDatabase } from '../db/authDatabase.js'

const FLOW_TTL_MS = 10 * 60 * 1000
const API_PREFIX = '/api/auth/oidc'

export interface OidcClaimsResult {
  issuer: string
  subject: string
  nickname: string
  email: string | null
  emailVerified: boolean
}

export interface OidcProviderAdapter {
  buildAuthorizationUrl(params: {
    redirectUri: string
    state: string
    nonce: string
    codeChallenge: string
  }): Promise<URL>
  exchangeCode(params: {
    callbackUrl: URL
    pkceVerifier: string
    expectedState: string
    expectedNonce: string
  }): Promise<OidcClaimsResult>
  getEndSessionUrl?(postLogoutRedirectUri: string): Promise<string | null>
}

export function createKeycloakOidcAdapter(settings: {
  issuerUrl: URL
  clientId: string
  clientSecret: string
}): OidcProviderAdapter {
  let discoveryPromise: Promise<oidc.Configuration> | undefined

  function getClient(): Promise<oidc.Configuration> {
    return (discoveryPromise ??= oidc
      .discovery(
        settings.issuerUrl,
        settings.clientId,
        {},
        oidc.ClientSecretBasic(settings.clientSecret),
        {
          execute:
            settings.issuerUrl.protocol === 'http:'
              ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks]
              : [oidc.enableNonRepudiationChecks],
        },
      )
      .catch((error: unknown) => {
        discoveryPromise = undefined
        throw error
      }))
  }

  return {
    async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
      const client = await getClient()
      return oidc.buildAuthorizationUrl(client, {
        redirect_uri: redirectUri,
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })
    },
    async exchangeCode({ callbackUrl, pkceVerifier, expectedState, expectedNonce }) {
      const client = await getClient()
      const tokens = await oidc.authorizationCodeGrant(client, callbackUrl, {
        pkceCodeVerifier: pkceVerifier,
        expectedState,
        expectedNonce,
        idTokenExpected: true,
      })
      const claims = tokens.claims()
      if (!claims || typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/u.test(claims.sub)) {
        throw new Error('Invalid OIDC subject claim')
      }
      const emailVerified = claims.email_verified === true
      const emailParsed =
        typeof claims.email === 'string' && emailVerified
          ? z.string().email().max(190).safeParse(claims.email.trim().toLowerCase())
          : null
      const displayName = [claims.nickname, claims.name, claims.preferred_username].find(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      )
      const nickname = Array.from(displayName?.replace(/\p{Cc}/gu, '').trim() || '统一账号用户')
        .slice(0, 120)
        .join('')
      return {
        issuer: String(claims.iss),
        subject: claims.sub,
        nickname,
        email: emailParsed?.success ? emailParsed.data : null,
        emailVerified,
      }
    },
    async getEndSessionUrl(postLogoutRedirectUri: string) {
      try {
        const client = await getClient()
        const meta = client.serverMetadata()
        if (!meta.end_session_endpoint) return null
        const url = new URL(meta.end_session_endpoint)
        url.searchParams.set('client_id', settings.clientId)
        url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri)
        return url.href
      } catch {
        return null
      }
    },
  }
}

export function normalizeCanonicalIssuer(rawIssuer: string, oidcConfig: OidcConfig | null): string {
  const cleaned = rawIssuer.trim().replace(/\/+$/, '')
  if (!oidcConfig) return cleaned
  const canonicalPrimary = oidcConfig.issuerUrl.href.replace(/\/+$/, '')
  if (cleaned === canonicalPrimary) return canonicalPrimary
  if (oidcConfig.fallbackIssuerUrl) {
    const canonicalFallback = oidcConfig.fallbackIssuerUrl.href.replace(/\/+$/, '')
    if (cleaned === canonicalFallback) {
      return canonicalPrimary
    }
  }
  return cleaned
}

export function resolveRequestOrigin(req: Request, config: ServerConfig): URL {
  const defaultOrigin = config.oidc?.publicOrigin ?? new URL(config.clientOrigin)
  const rawForwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim()
  const rawHost = rawForwardedHost || req.get('host')?.trim()
  if (!rawHost) return defaultOrigin
  const rawProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  const protocol =
    rawProto === 'https' || rawProto === 'http'
      ? `${rawProto}:`
      : defaultOrigin.protocol
  try {
    const candidate = new URL(`${protocol}//${rawHost}`)
    if (config.allowedOrigins.has(candidate.origin)) {
      return candidate
    }
    // 兼容源站 HTTP 反代场景：若配置中允许同主机的 HTTPS 源则优先匹配 HTTPS
    const httpsCandidate = new URL(`https://${rawHost}`)
    if (config.allowedOrigins.has(httpsCandidate.origin)) {
      return httpsCandidate
    }
  } catch {
    /* ignore malformed host */
  }
  return defaultOrigin
}

export function sanitizeReturnPath(value: unknown, origin: URL): string {
  if (
    typeof value !== 'string' ||
    value.length > 2000 ||
    !/^\/(?!\/)/u.test(value) ||
    /[\\\p{Cc}]/u.test(value)
  ) {
    return '/'
  }
  try {
    const parsed = new URL(value, origin)
    const path = parsed.pathname
    if (
      parsed.origin !== origin.origin ||
      path.startsWith('//') ||
      /^\/api(?:\/|$)/iu.test(path)
    ) {
      return '/'
    }
    const target = `${path}${parsed.search}${parsed.hash}`
    return target.length <= 2048 ? target : '/'
  } catch {
    return '/'
  }
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${name}=`)) {
      return trimmed.slice(name.length + 1)
    }
  }
  return null
}

export function extractRequestToken(req: Request, sessionCookieName: string): string | null {
  const authHeader = req.get('authorization')
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (bearer.length >= 32 && bearer.length <= 128) return bearer
  }
  const primary = readCookie(req, sessionCookieName)
  if (primary) return primary
  // 平滑兼容从单域 __Host- 迁移至共享域 __Secure-（或反之）期间的存量浏览器会话
  if (sessionCookieName === '__Secure-schedule-session') {
    return readCookie(req, '__Host-schedule-session')
  }
  if (sessionCookieName === '__Host-schedule-session') {
    return readCookie(req, '__Secure-schedule-session')
  }
  return null
}

function renderMobileHandoffHtml(deepLinkUrl: string): string {
  const escapedHref = deepLinkUrl
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>正在返回师大课程表 App</title>
  <style>
    body{font-family:system-ui,-apple-system,"PingFang SC",sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;}
    .card{max-width:380px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;text-align:center;box-shadow:0 4px 20px rgba(15,23,42,.06);}
    h1{font-size:18px;margin:0 0 8px;}
    p{font-size:13px;color:#475569;line-height:1.6;margin:0 0 20px;}
    a.btn{display:inline-block;background:#2563eb;color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:10px;}
  </style>
</head>
<body>
  <div class="card">
    <h1>统一账号登录成功</h1>
    <p>正在自动返回「师大课程表」手机客户端并同步你的课表。如未自动跳转，请点击下方按钮。</p>
    <a class="btn" href="${escapedHref}">返回师大课程表 App</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLinkUrl)});</script>
</body>
</html>`
}

function createSlidingRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>()
  return (key: string): { allowed: boolean; retryAfterSeconds: number } => {
    const now = Date.now()
    const cutoff = now - windowMs
    const list = (buckets.get(key) ?? []).filter((ts) => ts > cutoff)
    if (list.length >= maxRequests) {
      const oldest = list[0] ?? now
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000))
      buckets.set(key, list)
      return { allowed: false, retryAfterSeconds }
    }
    list.push(now)
    buckets.set(key, list)
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.every((ts) => ts <= cutoff)) buckets.delete(k)
      }
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }
}

export interface AuthCookieNames {
  sessionCookie: string
  oidcFlowCookie: string
  secure: boolean
  sessionDomain: string | null
}

export function resolveAuthCookieNames(config: ServerConfig): AuthCookieNames {
  const publicUrl = config.oidc?.publicOrigin ?? new URL(config.clientOrigin)
  const secure = publicUrl.protocol === 'https:'
  // RFC 6265bis: __Host- 前缀禁止携带 Domain 属性；共享父域登录态时切换为 __Secure- 前缀
  const sessionDomain = secure && config.sessionCookieDomain ? config.sessionCookieDomain : null
  return {
    sessionCookie: secure
      ? sessionDomain
        ? '__Secure-schedule-session'
        : '__Host-schedule-session'
      : 'schedule-session-dev',
    oidcFlowCookie: secure ? '__Host-schedule-oidc' : 'schedule-oidc-dev',
    secure,
    sessionDomain,
  }
}

export function resolveUserRole(
  config: ServerConfig,
  subject: string,
  email: string | null,
): UserRole {
  if (config.adminSubs.has(subject)) return 'admin'
  if (email && config.adminEmails.has(email.toLowerCase())) return 'admin'
  return 'user'
}

const DevLoginSchema = z.object({
  subject: z.string().trim().min(1).max(120).optional(),
  nickname: z.string().trim().min(1).max(60).optional(),
  email: z.string().trim().email().max(190).optional(),
  role: z.enum(['user', 'admin']).optional(),
})

const MobileExchangeSchema = z.object({
  ticket: z.string().trim().min(20).max(200),
  codeVerifier: z.string().trim().min(32).max(128),
})

export function createAuthRouter(options: {
  config: ServerConfig
  authDb: AuthDatabase
  oidcAdapter?: OidcProviderAdapter | null
  fallbackOidcAdapter?: OidcProviderAdapter | null
}) {
  const { config, authDb } = options
  const router = Router()
  const cookieNames = resolveAuthCookieNames(config)
  const flowBaseCookie: CookieOptions = {
    httpOnly: true,
    secure: cookieNames.secure,
    sameSite: 'lax',
    path: '/',
  }
  const sessionBaseCookie: CookieOptions = {
    ...flowBaseCookie,
    ...(cookieNames.sessionDomain ? { domain: cookieNames.sessionDomain } : {}),
  }
  const sessionTtlMs = config.sessionTtlDays * 24 * 60 * 60 * 1000
  const defaultPublicOrigin = config.oidc?.publicOrigin ?? new URL(config.clientOrigin)

  const primaryAdapter =
    options.oidcAdapter !== undefined
      ? options.oidcAdapter
      : config.oidc
        ? createKeycloakOidcAdapter({
            issuerUrl: config.oidc.issuerUrl,
            clientId: config.oidc.clientId,
            clientSecret: config.oidc.clientSecret,
          })
        : null

  const fallbackAdapter =
    options.fallbackOidcAdapter !== undefined
      ? options.fallbackOidcAdapter
      : config.oidc?.fallbackIssuerUrl
        ? createKeycloakOidcAdapter({
            issuerUrl: config.oidc.fallbackIssuerUrl,
            clientId: config.oidc.clientId,
            clientSecret: config.oidc.clientSecret,
          })
        : null

  const rateLimit = createSlidingRateLimiter(30, 5 * 60 * 1000)

  router.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    })
    next()
  })

  router.get('/me', (req, res) => {
    const token = extractRequestToken(req, cookieNames.sessionCookie)
    const user: AuthUser | null = token ? authDb.findUserBySessionToken(token) : null
    const payload: AuthSessionStatus = {
      authenticated: Boolean(user),
      user,
      oidcConfigured: Boolean(primaryAdapter && config.oidc),
      oidcIssuer: config.oidc?.issuerUrl.href ?? null,
      accountCenterUrl: config.oidc?.accountCenterUrl ?? null,
      devLoginEnabled: config.devAuthEnabled,
      primaryOrigin: defaultPublicOrigin.origin,
      fallbackOrigin: config.fallbackPublicOrigin?.origin ?? null,
      fallbackOidcIssuer: config.oidc?.fallbackIssuerUrl?.href ?? null,
      fallbackAccountCenterUrl: config.oidc?.fallbackAccountCenterUrl ?? null,
    }
    res.json(payload)
  })

  router.get('/oidc/start', async (req, res) => {
    if (!primaryAdapter || !config.oidc) {
      res.redirect(303, '/?authError=oidc_not_configured')
      return
    }
    const ip = req.ip || 'unknown'
    const decision = rateLimit(`start:${ip}`)
    if (!decision.allowed) {
      res
        .set('Retry-After', String(decision.retryAfterSeconds))
        .status(429)
        .json({ error: '登录请求过于频繁，请稍后再试' })
      return
    }

    const mode = req.query.mode === 'mobile' ? 'mobile' : 'web'
    const rawMobileChallenge =
      typeof req.query.code_challenge === 'string' ? req.query.code_challenge.trim() : ''
    if (mode === 'mobile' && !/^[a-zA-Z0-9_-]{43,128}$/u.test(rawMobileChallenge)) {
      res.status(400).json({ error: '移动端登录缺少合法的 PKCE code_challenge 参数' })
      return
    }

    const requestOrigin = resolveRequestOrigin(req, config)
    const callbackUrl = new URL(`${API_PREFIX}/callback`, requestOrigin)
    const returnTo = sanitizeReturnPath(req.query.returnTo, requestOrigin)
    const rawBrowserKey = randomBytes(32).toString('base64url')
    const browserHash = createHash('sha256').update(rawBrowserKey).digest('hex')
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const pkceVerifier = oidc.randomPKCECodeVerifier()
    const codeChallenge = await oidc.calculatePKCECodeChallenge(pkceVerifier)

    const requestedAuth = String(req.query.auth ?? '').trim().toLowerCase()
    const preferFallback =
      (requestedAuth === 'cdn' || requestedAuth === 'fallback') && Boolean(fallbackAdapter)

    let selectedChannel: 'primary' | 'fallback' = preferFallback ? 'fallback' : 'primary'
    let authorizationUrl: URL
    try {
      const chosenAdapter = selectedChannel === 'fallback' && fallbackAdapter ? fallbackAdapter : primaryAdapter
      authorizationUrl = await chosenAdapter.buildAuthorizationUrl({
        redirectUri: callbackUrl.href,
        state,
        nonce,
        codeChallenge,
      })
    } catch (err) {
      // 主线路 auth 异常时，服务端同步尝试自动回退到备用 cdn-auth
      if (selectedChannel === 'primary' && fallbackAdapter) {
        try {
          selectedChannel = 'fallback'
          authorizationUrl = await fallbackAdapter.buildAuthorizationUrl({
            redirectUri: callbackUrl.href,
            state,
            nonce,
            codeChallenge,
          })
        } catch (fallbackErr) {
          console.warn('[schedule-oidc] Both primary and fallback IdP unavailable', err, fallbackErr)
          res.redirect(303, '/?authError=idp_unavailable')
          return
        }
      } else {
        console.warn('[schedule-oidc] Identity provider authorization endpoint unavailable', err)
        res.redirect(303, '/?authError=idp_unavailable')
        return
      }
    }

    authDb.createOidcFlow({
      browserHash,
      state,
      nonce,
      pkceVerifier,
      returnTo,
      mode,
      mobileCodeChallenge: mode === 'mobile' ? rawMobileChallenge : null,
      authChannel: selectedChannel,
      callbackOrigin: requestOrigin.origin,
      expiresAt: Date.now() + FLOW_TTL_MS,
    })

    res
      .cookie(cookieNames.oidcFlowCookie, rawBrowserKey, {
        ...flowBaseCookie,
        maxAge: FLOW_TTL_MS,
      })
      .redirect(303, authorizationUrl.href)
  })

  router.get('/oidc/callback', async (req, res) => {
    if (!primaryAdapter || !config.oidc) {
      res.redirect(303, '/?authError=oidc_not_configured')
      return
    }
    const rawBrowserKey = readCookie(req, cookieNames.oidcFlowCookie)
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    if (
      !rawBrowserKey ||
      !/^[a-zA-Z0-9_-]{43}$/u.test(rawBrowserKey) ||
      !state ||
      state.length > 128
    ) {
      res.clearCookie(cookieNames.oidcFlowCookie, flowBaseCookie).redirect(303, '/?authError=expired')
      return
    }

    const browserHash = createHash('sha256').update(rawBrowserKey).digest('hex')
    const flow = authDb.claimOidcFlow(browserHash, state)
    if (!flow) {
      res.clearCookie(cookieNames.oidcFlowCookie, flowBaseCookie).redirect(303, '/?authError=expired')
      return
    }

    const flowOrigin =
      flow.callbackOrigin && config.allowedOrigins.has(flow.callbackOrigin)
        ? new URL(flow.callbackOrigin)
        : resolveRequestOrigin(req, config)
    const flowCallbackUrl = new URL(`${API_PREFIX}/callback`, flowOrigin)
    const queryIndex = req.originalUrl.indexOf('?')
    const fullCallbackUrl = new URL(flowCallbackUrl.href)
    if (queryIndex >= 0) {
      fullCallbackUrl.search = req.originalUrl.slice(queryIndex + 1)
    }

    const activeAdapter =
      flow.authChannel === 'fallback' && fallbackAdapter ? fallbackAdapter : primaryAdapter

    let claims: OidcClaimsResult
    try {
      claims = await activeAdapter.exchangeCode({
        callbackUrl: fullCallbackUrl,
        pkceVerifier: flow.pkceVerifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
      })
    } catch (err) {
      console.warn('[schedule-oidc] Authorization code verification failed', err)
      authDb.deleteOidcFlow(browserHash)
      res
        .clearCookie(cookieNames.oidcFlowCookie, flowBaseCookie)
        .redirect(303, '/?authError=verification_failed')
      return
    }

    const canonicalIssuer = normalizeCanonicalIssuer(claims.issuer, config.oidc)
    const role = resolveUserRole(config, claims.subject, claims.email)
    const user = authDb.upsertUser({
      issuer: canonicalIssuer,
      subject: claims.subject,
      nickname: claims.nickname,
      email: claims.email,
      role,
    })
    authDb.deleteOidcFlow(browserHash)

    if (flow.mode === 'mobile' && flow.mobileCodeChallenge) {
      const { rawTicket } = authDb.createMobileTicket(user.id, flow.mobileCodeChallenge)
      const deepLink = `mobileschedule://auth/callback?ticket=${encodeURIComponent(rawTicket)}`
      res
        .clearCookie(cookieNames.oidcFlowCookie, flowBaseCookie)
        .type('html')
        .send(renderMobileHandoffHtml(deepLink))
      return
    }

    const session = authDb.createSession(user.id, sessionTtlMs, {
      userAgent: req.get('user-agent') ?? null,
      ip: req.ip ?? null,
    })

    res
      .clearCookie(cookieNames.oidcFlowCookie, flowBaseCookie)
      .cookie(cookieNames.sessionCookie, session.rawToken, {
        ...sessionBaseCookie,
        maxAge: sessionTtlMs,
      })
      .redirect(303, flow.returnTo)
  })

  router.post('/mobile/exchange', (req: Request, res: Response) => {
    const parsed = MobileExchangeSchema.safeParse(req.body ?? {})
    if (!parsed.success) {
      res.status(400).json({ error: '移动端登录票据参数无效' })
      return
    }
    const user = authDb.consumeMobileTicket(parsed.data.ticket, parsed.data.codeVerifier)
    if (!user) {
      res.status(401).json({ error: '移动端登录票据无效、已过期或 PKCE 校验失败' })
      return
    }
    const session = authDb.createSession(user.id, sessionTtlMs, {
      userAgent: req.get('user-agent') ?? null,
      ip: req.ip ?? null,
    })
    res.json({
      ok: true,
      token: session.rawToken,
      expiresAt: session.expiresAt,
      user,
    })
  })

  router.post('/logout', async (req, res) => {
    const token = extractRequestToken(req, cookieNames.sessionCookie)
    if (token) {
      authDb.revokeSession(token)
    }
    const wantGlobal = req.query.global === '1' || req.body?.global === true
    const requestedAuth = String(req.query.auth ?? req.body?.auth ?? '').trim().toLowerCase()
    const requestOrigin = resolveRequestOrigin(req, config)
    const chosenAdapter =
      (requestedAuth === 'cdn' || requestedAuth === 'fallback') && fallbackAdapter
        ? fallbackAdapter
        : primaryAdapter
    let endSessionUrl: string | null = null
    if (wantGlobal && chosenAdapter?.getEndSessionUrl) {
      endSessionUrl = await chosenAdapter.getEndSessionUrl(requestOrigin.href)
    }
    res.clearCookie(cookieNames.sessionCookie, sessionBaseCookie)
    if (cookieNames.secure) {
      res.clearCookie('__Host-schedule-session', flowBaseCookie)
      if (cookieNames.sessionDomain) {
        res.clearCookie('__Secure-schedule-session', sessionBaseCookie)
      }
    }
    res.json({ ok: true, endSessionUrl })
  })

  if (config.devAuthEnabled) {
    router.post('/dev-login', (req: Request, res: Response) => {
      const parsed = DevLoginSchema.safeParse(req.body ?? {})
      if (!parsed.success) {
        res.status(400).json({ error: '开发登录参数无效' })
        return
      }
      const subject = parsed.data.subject ?? 'dev-fjnu-student'
      const email = parsed.data.email ?? 'dev@fjayson.com'
      const nickname = parsed.data.nickname ?? '本地开发测试账号'
      const role: UserRole =
        parsed.data.role ?? resolveUserRole(config, subject, email) ?? 'admin'

      const user = authDb.upsertUser({
        issuer: 'dev://local',
        subject,
        nickname,
        email,
        role,
      })
      const session = authDb.createSession(user.id, sessionTtlMs, {
        userAgent: req.get('user-agent') ?? null,
        ip: req.ip ?? null,
      })
      res
        .cookie(cookieNames.sessionCookie, session.rawToken, {
          ...sessionBaseCookie,
          maxAge: sessionTtlMs,
        })
        .json({ ok: true, user, token: session.rawToken, expiresAt: session.expiresAt })
    })
  }

  return router
}
