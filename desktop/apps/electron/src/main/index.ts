import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { DesktopDatabase } from './db/database.js'
import { scheduleChangeBus } from './bus/scheduleChangeBus.js'
import { registerIpcHandlers } from './ipc/registerIpcHandlers.js'
import { ScheduleRepository } from './repo/scheduleRepository.js'
import { EffectiveScheduleService } from './services/effectiveScheduleService.js'
import { ImportCoordinator } from './repo/importCoordinator.js'
import { ZhengfangImportWindowManager } from './services/zhengfangImportWindow.js'
import { CampusSnapshotStore } from './repo/campusSnapshotStore.js'

let mainWindow: BrowserWindow | null = null
let database: DesktopDatabase | null = null
let unsubscribeBus: (() => void) | null = null
const zhengfangWindow = new ZhengfangImportWindowManager()

const isSmokeTest = process.argv.includes('--smoke-test')
const screenshotArgIndex = process.argv.indexOf('--screenshot')
const screenshotPath =
  screenshotArgIndex >= 0 && process.argv[screenshotArgIndex + 1]
    ? process.argv[screenshotArgIndex + 1]
    : null

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: '福建师范大学课程表',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.on('ready-to-show', () => {
    if (!isSmokeTest) {
      win.show()
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

async function bootstrap(): Promise<void> {
  const dbPath = join(app.getPath('userData'), 'fjnu-schedule.db')
  database = await DesktopDatabase.open(dbPath)
  const repository = new ScheduleRepository(database, scheduleChangeBus)
  const effectiveSchedule = new EffectiveScheduleService(repository)
  const importCoordinator = new ImportCoordinator(database, repository, scheduleChangeBus)
  const campusSnapshotStore = new CampusSnapshotStore(join(app.getPath('userData'), 'campus-snapshots'))
  registerIpcHandlers({
    db: database,
    changeBus: scheduleChangeBus,
    repository,
    effectiveSchedule,
    importCoordinator,
    zhengfangWindow,
    campusSnapshotStore,
    getMainWindow: () => mainWindow,
  })

  unsubscribeBus = scheduleChangeBus.subscribe((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('schedule:changed', event)
      }
    }
  })

  mainWindow = createMainWindow()

  if (isSmokeTest) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        // 等待 React 完成首次 IPC 拉取与渲染
        await new Promise((resolve) => setTimeout(resolve, 600))
        const domSummary = await mainWindow?.webContents.executeJavaScript(`
          (async () => {
            const health = await window.scheduleApi?.checkDatabaseHealth();
            const bootstrap = await window.scheduleApi?.getBootstrap();
            const busEvent = await window.scheduleApi?.pingChangeBus('settings');
            return {
              title: document.title,
              hasRootContent: (document.getElementById('root')?.innerText?.length ?? 0) > 20,
              health,
              bootstrap,
              busEvent,
            };
          })()
        `)
        if (screenshotPath && mainWindow) {
          mkdirSync(dirname(screenshotPath), { recursive: true })
          const image = await mainWindow.webContents.capturePage()
          writeFileSync(screenshotPath, image.toPNG())
        }
        process.stdout.write(`${JSON.stringify({ smokeTest: 'PASS', fallbackReason: database?.fallbackReason, domSummary })}\n`)
        app.exit(0)
      } catch (error) {
        process.stderr.write(`Smoke test failed: ${error instanceof Error ? error.stack : String(error)}\n`)
        app.exit(1)
      }
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow()
    }
  })
}

const hasSingleInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore()
      }
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    void bootstrap()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  void zhengfangWindow.closeAndClear()
  unsubscribeBus?.()
  unsubscribeBus = null
  database?.close()
  database = null
  mainWindow = null
})
