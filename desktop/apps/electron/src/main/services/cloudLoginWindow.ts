import { randomUUID } from 'node:crypto'
import { BrowserWindow, session } from 'electron'
import { isSafeCloudOrigin, normalizeCloudOrigin, type AuthUser } from '@fjnu-schedule/core'

/**
 * 云账号统一登录隔离窗口。
 *
 * 与教务导入窗口（`zhengfangImportWindow.ts`）同样的加固思路：每次登录使用独立内存分区并开启
 * `contextIsolation` / `sandbox`、禁用 `nodeIntegration`，页面里运行的任何脚本都拿不到主进程权限。
 * 登录成功后服务端回调 `/api/auth/oidc/callback` 并通过 `mobileschedule://auth/callback?ticket=...`
 * 回传一次性票据；本模块通过四层捕获机制确保无论是否有用户手势、系统是否注册自定义协议都能稳定收票：
 * 1. 会话级 `protocol.handle('mobileschedule', ...)` 直接拦截自定义协议请求；
 * 2. `will-redirect` 与 `will-navigate` 拦截重定向与脚本跳转；
 * 3. `did-finish-load` 抵达 `/api/auth/oidc/callback` 时兜底从 DOM 读取 `a[href^="mobileschedule://auth/callback"]`；
 * 4. 自动检测 `/?authError=...` 回跳并立即给出可读中文错误，避免窗口停留在异常页面。
 */

/** 云账号登录专用协议名与深链前缀。 */
export const CLOUD_AUTH_SCHEME = 'mobileschedule'
export const CLOUD_AUTH_CALLBACK_PREFIX = `${CLOUD_AUTH_SCHEME}://auth/callback`

/** 登录窗口最长存活时间：IdP 长时间无响应时必须给调用方一个明确结果，而不是永久挂起。 */
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  oidc_not_configured: '服务端尚未完成统一账号中心（OIDC）配置，请联系管理员',
  idp_unavailable: '统一账号中心暂时无法连接，请稍后重试或切换备用线路',
  expired: '登录会话已过期或已使用，请重新点击登录',
  verification_failed: '统一账号身份校验未通过，请重新登录',
}

/** 移动端 OIDC 代理登录在服务端侧的深链结果。 */
export interface CloudLoginCallbackResult {
  /** 服务端下发的一次性登录票据，用于 `POST /api/auth/mobile/exchange` 换会话令牌。 */
  ticket: string
  /** 服务端返回的回跳原始 URL，便于排障与日志。 */
  callbackUrl: string
}

export interface OpenCloudLoginWindowOptions {
  /** 登录起始 URL（`${origin}/api/auth/oidc/start?...`）。 */
  startUrl: string
  /** 父窗口：让登录窗口作为模态子窗口跟随主窗口。 */
  parent?: BrowserWindow | null
  /** 超时毫秒数，缺省 5 分钟。 */
  timeoutMs?: number
  /** 取消/超时/失败的统一出口，便于调用方清理上下文。 */
  onError?: (message: string) => void
}

/**
 * 判断一个导航目标是否属于登录窗口允许放行的地址：
 * - `mobileschedule://auth/callback` 深链由本模块拦截后处理；
 * - `https:`（公网统一账号）与回环地址上的 `http:`（本地联调）放行；
 * - 其它协议（`javascript:`、`data:`、`file:` …）一律拒绝。
 */
export function isAllowedCloudAuthNavigation(rawUrl: string): boolean {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) return false
  if (trimmed.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) return true
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:') return true
    if (parsed.protocol === 'http:') {
      return (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]'
      )
    }
    return false
  } catch {
    return false
  }
}

/** 从 `mobileschedule://auth/callback?ticket=...` 深链中提取一次性票据。 */
export function extractCloudAuthTicket(rawUrl: string): string | null {
  if (!rawUrl.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) return null
  try {
    const queryStart = rawUrl.indexOf('?')
    if (queryStart < 0) return null
    const params = new URLSearchParams(rawUrl.slice(queryStart + 1))
    const ticket = params.get('ticket')
    const trimmed = ticket?.trim() ?? ''
    if (trimmed.length < 20 || trimmed.length > 200) return null
    return trimmed
  } catch {
    return null
  }
}

/** 检测服务端失败回跳 `/?authError=...` 并转换为可读中文错误消息。 */
export function extractCloudAuthError(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    const code = parsed.searchParams.get('authError')?.trim()
    if (!code) return null
    return AUTH_ERROR_MESSAGES[code] ?? `统一账号登录失败（${code}），请重新登录`
  } catch {
    return null
  }
}

/** 判断 URL 是否为服务端 OIDC 回调中转页。 */
export function isCloudOidcCallbackPage(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return parsed.pathname.replace(/\/+$/, '').endsWith('/api/auth/oidc/callback')
  } catch {
    return false
  }
}

/** 校验登录起始 URL 只指向安全的云账号来源（避免把窗口导向未知站点）。 */
export function assertSafeCloudStartUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) {
    throw new Error('云账号登录地址不能为空，请检查云服务地址配置')
  }
  let origin: string
  try {
    origin = new URL(trimmed).origin
  } catch {
    throw new Error(`云账号登录地址不是合法的 URL：${trimmed}`)
  }
  const safeOrigin = normalizeCloudOrigin(origin)
  if (!isSafeCloudOrigin(safeOrigin)) {
    throw new Error(`云账号登录地址不安全：${safeOrigin}`)
  }
  return trimmed
}

type LoginOutcome =
  | { ok: true; value: CloudLoginCallbackResult }
  | { ok: false; error: Error }

/**
 * 云账号 OIDC 登录窗口管理器：一次登录打开一个独立内存隔离窗口，等待深链回跳或回调页收票。
 */
export class CloudLoginWindowManager {
  private activeWindow: BrowserWindow | null = null
  private activeReject: ((error: Error) => void) | null = null

  /** 当前是否有登录窗口处于打开状态。 */
  isOpen(): boolean {
    return Boolean(this.activeWindow && !this.activeWindow.isDestroyed())
  }

  /**
   * 打开登录窗口并等待 `mobileschedule://auth/callback?ticket=...` 深链。
   * 用户手动关闭窗口或超时会抛出可读中文错误，不会让 IPC 调用永久挂起。
   */
  async openAndWait(
    options: OpenCloudLoginWindowOptions,
  ): Promise<CloudLoginCallbackResult> {
    const startUrl = assertSafeCloudStartUrl(options.startUrl)
    const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS)

    // 同一时刻只允许一个登录窗口：旧窗口会主动关闭并让旧的 Promise 立即失败。
    this.closeActive('登录窗口已被新的登录请求替换')

    // 每次登录使用独立非持久化内存分区，彻底规避关闭清理竞态与残留会话干扰。
    const partitionName = `fjnu-cloud-auth-${randomUUID().slice(0, 12)}`
    const authSession = session.fromPartition(partitionName)

    const win = new BrowserWindow({
      width: 980,
      height: 760,
      parent: options.parent ?? undefined,
      title: '统一账号登录（安全隔离窗口）',
      autoHideMenuBar: true,
      webPreferences: {
        partition: partitionName,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    this.activeWindow = win

    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let resolvePending: ((value: LoginOutcome) => void) | null = null
    const pending = new Promise<LoginOutcome>((resolve) => {
      resolvePending = resolve
    })

    const cleanupSession = (): void => {
      try {
        authSession.protocol.unhandle(CLOUD_AUTH_SCHEME)
      } catch {
        // 协议未注册或会话已回收时忽略
      }
      void authSession.clearStorageData().catch(() => undefined)
      void authSession.clearCache().catch(() => undefined)
    }

    const finish = (outcome: LoginOutcome): void => {
      if (settled) return
      settled = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      this.activeReject = null
      if (this.activeWindow === win) {
        this.activeWindow = null
      }
      resolvePending?.(outcome)
      if (!win.isDestroyed()) {
        win.close()
      }
      cleanupSession()
    }
    this.activeReject = (error: Error) => {
      finish({ ok: false, error })
    }

    timer = setTimeout(() => {
      finish({
        ok: false,
        error: new Error('云账号登录超时（5 分钟未完成），请重新点击登录并完成统一账号验证'),
      })
    }, timeoutMs)

    const handleTargetUrl = (targetUrl: string): boolean => {
      if (targetUrl.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) {
        const ticket = extractCloudAuthTicket(targetUrl)
        if (!ticket) {
          finish({
            ok: false,
            error: new Error('统一账号登录回调缺少有效票据，请重新登录'),
          })
          return true
        }
        finish({ ok: true, value: { ticket, callbackUrl: targetUrl } })
        return true
      }

      const authError = extractCloudAuthError(targetUrl)
      if (authError) {
        finish({ ok: false, error: new Error(authError) })
        return true
      }
      return false
    }

    // 第 1 层：在独立会话中直接接管 mobileschedule:// 协议，避免 Chromium 无手势拦截或弹窗。
    try {
      authSession.protocol.handle(CLOUD_AUTH_SCHEME, (request) => {
        handleTargetUrl(request.url)
        return new Response('', { status: 204 })
      })
    } catch {
      // 某些受限环境下协议注册不可用时，仍由后续事件与 DOM 兜底拦截
    }

    // 第 2 层：拦截 HTTP 重定向与页面脚本跳转。
    win.webContents.on('will-redirect', (event, targetUrl) => {
      if (handleTargetUrl(targetUrl)) {
        event.preventDefault()
        return
      }
      if (!isAllowedCloudAuthNavigation(targetUrl)) {
        event.preventDefault()
      }
    })

    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (handleTargetUrl(targetUrl)) {
        event.preventDefault()
        return
      }
      if (!isAllowedCloudAuthNavigation(targetUrl)) {
        event.preventDefault()
      }
    })

    win.webContents.on('did-navigate', (_event, url) => {
      handleTargetUrl(url)
    })

    // 第 3 层：当服务端回调中转页加载完成但脚本跳自定义协议被拦截时，直接从 DOM 提取票据链接。
    win.webContents.on('did-finish-load', () => {
      if (settled || win.isDestroyed()) return
      const currentUrl = win.webContents.getURL()
      if (handleTargetUrl(currentUrl)) return
      if (!isCloudOidcCallbackPage(currentUrl)) return

      void win.webContents
        .executeJavaScript(
          `(() => {
            const link = document.querySelector('a[href^="${CLOUD_AUTH_CALLBACK_PREFIX}"]');
            return link ? link.getAttribute('href') : null;
          })()`,
        )
        .then((href: unknown) => {
          if (typeof href === 'string' && href.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) {
            handleTargetUrl(href)
          }
        })
        .catch(() => undefined)
    })

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
      // -3 (ABORTED) 是窗口被主动关闭/重定向打断时的正常状态码，不视为失败。
      if (errorCode === -3 || settled) return
      if (validatedUrl && handleTargetUrl(validatedUrl)) return
      finish({
        ok: false,
        error: new Error(
          `云账号登录页面加载失败（${errorDescription || `错误码 ${errorCode}`}），请检查网络后重试`,
        ),
      })
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      handleTargetUrl(url)
      return { action: 'deny' }
    })

    win.webContents.on('certificate-error', (event, _url, _error, _cert, callback) => {
      event.preventDefault()
      callback(false)
    })

    win.on('closed', () => {
      if (!settled) {
        const error = new Error('已取消统一账号登录：登录窗口被关闭')
        options.onError?.(error.message)
        finish({ ok: false, error })
      } else {
        cleanupSession()
      }
    })

    try {
      await win.loadURL(startUrl)
    } catch (error) {
      const code = (error as { code?: string } | null)?.code
      if (!settled && code !== 'ERR_ABORTED') {
        finish({
          ok: false,
          error: new Error(
            `无法打开云账号登录页面：${error instanceof Error ? error.message : String(error)}`,
          ),
        })
      }
    }

    const outcome = await pending
    if (!outcome.ok) {
      options.onError?.(outcome.error.message)
      throw outcome.error
    }
    return outcome.value
  }

  /** 主动关闭当前登录窗口（应用退出或用户取消时调用）。 */
  closeActive(reason = '已取消统一账号登录'): void {
    const win = this.activeWindow
    const reject = this.activeReject
    this.activeWindow = null
    this.activeReject = null
    if (win && !win.isDestroyed()) {
      win.close()
    }
    reject?.(new Error(reason))
  }

  /** 清理遗留的持久化登录分区数据（应用退出时兜底调用）。 */
  async clearPartition(): Promise<void> {
    try {
      const legacySession = session.fromPartition('persist:fjnu-cloud-auth')
      await legacySession.clearStorageData()
      await legacySession.clearCache()
    } catch {
      // 应用退出阶段 session 可能已不可用，忽略清理失败。
    }
  }
}

/** 返回给上层（IPC / 服务）的登录用户信息，复用 core 的 `AuthUser` 契约。 */
export type CloudAuthUser = AuthUser
