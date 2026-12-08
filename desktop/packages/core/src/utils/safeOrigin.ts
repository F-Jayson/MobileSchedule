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
