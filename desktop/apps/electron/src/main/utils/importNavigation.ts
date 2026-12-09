/**
 * 教务导入窗口的导航白名单。
 *
 * 该窗口以独立内存分区加载正方教务系统，用户在其中输入真实账号密码，
 * 因此只允许停留在教务站点本身：任何其它主机、任何明文协议都直接拒绝，
 * 避免被页面内的链接或重定向带到第三方站点继续收集凭据。
 */
export const ALLOWED_IMPORT_HOSTS = new Set(['jwglxt.fjnu.edu.cn'])

export function isAllowedImportNavigation(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  return ALLOWED_IMPORT_HOSTS.has(parsed.hostname.toLowerCase())
}
