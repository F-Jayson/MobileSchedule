import { BrowserWindow, session } from 'electron'
import {
  FJNU_ZHENGFANG_LOGIN_URL,
  FJNU_ZHENGFANG_SCHEDULE_URL,
  buildZhengfangPostBody,
  parseZhengfangKbListResponse,
  type ParsedZhengfangSchedule,
  type ZhengfangTerm,
} from '@fjnu-schedule/core'

const IMPORT_PARTITION = 'fjnu-import-temp'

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

    // 强制 HTTPS，拒绝不安全跳转
    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (!targetUrl.startsWith('https://')) {
        event.preventDefault()
      }
    })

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
        const res = await fetch(${JSON.stringify(FJNU_ZHENGFANG_SCHEDULE_URL)}, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: ${JSON.stringify(postBody)},
        });
        const text = await res.text();
        return { ok: res.ok, status: res.status, url: res.url, text };
      })()
    `

    const response = (await this.loginWindow.webContents.executeJavaScript(script, true)) as {
      ok: boolean
      status: number
      url: string
      text: string
    }

    if (!response.ok) {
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
