import { Menu, Tray, nativeImage } from 'electron'

// 32x32 晴空蓝圆角日历真 PNG 图标（Windows / macOS / Linux 原生全兼容）
const APP_ICON_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAhElEQVR4nGNgwANUk1//pwbGZwfNLCXLMbS2HK8j6GU5VkfQ23IMRwwJByADStRgOIBY19LCAWBHjDoAl8Tko39RMDJAlyNGzdB3AKV41AEkO4DaYGg7gJAaSswYdcBoGhh1wMCnAVytIno4YGg1SmnqgAHvmAyKrhm9HIHXclo5Bp8dAEF8d59fmnEUAAAAAElFTkSuQmCC'

export function createAppNativeIcon(size = 32) {
  const img = nativeImage.createFromBuffer(Buffer.from(APP_ICON_PNG_BASE64, 'base64'))
  return size === 32 ? img : img.resize({ width: size, height: size })
}

export interface TrayCallbacks {
  onShowMain: () => void
  onToggleWidget: () => void
  onTriggerReminderCheck: () => void
  onQuit: () => void
}

/** 桌面系统托盘管理器 */
export class TrayManager {
  private tray: Tray | null = null

  create(callbacks: TrayCallbacks): void {
    if (this.tray) return
    const icon = createAppNativeIcon(16)
    const tray = new Tray(icon)
    tray.setToolTip('福建师范大学课程表')

    const menu = Menu.buildFromTemplate([
      { label: '打开主窗口', click: () => callbacks.onShowMain() },
      { label: '显示 / 隐藏桌面课表挂件', click: () => callbacks.onToggleWidget() },
      { label: '立即检查课前提醒', click: () => callbacks.onTriggerReminderCheck() },
      { type: 'separator' },
      { label: '退出课程表', click: () => callbacks.onQuit() },
    ])

    tray.setContextMenu(menu)
    tray.on('double-click', () => callbacks.onShowMain())
    this.tray = tray
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }
}
