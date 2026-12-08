// 极简导航故障切换 Service Worker：
// 1) 始终优先尝试当前访问的源站（不缓存 HTML 或 API，绝不产生旧缓存问题）
// 2) 仅在页面导航请求超时或返回 502/503/504 时，探活备选域名并自动 302 跳转（共享父域 Cookie 免重登）

const PRIMARY_ORIGIN = 'https://kb.fjayson.com'
const FALLBACK_ORIGIN = 'https://cdn-kb.fjayson.com'
const NAV_TIMEOUT_MS = 4500
const HEALTH_TIMEOUT_MS = 3000

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

function fetchWithTimeout(input, init, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer))
}

async function isOriginHealthy(origin) {
  try {
    const res = await fetchWithTimeout(
      `${origin}/api/health`,
      { method: 'GET', mode: 'cors', cache: 'no-store', credentials: 'omit' },
      HEALTH_TIMEOUT_MS,
    )
    return res.ok
  } catch {
    return false
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.mode !== 'navigate') return

  const url = new URL(req.url)
  if (url.pathname.startsWith('/api/')) return

  let alternateOrigin = null
  if (url.origin === PRIMARY_ORIGIN) {
    alternateOrigin = FALLBACK_ORIGIN
  } else if (url.origin === FALLBACK_ORIGIN) {
    alternateOrigin = PRIMARY_ORIGIN
  } else {
    return
  }

  event.respondWith(
    (async () => {
      try {
        const res = await fetchWithTimeout(req, {}, NAV_TIMEOUT_MS)
        if (res.status < 502 || res.status > 504) {
          return res
        }
      } catch {
        // 当前域名导航超时或网络中断，尝试备选域名
      }

      const healthy = await isOriginHealthy(alternateOrigin)
      if (healthy) {
        const target = `${alternateOrigin}${url.pathname}${url.search}${url.hash}`
        return Response.redirect(target, 302)
      }

      // 若备选也不通，回退原始请求让浏览器显示标准网络错误
      return fetch(req)
    })(),
  )
})
