import type { AuthSessionStatus } from '@fjnu-schedule/core'
import { sanitizeHttpOrigin } from '@fjnu-schedule/core'

export { sanitizeHttpOrigin }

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
  const primaryOrigin = sanitizeHttpOrigin(status?.primaryOrigin) ?? DEFAULT_PRIMARY_ORIGIN
  let fallbackOrigin = sanitizeHttpOrigin(status?.fallbackOrigin)

  if (!fallbackOrigin) {
    if (currentOrigin === DEFAULT_PRIMARY_ORIGIN) {
      fallbackOrigin = DEFAULT_FALLBACK_ORIGIN
    } else if (currentOrigin === DEFAULT_FALLBACK_ORIGIN) {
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

/**
 * 只接受 http/https 的绝对来源，其它（`javascript:`、`data:`、相对路径、
 * 带账号信息的 URL）一律视为无效并回退到默认域名。
 */
export function buildSwitchedOriginUrl(targetOrigin: string): string {
  const safeOrigin = sanitizeHttpOrigin(targetOrigin)
  if (!safeOrigin) {
    return `${window.location.origin}${window.location.pathname}${window.location.search}${window.location.hash}`
  }
  return `${safeOrigin}${window.location.pathname}${window.location.search}${window.location.hash}`
}

/**
 * 注册导航故障切换 Service Worker。
 *
 * 主/备域名不再写死在 `public/sw-failover.js` 里，而是由服务端下发的
 * `AuthSessionStatus.primaryOrigin/fallbackOrigin` 决定，并通过注册地址的查询参数传入；
 * 部署换域名时只需改服务端配置，无需重新发布前端脚本。
 *
 * 仅在 https 且当前来源确实是「主域名或备用域名」之一时注册——其它环境（localhost 调试、
 * 自建镜像）没有对应的备选站点，注册了也只会在每次导航多等一次超时探测。
 */
export function registerFailoverServiceWorker(status: AuthSessionStatus | null): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  if (window.location.protocol !== 'https:') return
  const { currentOrigin, primaryOrigin, fallbackOrigin } = getSiteOrigins(status)
  if (!fallbackOrigin) return
  if (currentOrigin !== primaryOrigin && currentOrigin !== fallbackOrigin) return
  const search = new URLSearchParams({ primary: primaryOrigin, fallback: fallbackOrigin })
  const scriptUrl = `/sw-failover.js?${search.toString()}`
  if (registeredScriptUrl === scriptUrl) return
  registeredScriptUrl = scriptUrl
  navigator.serviceWorker.register(scriptUrl, { scope: '/' }).catch(() => {
    // 静默忽略不支持或受限的浏览器环境；下次拿到状态时再试
    registeredScriptUrl = null
  })
}

/** 已注册的脚本地址，避免每次拿到状态都重复 register（同 scope 重复注册会反复重启 worker） */
let registeredScriptUrl: string | null = null
