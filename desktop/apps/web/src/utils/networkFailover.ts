import type { AuthSessionStatus } from '@fjnu-schedule/core'

export type AuthRouteChannel = 'primary' | 'cdn'

const DEFAULT_PRIMARY_ORIGIN = 'https://kb.fjayson.com'
const DEFAULT_FALLBACK_ORIGIN = 'https://cdn-kb.fjayson.com'

export async function probeCorsEndpoint(url: string, timeoutMs = 2500): Promise<boolean> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

function buildOidcDiscoveryUrl(issuerUrl: string): string {
  return `${issuerUrl.replace(/\/+$/, '')}/.well-known/openid-configuration`
}

/**
 * 始终优先探测不带 cdn- 前缀的主认证中心（auth.fjayson.com）；
 * 主认证中心不可达/超时/5xx 时，再探测备用加速认证中心（cdn-auth.fjayson.com）。
 */
export async function resolveBestAuthChannel(
  status: AuthSessionStatus | null,
  timeoutMs = 2500,
): Promise<{ channel: AuthRouteChannel; usedFallback: boolean }> {
  if (!status?.oidcIssuer || !status.fallbackOidcIssuer) {
    return { channel: 'primary', usedFallback: false }
  }
  const primaryOk = await probeCorsEndpoint(buildOidcDiscoveryUrl(status.oidcIssuer), timeoutMs)
  if (primaryOk) {
    return { channel: 'primary', usedFallback: false }
  }
  const fallbackOk = await probeCorsEndpoint(
    buildOidcDiscoveryUrl(status.fallbackOidcIssuer),
    timeoutMs,
  )
  if (fallbackOk) {
    return { channel: 'cdn', usedFallback: true }
  }
  return { channel: 'primary', usedFallback: false }
}

export async function resolveBestAccountCenterUrl(
  status: AuthSessionStatus | null,
  timeoutMs = 2500,
): Promise<string | null> {
  if (!status?.accountCenterUrl) return null
  if (!status.fallbackAccountCenterUrl || !status.oidcIssuer) {
    return status.accountCenterUrl
  }
  const primaryOk = await probeCorsEndpoint(buildOidcDiscoveryUrl(status.oidcIssuer), timeoutMs)
  if (primaryOk) {
    return status.accountCenterUrl
  }
  if (status.fallbackOidcIssuer) {
    const fallbackOk = await probeCorsEndpoint(
      buildOidcDiscoveryUrl(status.fallbackOidcIssuer),
      timeoutMs,
    )
    if (fallbackOk) {
      return status.fallbackAccountCenterUrl
    }
  }
  return status.accountCenterUrl
}

export function getSiteOrigins(status: AuthSessionStatus | null): {
  currentOrigin: string
  primaryOrigin: string
  fallbackOrigin: string | null
  alternateOrigin: string | null
  isFallbackSite: boolean
} {
  const currentOrigin = window.location.origin
  let primaryOrigin = status?.primaryOrigin || DEFAULT_PRIMARY_ORIGIN
  let fallbackOrigin = status?.fallbackOrigin ?? null

  if (!fallbackOrigin) {
    if (currentOrigin === DEFAULT_PRIMARY_ORIGIN) {
      fallbackOrigin = DEFAULT_FALLBACK_ORIGIN
    } else if (currentOrigin === DEFAULT_FALLBACK_ORIGIN) {
      primaryOrigin = DEFAULT_PRIMARY_ORIGIN
      fallbackOrigin = DEFAULT_FALLBACK_ORIGIN
    }
  }

  let alternateOrigin: string | null = null
  if (fallbackOrigin && currentOrigin === primaryOrigin) {
    alternateOrigin = fallbackOrigin
  } else if (fallbackOrigin && currentOrigin === fallbackOrigin) {
    alternateOrigin = primaryOrigin
  }

  return {
    currentOrigin,
    primaryOrigin,
    fallbackOrigin,
    alternateOrigin,
    isFallbackSite: Boolean(fallbackOrigin && currentOrigin === fallbackOrigin),
  }
}

export function buildSwitchedOriginUrl(targetOrigin: string): string {
  return `${targetOrigin.replace(/\/+$/, '')}${window.location.pathname}${window.location.search}${window.location.hash}`
}

export function registerFailoverServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  if (window.location.protocol !== 'https:') return
  const host = window.location.hostname
  if (host !== 'kb.fjayson.com' && host !== 'cdn-kb.fjayson.com') return
  navigator.serviceWorker.register('/sw-failover.js', { scope: '/' }).catch(() => {
    // 静默忽略不支持或受限的浏览器环境
  })
}
