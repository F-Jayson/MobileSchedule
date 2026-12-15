import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, safeStorage, shell } from 'electron'
import { DesktopDatabase } from './db/database.js'
import { scheduleChangeBus } from './bus/scheduleChangeBus.js'
import { registerIpcHandlers } from './ipc/registerIpcHandlers.js'
import { ScheduleRepository } from './repo/scheduleRepository.js'
import { EffectiveScheduleService } from './services/effectiveScheduleService.js'
import { ImportCoordinator } from './repo/importCoordinator.js'
import { ZhengfangImportWindowManager } from './services/zhengfangImportWindow.js'
import { CampusSnapshotStore } from './repo/campusSnapshotStore.js'
import { DesktopSettingsStore } from './repo/desktopSettingsStore.js'
import { WidgetWindowManager } from './services/widgetWindowManager.js'
import { ReminderScheduler } from './services/reminderScheduler.js'
import { WebDavService } from './services/webDavService.js'
import { TrayManager, createAppNativeIcon } from './services/trayManager.js'
import { ClassTimetableArchiveService } from './services/classTimetableArchiveService.js'
import { CloudAccountService } from './services/cloudAccountService.js'
import { CloudCampusProxy } from './services/cloudCampusProxy.js'
import { CloudLoginWindowManager } from './services/cloudLoginWindow.js'
import { isExternalLinkAllowed } from './utils/externalLink.js'

let mainWindow: BrowserWindow | null = null
let database: DesktopDatabase | null = null
let unsubscribeBus: (() => void) | null = null
let reminderScheduler: ReminderScheduler | null = null
let widgetWindow: WidgetWindowManager | null = null
let isQuitting = false

const zhengfangWindow = new ZhengfangImportWindowManager()
const cloudLoginWindow = new CloudLoginWindowManager()
const trayManager = new TrayManager()

const isSmokeTest = process.argv.includes('--smoke-test')
const screenshotArgIndex = process.argv.indexOf('--screenshot')
const screenshotPath =
  screenshotArgIndex >= 0 && process.argv[screenshotArgIndex + 1]
    ? process.argv[screenshotArgIndex + 1]
    : null
const screenshotDirArgIndex = process.argv.indexOf('--screenshot-dir')
const screenshotDir =
  screenshotDirArgIndex >= 0 && process.argv[screenshotDirArgIndex + 1]
    ? process.argv[screenshotDirArgIndex + 1]
    : null

function focusOrCreateMainWindow(settingsStore: DesktopSettingsStore): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  mainWindow = createMainWindow(settingsStore)
}

function createMainWindow(settingsStore: DesktopSettingsStore): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: '福建师范大学课程表',
    icon: createAppNativeIcon(32),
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

  win.on('close', (event) => {
    if (!isQuitting && !isSmokeTest && settingsStore.getPreferences().minimizeToTrayOnClose) {
      event.preventDefault()
      win.hide()
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalLinkAllowed(url)) {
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
  const userDataDir = app.getPath('userData')
  const dbPath = join(userDataDir, 'fjnu-schedule.db')
  database = await DesktopDatabase.open(dbPath)

  const repository = new ScheduleRepository(database, scheduleChangeBus)
  const effectiveSchedule = new EffectiveScheduleService(repository)
  const importCoordinator = new ImportCoordinator(database, repository, scheduleChangeBus)
  const campusSnapshotStore = new CampusSnapshotStore(join(userDataDir, 'campus-snapshots'))
  const settingsStore = new DesktopSettingsStore(database, scheduleChangeBus)
  const webDavService = new WebDavService(join(userDataDir, 'webdav-config.json'))
  const classArchiveService = new ClassTimetableArchiveService(
    join(userDataDir, 'campus-snapshots'),
  )

  // 云账号（统一登录 + 三端课表同步）：令牌经 safeStorage（Windows DPAPI / macOS Keychain）加密落盘。
  const cloudAccountService = new CloudAccountService({
    db: database,
    repository,
    changeBus: scheduleChangeBus,
    campusSnapshotStore,
    configFilePath: join(userDataDir, 'cloud-account-config.json'),
    safeStorage,
    openLoginWindow: (options) =>
      cloudLoginWindow.openAndWait({
        startUrl: options.startUrl,
        parent: mainWindow,
        timeoutMs: options.timeoutMs,
      }),
    openExternal: (url) => shell.openExternal(url),
  })
  const cloudCampusProxy = new CloudCampusProxy({
    cloudAccountService,
    campusSnapshotStore,
    classArchiveService,
    changeBus: scheduleChangeBus,
  })

  widgetWindow = new WidgetWindowManager(settingsStore)
  reminderScheduler = new ReminderScheduler(effectiveSchedule, settingsStore, () =>
    focusOrCreateMainWindow(settingsStore),
  )

  registerIpcHandlers({
    db: database,
    changeBus: scheduleChangeBus,
    repository,
    effectiveSchedule,
    importCoordinator,
    zhengfangWindow,
    campusSnapshotStore,
    settingsStore,
    widgetWindow,
    reminderScheduler,
    webDavService,
    classArchiveService,
    cloudAccountService,
    cloudCampusProxy,
    getMainWindow: () => mainWindow,
  })

  unsubscribeBus = scheduleChangeBus.subscribe((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('schedule:changed', event)
      }
    }
    reminderScheduler?.tick()
  })

  mainWindow = createMainWindow(settingsStore)

  if (!isSmokeTest) {
    trayManager.create({
      onShowMain: () => focusOrCreateMainWindow(settingsStore),
      onToggleWidget: () => {
        widgetWindow?.toggle()
      },
      onTriggerReminderCheck: () => reminderScheduler?.tick(),
      onQuit: () => {
        isQuitting = true
        app.quit()
      },
    })
    widgetWindow.syncWithPreferences(settingsStore.getPreferences())
    reminderScheduler.start()
  }

  if (isSmokeTest) {
    const consoleErrors: string[] = []
    mainWindow.webContents.on('console-message', (event) => {
      if (event.level === 'error') {
        consoleErrors.push(event.message)
      }
    })

    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        if ((screenshotPath || screenshotDir) && mainWindow) {
          mainWindow.showInactive()
        }
        await new Promise((resolve) => setTimeout(resolve, 900))
        const domSummary = await mainWindow?.webContents.executeJavaScript(`
          (async () => {
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            const health = await window.scheduleApi?.checkDatabaseHealth();
            const bootstrap = await window.scheduleApi?.getBootstrap();
            const busEvent = await window.scheduleApi?.pingChangeBus('settings');

            // 1. 点击一键创建福建师大默认学期（若当前为空）
            const quickCreateBtn = Array.from(document.querySelectorAll('button')).find((b) =>
              b.textContent?.includes('一键创建福建师大默认学期')
            );
            if (quickCreateBtn) {
              quickCreateBtn.click();
              await wait(600);
            }

            // 2. 通过真实 IPC 添加两门课程并验证冲突检测
            const activeSem = await window.scheduleApi?.getActiveSemester();
            let conflictCount = 0;
            if (activeSem) {
              const existing = await window.scheduleApi?.listSemesterCourses(activeSem.id);
              if (!existing || existing.length === 0) {
                await window.scheduleApi?.createCourse(activeSem.id, {
                  name: '软件工程导论',
                  teacher: '张教授',
                  location: '旗山笃行1-201',
                  dayOfWeek: 1,
                  startSection: 1,
                  endSection: 2,
                  weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
                });
                await window.scheduleApi?.createCourse(activeSem.id, {
                  name: '操作系统原理',
                  teacher: '林老师',
                  location: '理工3-305',
                  dayOfWeek: 3,
                  startSection: 3,
                  endSection: 4,
                  weeks: [1, 2, 3, 4, 5, 6, 7, 8],
                });
                await window.scheduleApi?.saveCourseNote(activeSem.id, '软件工程导论', '实验课在机房', 1);
                await window.scheduleApi?.createCampusTask({
                  semesterId: activeSem.id,
                  title: '期中课程设计答辩',
                  deadlineEpochMillis: Date.now() + 3 * 86400000,
                  type: 'EXAM',
                });
              }
              const conflicts = await window.scheduleApi?.checkCourseConflicts(activeSem.id, {
                name: '冲突测试课',
                dayOfWeek: 1,
                startSection: 2,
                endSection: 3,
                weeks: [1],
              });
              conflictCount = conflicts?.length ?? 0;
              await wait(500);
            }

            // 3. 逐个点击侧边栏全部 10 个页面确认渲染正常无崩溃
            const navLabels = [
              '周课表',
              '今日课程',
              '教务导入',
              '待办中心',
              '空教室',
              '全校课表',
              '教室课表',
              '前瞻课表',
              '空闲对比',
              '设置中心',
              '周课表',
            ];
            const visitedPages = [];
            for (const label of navLabels) {
              const btn = Array.from(document.querySelectorAll('aside nav button')).find(
                (b) => b.textContent?.trim() === label
              );
              if (btn) {
                btn.click();
                await wait(220);
                const mainTextLen = document.querySelector('main')?.innerText?.trim().length ?? 0;
                visitedPages.push({ label, mainTextLen });
              }
            }

            return {
              title: document.title,
              hasRootContent: (document.getElementById('root')?.innerText?.length ?? 0) > 20,
              health,
              bootstrap,
              busEvent,
              conflictCount,
              visitedPages,
            };
          })()
        `)
        if (screenshotDir && mainWindow) {
          mkdirSync(screenshotDir, { recursive: true })
          const captureTargets: Array<{ label: string; file: string }> = [
            { label: '全校课表', file: 'e2e-school-schedule.png' },
            { label: '教室课表', file: 'e2e-room-schedule.png' },
            { label: '前瞻课表', file: 'e2e-forecast-schedule.png' },
          ]
          for (const target of captureTargets) {
            await mainWindow.webContents.executeJavaScript(`
              (async () => {
                const btn = Array.from(document.querySelectorAll('aside nav button')).find(
                  (b) => b.textContent?.trim() === ${JSON.stringify(target.label)}
                );
                if (btn) btn.click();
                await new Promise((r) => setTimeout(r, 700));
              })()
            `)
            const img = await mainWindow.webContents.capturePage()
            writeFileSync(join(screenshotDir, target.file), img.toPNG())
          }
        }
        if (screenshotPath && mainWindow) {
          mkdirSync(dirname(screenshotPath), { recursive: true })
          const image = await mainWindow.webContents.capturePage()
          writeFileSync(screenshotPath, image.toPNG())
        }
        if (consoleErrors.length > 0) {
          process.stderr.write(`Console errors detected: ${JSON.stringify(consoleErrors)}\n`)
          app.exit(1)
          return
        }
        process.stdout.write(
          `${JSON.stringify({ smokeTest: 'PASS', consoleErrorCount: consoleErrors.length, fallbackReason: database?.fallbackReason, domSummary })}\n`,
        )
        app.exit(0)
      } catch (error) {
        process.stderr.write(
          `Smoke test failed: ${error instanceof Error ? error.stack : String(error)}\n`,
        )
        app.exit(1)
      }
    })
  }

  app.on('activate', () => {
    focusOrCreateMainWindow(settingsStore)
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
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    void bootstrap()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit()
  }
})

app.on('before-quit', () => {
  isQuitting = true
  reminderScheduler?.stop()
  reminderScheduler = null
  widgetWindow?.hide()
  widgetWindow = null
  trayManager.destroy()
  void zhengfangWindow.closeAndClear()
  cloudLoginWindow.closeActive('应用即将退出，已取消统一账号登录')
  void cloudLoginWindow.clearPartition()
  unsubscribeBus?.()
  unsubscribeBus = null
  database?.close()
  database = null
  mainWindow = null
})
