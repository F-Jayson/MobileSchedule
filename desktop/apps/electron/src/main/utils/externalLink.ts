/**
 * 渲染层外链放行策略：只允许 https，以及本机调试用的 http://localhost / 127.0.0.1。
 * 其它协议（`file:`、`javascript:`、自定义 scheme）一律不交给系统浏览器打开。
 */
export function isExternalLinkAllowed(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') return true
  if (parsed.protocol !== 'http:') return false
  return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
}
