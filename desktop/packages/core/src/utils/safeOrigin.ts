/**
 * 站点来源（origin）白名单校验。
 *
 * 服务端下发的 `primaryOrigin` / `fallbackOrigin` 会直接用于页面跳转与健康探测，
 * 因此只接受干净的 http/https 来源：拒绝 `javascript:`、`data:`、相对路径、
 * 带账号密码或带路径/查询的 URL。校验失败时调用方应回退到内置默认域名。
 */
export function sanitizeHttpOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null
  return parsed.origin
}

/** 云账号服务允许的明文 http 回环主机名（本地联调与自建内网调试）。 */
const CLOUD_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * 解析云账号服务器来源，失败时返回原因而不是 null，便于 `normalizeCloudOrigin` 抛出可读错误。
 *
 * 与 `sanitizeHttpOrigin` 的差别是：这条链路会把长期令牌发往该地址，因此对明文 http 的容忍面
 * 收窄到回环地址，公网必须使用 https，避免令牌在透明代理或同网段被抓包。
 */
function parseCloudOrigin(rawUrl: string): { origin: string } | { reason: string } {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) {
    return { reason: '地址不能为空' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { reason: '不是合法的 URL 地址' }
  }
  if (parsed.username || parsed.password) {
    return { reason: '不允许在地址中包含用户名或密码' }
  }
  if (parsed.hash) {
    return { reason: '不允许包含 # 片段' }
  }
  if (parsed.pathname !== '/' || parsed.search) {
    return { reason: '只接受根路径，不能包含路径或查询参数' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { reason: '只允许 https 协议，或 http 协议的本地回环地址' }
  }
  if (parsed.protocol === 'http:' && !CLOUD_LOOPBACK_HOSTS.has(parsed.hostname)) {
    return { reason: '只允许 https 协议，或 http 协议的本地回环地址' }
  }
  return { origin: parsed.origin }
}

/** 是否是可用于云账号服务器的安全来源（https，或回环地址上的 http）。 */
export function isSafeCloudOrigin(rawUrl: string): boolean {
  return 'origin' in parseCloudOrigin(rawUrl)
}

/**
 * 规范化云账号服务器来源：校验失败时抛出带明确中文原因的 Error，成功时返回去除末尾斜杠的 origin。
 * 调用方（IPC 配置写入、同步请求前）应据此拒绝把令牌发往不安全的地址。
 */
export function normalizeCloudOrigin(rawUrl: string): string {
  const result = parseCloudOrigin(rawUrl)
  if ('reason' in result) {
    throw new Error(`云服务地址不合法：${result.reason}（${String(rawUrl)}）`)
  }
  return result.origin
}
