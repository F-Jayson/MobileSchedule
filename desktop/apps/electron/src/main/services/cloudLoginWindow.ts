import { BrowserWindow, session } from 'electron'
import { isSafeCloudOrigin, normalizeCloudOrigin, type AuthUser } from '@fjnu-schedule/core'

/**
 * 云账号统一登录隔离窗口。
 *
 * 与教务导入窗口（`zhengfangImportWindow.ts`）同样的加固思路：独立分区并开启
 * `contextIsolation` / `sandbox`、禁用 `nodeIntegration`，页面里运行的任何脚本都拿不到主进程权限。
 * 登录成功后服务端会把统一账号会话交给「移动端代理流程」：服务端 302 到
 * `mobileschedule://auth/callback?ticket=...`，窗口拦截该深链并把一次性票据交回主进程换票。
 */

/** 云账号登录专用分区：与其它模块完全隔离，登录完成后立即清理存储。 */
export const CLOUD_AUTH_PARTITION = 'persist:fjnu-cloud-auth'

/** 服务端回调到客户端的自定义深链协议头。 */
export const CLOUD_AUTH_CALLBACK_PREFIX = 'mobileschedule://auth/callback'

/** 登录窗口最长存活时间：IdP 长时间无响应时必须给调用方一个明确结果，而不是永久挂起。 */
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000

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
    // 自定义协议不是标准 http(s)，URL 仍能解析出 searched query；用 slice 兜底避免个别平台的兼容差异。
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
 * 云账号 OIDC 登录窗口管理器：一次登录打开一个隔离窗口，等待深链回跳并取回票据。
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

    const authSession = session.fromPartition(CLOUD_AUTH_PARTITION)
    const win = new BrowserWindow({
      width: 980,
      height: 760,
      parent: options.parent ?? undefined,
      title: '统一账号登录（安全隔离窗口）',
      autoHideMenuBar: true,
      webPreferences: {
        partition: CLOUD_AUTH_PARTITION,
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
      // 让关闭窗口这类同步事件也能把结果交给同一个出口。
      resolvePending?.(outcome)
      if (!win.isDestroyed()) {
        win.close()
      }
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
      if (!targetUrl.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) return false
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

    // 深链回跳可能以重定向或页面内 location.replace 两种方式触发，两条链路都要拦截。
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

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl) => {
      // -3 (ABORTED) 是窗口被主动关闭/重定向打断时的正常状态码，不视为失败。
      if (errorCode === -3) return
      if (validatedUrl && validatedUrl.startsWith(CLOUD_AUTH_CALLBACK_PREFIX)) return
      finish({
        ok: false,
        error: new Error(
          `云账号登录页面加载失败（${errorDescription || `错误码 ${errorCode}`}），请检查网络后重试`,
        ),
      })
    })

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    win.webContents.on('certificate-error', (event, _url, _error, _cert, callback) => {
      event.preventDefault()
      callback(false)
    })

    win.on('closed', () => {
      if (!settled) {
        const error = new Error('已取消统一账号登录：登录窗口被关闭')
        options.onError?.(error.message)
        finish({ ok: false, error })
      }
      // 窗口关闭后清空会话存储：登录态只用于换票，不需要留在浏览器分区里。
      void authSession.clearStorageData().catch(() => undefined)
      void authSession.clearCache().catch(() => undefined)
    })

    try {
      await win.loadURL(startUrl)
    } catch (error) {
      finish({
        ok: false,
        error: new Error(
          `无法打开云账号登录页面：${error instanceof Error ? error.message : String(error)}`,
        ),
      })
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

  /** 清理登录分区数据（退出应用时调用，确保分区里不留残留会话）。 */
  async clearPartition(): Promise<void> {
    try {
      const authSession = session.fromPartition(CLOUD_AUTH_PARTITION)
      await authSession.clearStorageData()
      await authSession.clearCache()
    } catch {
      // 应用退出阶段 session 可能已不可用，忽略清理失败。
    }
  }
}

/** 返回给上层（IPC / 服务）的登录用户信息，复用 core 的 `AuthUser` 契约。 */
export type CloudAuthUser = AuthUser
