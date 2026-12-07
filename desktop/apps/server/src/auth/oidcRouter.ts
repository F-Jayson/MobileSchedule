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

export function createKeycloakOidcAdapter(settings: OidcConfig): OidcProviderAdapter {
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
      const displayName = [claims.name, claims.preferred_username].find(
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
}

export function resolveAuthCookieNames(config: ServerConfig): AuthCookieNames {
  const publicUrl = config.oidc?.publicOrigin ?? new URL(config.clientOrigin)
  const secure = publicUrl.protocol === 'https:'
  return {
    sessionCookie: secure ? '__Host-schedule-session' : 'schedule-session-dev',
    oidcFlowCookie: secure ? '__Host-schedule-oidc' : 'schedule-oidc-dev',
    secure,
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

export function createAuthRouter(options: {
  config: ServerConfig
  authDb: AuthDatabase
  oidcAdapter?: OidcProviderAdapter | null
}) {
  const { config, authDb } = options
  const router = Router()
  const cookieNames = resolveAuthCookieNames(config)
  const baseCookie: CookieOptions = {
    httpOnly: true,
    secure: cookieNames.secure,
    sameSite: 'lax',
    path: '/',
  }
  const sessionTtlMs = config.sessionTtlDays * 24 * 60 * 60 * 1000
  const publicOrigin = config.oidc?.publicOrigin ?? new URL(config.clientOrigin)
  const callbackUrl = new URL(`${API_PREFIX}/callback`, publicOrigin)
  const adapter =
    options.oidcAdapter !== undefined
      ? options.oidcAdapter
      : config.oidc
        ? createKeycloakOidcAdapter(config.oidc)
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
    const token = readCookie(req, cookieNames.sessionCookie)
    const user: AuthUser | null = token ? authDb.findUserBySessionToken(token) : null
    const payload: AuthSessionStatus = {
      authenticated: Boolean(user),
      user,
      oidcConfigured: Boolean(adapter && config.oidc),
      oidcIssuer: config.oidc?.issuerUrl.href ?? null,
      accountCenterUrl: config.oidc?.accountCenterUrl ?? null,
      devLoginEnabled: config.devAuthEnabled,
    }
    res.json(payload)
  })

  router.get('/oidc/start', async (req, res) => {
    if (!adapter || !config.oidc) {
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

    const returnTo = sanitizeReturnPath(req.query.returnTo, publicOrigin)
    const rawBrowserKey = randomBytes(32).toString('base64url')
    const browserHash = createHash('sha256').update(rawBrowserKey).digest('hex')
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const pkceVerifier = oidc.randomPKCECodeVerifier()
    const codeChallenge = await oidc.calculatePKCECodeChallenge(pkceVerifier)

    let authorizationUrl: URL
    try {
      authorizationUrl = await adapter.buildAuthorizationUrl({
        redirectUri: callbackUrl.href,
        state,
        nonce,
        codeChallenge,
      })
    } catch (err) {
      console.warn('[schedule-oidc] Identity provider authorization endpoint unavailable', err)
      res.redirect(303, '/?authError=idp_unavailable')
      return
    }

    authDb.createOidcFlow({
      browserHash,
      state,
      nonce,
      pkceVerifier,
      returnTo,
      expiresAt: Date.now() + FLOW_TTL_MS,
    })

    res
      .cookie(cookieNames.oidcFlowCookie, rawBrowserKey, {
        ...baseCookie,
        maxAge: FLOW_TTL_MS,
      })
      .redirect(303, authorizationUrl.href)
  })

  router.get('/oidc/callback', async (req, res) => {
    if (!adapter || !config.oidc) {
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
      res.clearCookie(cookieNames.oidcFlowCookie, baseCookie).redirect(303, '/?authError=expired')
      return
    }

    const browserHash = createHash('sha256').update(rawBrowserKey).digest('hex')
    const flow = authDb.claimOidcFlow(browserHash, state)
    if (!flow) {
      res.clearCookie(cookieNames.oidcFlowCookie, baseCookie).redirect(303, '/?authError=expired')
      return
    }

    const queryIndex = req.originalUrl.indexOf('?')
    const fullCallbackUrl = new URL(callbackUrl.href)
    if (queryIndex >= 0) {
      fullCallbackUrl.search = req.originalUrl.slice(queryIndex + 1)
    }

    let claims: OidcClaimsResult
    try {
      claims = await adapter.exchangeCode({
        callbackUrl: fullCallbackUrl,
        pkceVerifier: flow.pkceVerifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
      })
    } catch (err) {
      console.warn('[schedule-oidc] Authorization code verification failed', err)
      authDb.deleteOidcFlow(browserHash)
      res
        .clearCookie(cookieNames.oidcFlowCookie, baseCookie)
        .redirect(303, '/?authError=verification_failed')
      return
    }

    const role = resolveUserRole(config, claims.subject, claims.email)
    const user = authDb.upsertUser({
      issuer: claims.issuer,
      subject: claims.subject,
      nickname: claims.nickname,
      email: claims.email,
      role,
    })

    const session = authDb.createSession(user.id, sessionTtlMs, {
      userAgent: req.get('user-agent') ?? null,
      ip: req.ip ?? null,
    })
    authDb.deleteOidcFlow(browserHash)

    res
      .clearCookie(cookieNames.oidcFlowCookie, baseCookie)
      .cookie(cookieNames.sessionCookie, session.rawToken, {
        ...baseCookie,
        maxAge: sessionTtlMs,
      })
      .redirect(303, flow.returnTo)
  })

  router.post('/logout', async (req, res) => {
    const token = readCookie(req, cookieNames.sessionCookie)
    if (token) {
      authDb.revokeSession(token)
    }
    const wantGlobal = req.query.global === '1' || req.body?.global === true
    let endSessionUrl: string | null = null
    if (wantGlobal && adapter?.getEndSessionUrl) {
      endSessionUrl = await adapter.getEndSessionUrl(publicOrigin.href)
    }
    res
      .clearCookie(cookieNames.sessionCookie, baseCookie)
      .json({ ok: true, endSessionUrl })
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
          ...baseCookie,
          maxAge: sessionTtlMs,
        })
        .json({ ok: true, user })
    })
  }

  return router
}
