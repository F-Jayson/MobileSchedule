import { Menu, Tray, nativeImage } from 'electron'

// 16x16 晴空蓝纯色小图标 SVG DataURL（无外部图标文件依赖）
const TRAY_ICON_DATA_URL =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#2563eb"/><rect x="7" y="10" width="18" height="15" rx="3" fill="#ffffff"/><rect x="7" y="10" width="18" height="5" rx="2" fill="#93c5fd"/><rect x="10" y="6" width="3" height="6" rx="1.5" fill="#ffffff"/><rect x="19" y="6" width="3" height="6" rx="1.5" fill="#ffffff"/></svg>',
    'utf8',
  ).toString('base64')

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
    const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL).resize({ width: 16, height: 16 })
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
