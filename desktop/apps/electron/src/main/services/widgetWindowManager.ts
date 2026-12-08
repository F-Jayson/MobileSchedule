import { join } from 'node:path'
import { BrowserWindow, screen } from 'electron'
import type { DesktopPreferences, DesktopSettingsStore } from '../repo/desktopSettingsStore.js'

/** 独立无边框半透明桌面课表挂件窗口管理器 */
export class WidgetWindowManager {
  private widgetWindow: BrowserWindow | null = null

  constructor(private readonly settingsStore: DesktopSettingsStore) {}

  syncWithPreferences(prefs: DesktopPreferences): void {
    if (prefs.widgetEnabled) {
      this.show(prefs)
    } else {
      this.hide()
    }
  }

  show(prefs: DesktopPreferences = this.settingsStore.getPreferences()): void {
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.setAlwaysOnTop(prefs.widgetAlwaysOnTop)
      this.widgetWindow.setOpacity(prefs.widgetOpacity)
      this.widgetWindow.show()
      return
    }

    const workArea = screen.getPrimaryDisplay().workArea
    const defaultWidth = 340
    const defaultHeight = 420
    const bounds = prefs.widgetBounds ?? {
      x: Math.max(20, workArea.x + workArea.width - defaultWidth - 24),
      y: workArea.y + 32,
      width: defaultWidth,
      height: defaultHeight,
    }

    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: 260,
      minHeight: 200,
      frame: false,
      transparent: true,
      resizable: true,
      skipTaskbar: true,
      alwaysOnTop: prefs.widgetAlwaysOnTop,
      opacity: prefs.widgetOpacity,
      title: '福建师大桌面课表挂件',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    // 拖动/缩放期间 moved/resized 会连续触发，若逐次落盘，在 sql.js 回退引擎上每次都要整库导出，
    // 会造成明显卡顿。这里合并为尾随去抖，并在窗口关闭前补一次最终写入。
    let boundsTimer: NodeJS.Timeout | null = null
    const persistBounds = () => {
      if (win.isDestroyed()) return
      const b = win.getBounds()
      this.settingsStore.updatePreferences({
        widgetBounds: { x: b.x, y: b.y, width: b.width, height: b.height },
      })
    }
    const flushBounds = () => {
      if (boundsTimer) {
        clearTimeout(boundsTimer)
        boundsTimer = null
      }
      persistBounds()
    }
    const schedulePersistBounds = () => {
      if (boundsTimer) {
        clearTimeout(boundsTimer)
      }
      boundsTimer = setTimeout(() => {
        boundsTimer = null
        persistBounds()
      }, 300)
      boundsTimer.unref?.()
    }
    win.on('moved', schedulePersistBounds)
    win.on('resized', schedulePersistBounds)
    win.on('close', flushBounds)
    win.on('closed', () => {
      if (boundsTimer) {
        clearTimeout(boundsTimer)
        boundsTimer = null
      }
      if (this.widgetWindow === win) {
        this.widgetWindow = null
      }
    })

    if (process.env['ELECTRON_RENDERER_URL']) {
      void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#widget`)
    } else {
      void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'widget' })
    }

    this.widgetWindow = win
  }

  hide(): void {
    if (this.widgetWindow && !this.widgetWindow.isDestroyed()) {
      this.widgetWindow.close()
    }
    this.widgetWindow = null
  }

  toggle(): boolean {
    const next = !this.settingsStore.getPreferences().widgetEnabled
    const updated = this.settingsStore.updatePreferences({ widgetEnabled: next })
    this.syncWithPreferences(updated)
    return next
  }

  isOpen(): boolean {
    return Boolean(this.widgetWindow && !this.widgetWindow.isDestroyed())
  }
}
