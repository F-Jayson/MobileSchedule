import { BrowserWindow, session } from 'electron'
import {
  FJNU_ZHENGFANG_LOGIN_URL,
  FJNU_ZHENGFANG_SCHEDULE_URL,
  buildZhengfangPostBody,
  parseZhengfangKbListResponse,
  type ParsedZhengfangSchedule,
  type ZhengfangTerm,
} from '@fjnu-schedule/core'
import { isAllowedImportNavigation } from '../utils/importNavigation.js'

const IMPORT_PARTITION = 'fjnu-import-temp'

/** 课表接口超时：教务系统偶尔长时间不响应，超时后给出可读提示而不是让 IPC 一直挂起。 */
const SCHEDULE_FETCH_TIMEOUT_MS = 15_000
/** executeJavaScript 的整体兜底超时：页面脚本异常或接口挂起时也必须让调用方拿到结果。 */
const EXECUTE_TIMEOUT_MS = 20_000

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 福建师范大学正方教务系统安全隔离登录窗口。
 * 使用独立内存分区（不持久化 Cookie），用户亲自完成登录，退出即彻底清空会话。
 */
export class ZhengfangImportWindowManager {
  private loginWindow: BrowserWindow | null = null

  openLoginWindow(parent?: BrowserWindow | null): { opened: boolean; url: string } {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.focus()
      return { opened: true, url: this.loginWindow.webContents.getURL() || FJNU_ZHENGFANG_LOGIN_URL }
    }

    const importSession = session.fromPartition(IMPORT_PARTITION)
    const win = new BrowserWindow({
      width: 1024,
      height: 740,
      parent: parent ?? undefined,
      title: '福建师范大学正方教务系统登录（安全临时会话）',
      autoHideMenuBar: true,
      webPreferences: {
        partition: IMPORT_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    // 只允许停留在教务站点本身：非 HTTPS 或其它主机一律拦截，避免凭据被带到第三方页面
    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (!isAllowedImportNavigation(targetUrl)) {
        event.preventDefault()
      }
    })

    // 教务页里的 target="_blank" 链接不再开出未加固的新窗口
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    // 严格校验 TLS 证书，绝不忽略证书错误
    win.webContents.on('certificate-error', (event, _url, _error, _cert, callback) => {
      event.preventDefault()
      callback(false)
    })

    win.on('closed', () => {
      this.loginWindow = null
      // 窗口关闭后清理会话数据：这里不能 await（事件回调是同步的），
      // 但必须吞掉 Promise 拒绝，否则会变成未处理的 rejection 冒到主进程。
      void importSession.clearStorageData().catch(() => undefined)
      void importSession.clearCache().catch(() => undefined)
    })

    void win.loadURL(FJNU_ZHENGFANG_LOGIN_URL)
    this.loginWindow = win
    return { opened: true, url: FJNU_ZHENGFANG_LOGIN_URL }
  }

  async readScheduleFromOpenWindow(term: ZhengfangTerm): Promise<ParsedZhengfangSchedule> {
    if (!this.loginWindow || this.loginWindow.isDestroyed()) {
      throw new Error('请先点击“打开教务登录窗口”并完成登录')
    }

    const postBody = buildZhengfangPostBody(term)
    const script = `
      (async () => {
        try {
          const res = await fetch(${JSON.stringify(FJNU_ZHENGFANG_SCHEDULE_URL)}, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
            body: ${JSON.stringify(postBody)},
            signal: AbortSignal.timeout(${SCHEDULE_FETCH_TIMEOUT_MS}),
          });
          const text = await res.text();
          return { ok: res.ok, status: res.status, url: res.url, text, error: '' };
        } catch (error) {
          return { ok: false, status: 0, url: '', text: '', error: String((error && error.message) || error) };
        }
      })()
    `

    const response = await withTimeout(
      this.loginWindow.webContents.executeJavaScript(script, true) as Promise<{
        ok: boolean
        status: number
        url: string
        text: string
        error?: string
      }>,
      EXECUTE_TIMEOUT_MS,
      '读取教务课表超时，请确认网络通畅并重新登录后重试',
    )

    if (!response.ok) {
      if (response.status === 0) {
        throw new Error(
          `读取教务课表失败（${response.error || '网络异常或请求超时'}），请确认已完成登录后重试`,
        )
      }
      throw new Error(`教务接口返回异常状态码 HTTP ${response.status}，请确认已完成登录`)
    }
    return parseZhengfangKbListResponse(response.text, term)
  }

  async closeAndClear(): Promise<void> {
    const importSession = session.fromPartition(IMPORT_PARTITION)
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.close()
    }
    this.loginWindow = null
    await importSession.clearStorageData()
    await importSession.clearCache()
  }
}
