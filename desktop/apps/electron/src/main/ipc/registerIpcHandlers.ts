import { readFileSync, statSync } from 'node:fs'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { z } from 'zod'
import {
  FJNU_DEFAULT_TOTAL_SECTIONS,
  IsoDateSchema,
  TimeHmSchema,
  convertClassEntryToParsedSchedule,
  generateSemesterIcs,
  parseZhengfangKbListResponse,
  type ActiveWeekBundle,
  type AppBootstrapInfo,
  type CampusSnapshot,
  type CampusTask,
  type ClassArchiveTermsOverview,
  type ClassTimetableSummary,
  type CourseArrangement,
  type CourseNote,
  type CourseTask,
  type DatabaseHealthReport,
  type DesktopUpdateCheckResult,
  type ForecastScheduleResult,
  type ForecastSourceInfo,
  type ForecastTargetOption,
  type ForecastTermTarget,
  type ImportCommitReceipt,
  type ImportPreviewSummary,
  type IndexedRoomDetail,
  type IndexedRoomSummary,
  type RoomIndexOverview,
  type ScheduleChangeEvent,
  type ScheduleOverride,
  type SchoolClassScheduleDetail,
  type Semester,
  type TodaySchedule,
  type WidgetScheduleData,
} from '@fjnu-schedule/core'
import type { DesktopDatabase } from '../db/database.js'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'
import type { ScheduleRepository } from '../repo/scheduleRepository.js'
import type { EffectiveScheduleService } from '../services/effectiveScheduleService.js'
import type { ImportCoordinator } from '../repo/importCoordinator.js'
import type { ZhengfangImportWindowManager } from '../services/zhengfangImportWindow.js'
import type { CampusSnapshotStore } from '../repo/campusSnapshotStore.js'
import type {
  DesktopPreferences,
  DesktopSettingsStore,
} from '../repo/desktopSettingsStore.js'
import type { WidgetWindowManager } from '../services/widgetWindowManager.js'
import type { ReminderScheduler } from '../services/reminderScheduler.js'
import type {
  WebDavBackupItem,
  WebDavConfig,
  WebDavService,
} from '../services/webDavService.js'
import type {
  ClassArchiveLoadInfo,
  ClassTimetableArchiveService,
} from '../services/classTimetableArchiveService.js'
import { checkForDesktopUpdate } from '../services/desktopUpdateService.js'
import { isExternalLinkAllowed } from '../utils/externalLink.js'
import type { CloudAccountService } from '../services/cloudAccountService.js'
import type { CloudCampusProxy } from '../services/cloudCampusProxy.js'
import type {
  CalendarSubscriptionStatus,
  CloudHistorySnapshotItem,
  CloudSyncMeta,
  CloudSyncMode,
  DesktopCampusCloudSyncResult,
  DesktopCloudConfig,
  DesktopCloudStatus,
  DesktopCloudSyncResult,
  RedeemedScheduleShare,
  RedeemedShareSchedule,
  ScheduleShareCreated,
  ScheduleShareSummary,
  ShareKeyCreated,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  UserSessionSummary,
} from '@fjnu-schedule/core'

const PositiveIdSchema = z.number().int().positive()

const PingBusSchema = z.object({
  topic: z.enum(['semester', 'course', 'override', 'task', 'note', 'settings', 'import']),
})

const SectionTimeSchema = z.object({
  section: z.number().int().min(1).max(99),
  start: TimeHmSchema,
  end: TimeHmSchema,
})

const SemesterConfigDraftSchema = z.object({
  displayName: z.string().trim().min(1),
  firstWeekMonday: IsoDateSchema,
  totalWeeks: z.number().int().min(1).max(60),
  totalSections: z.number().int().min(1).max(99),
  sectionTimes: z.array(SectionTimeSchema),
})

const ArrangementDraftSchema = z.object({
  name: z.string().trim().min(1),
  teacher: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7),
  startSection: z.number().int().min(1).max(99),
  endSection: z.number().int().min(1).max(99),
  weeks: z.array(z.number().int().min(1).max(60)).min(1),
})

const OverrideDraftSchema = z.object({
  semesterId: PositiveIdSchema,
  type: z.enum(['HOLIDAY_OFF', 'MAKEUP_DAY', 'CANCEL_COURSE', 'RESCHEDULE_COURSE']),
  targetCourseId: PositiveIdSchema.nullable().optional(),
  targetWeek: z.number().int().min(1).max(60).nullable().optional(),
  sourceDate: IsoDateSchema.nullable().optional(),
  mappedDate: IsoDateSchema.nullable().optional(),
  overrideLocation: z.string().nullable().optional(),
  overrideStartSection: z.number().int().min(1).max(99).nullable().optional(),
  overrideEndSection: z.number().int().min(1).max(99).nullable().optional(),
  reason: z.string().nullable().optional(),
})

const TaskTypeSchema = z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM'])

export interface RegisterIpcDeps {
  db: DesktopDatabase
  changeBus: ScheduleChangeBus
  repository: ScheduleRepository
  effectiveSchedule: EffectiveScheduleService
  importCoordinator: ImportCoordinator
  zhengfangWindow: ZhengfangImportWindowManager
  campusSnapshotStore: CampusSnapshotStore
  settingsStore: DesktopSettingsStore
  widgetWindow: WidgetWindowManager
  reminderScheduler: ReminderScheduler
  webDavService: WebDavService
  classArchiveService: ClassTimetableArchiveService
  cloudAccountService: CloudAccountService
  cloudCampusProxy: CloudCampusProxy
  getMainWindow: () => BrowserWindow | null
}

/** 空教室快照单文件上限：超过该大小的 JSON 必然是异常数据，先拦截再读取。 */
const MAX_SNAPSHOT_FILE_BYTES = 32 * 1024 * 1024

export function registerIpcHandlers({
  db,
  changeBus,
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
  getMainWindow,
}: RegisterIpcDeps): void {
  // ---- 系统与健康度 ----
  ipcMain.handle('app:getBootstrap', (): AppBootstrapInfo => ({
    appName: '福建师范大学课程表',
    appVersion: app.getVersion(),
    platform: process.platform,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    chromeVersion: process.versions.chrome,
    sqliteEngine: db.engine,
    databasePath: db.databasePath,
    schemaVersion: db.getSchemaVersion(),
    activeSemesterCount: db.countSemesters(),
    defaultSectionCount: FJNU_DEFAULT_TOTAL_SECTIONS,
  }))

  ipcMain.handle('db:healthCheck', (): DatabaseHealthReport => db.healthCheck())

  ipcMain.handle('app:pingBus', (_event, rawInput: unknown): ScheduleChangeEvent => {
    const parsed = PingBusSchema.parse(rawInput)
    return changeBus.emitChange(parsed.topic)
  })

  ipcMain.handle('app:checkUpdate', async (): Promise<DesktopUpdateCheckResult> => {
    return checkForDesktopUpdate({ currentVersion: app.getVersion() })
  })

  ipcMain.handle('app:openExternalUrl', async (_event, rawInput: unknown): Promise<void> => {
    const { url } = z.object({ url: z.string().min(1) }).parse(rawInput)
    if (!isExternalLinkAllowed(url)) {
      throw new Error('仅允许使用安全 HTTPS 外链在系统浏览器中打开')
    }
    await shell.openExternal(url)
  })

  // ---- 学期管理 ----
  ipcMain.handle('semester:list', (): Semester[] => repository.listSemesters())
  ipcMain.handle('semester:getActive', (): Semester | null => repository.getActiveSemester())

  ipcMain.handle('semester:create', (_event, rawInput: unknown): Semester => {
    const input = z
      .object({ draft: SemesterConfigDraftSchema, activate: z.boolean().optional() })
      .parse(rawInput)
    return repository.createSemester(input.draft, input.activate ?? true)
  })

  ipcMain.handle('semester:saveConfig', (_event, rawInput: unknown): Semester => {
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        expectedRevision: z.number().int().nonnegative(),
        draft: SemesterConfigDraftSchema,
      })
      .parse(rawInput)
    return repository.saveSemesterConfig(input.semesterId, input.expectedRevision, input.draft)
  })

  ipcMain.handle('semester:setActive', (_event, rawInput: unknown): void => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    repository.setActiveSemester(semesterId)
  })

  ipcMain.handle('semester:delete', (_event, rawInput: unknown): void => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    repository.deleteSemester(semesterId)
  })

  ipcMain.handle('semester:clearCourses', (_event, rawInput: unknown): number => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.clearSemesterCourses(semesterId)
  })

  // ---- 统一有效课表查询 ----
  ipcMain.handle('schedule:getActiveWeek', (_event, rawInput: unknown): ActiveWeekBundle | null => {
    const input = z
      .object({
        week: z.number().int().min(1).max(60).nullable().optional(),
        todayIso: IsoDateSchema.optional(),
      })
      .optional()
      .parse(rawInput)
    return effectiveSchedule.getActiveWeek(input?.week, input?.todayIso)
  })

  ipcMain.handle('schedule:getToday', (_event, rawInput: unknown): TodaySchedule => {
    const input = z
      .object({
        todayIso: IsoDateSchema.optional(),
        nowHm: TimeHmSchema.optional(),
      })
      .optional()
      .parse(rawInput)
    return effectiveSchedule.getTodaySchedule(input?.todayIso, input?.nowHm)
  })

  ipcMain.handle('schedule:getWidget', (_event, rawInput: unknown): WidgetScheduleData => {
    const input = z
      .object({
        todayIso: IsoDateSchema.optional(),
        nowHm: TimeHmSchema.optional(),
        showAllCourses: z.boolean().optional(),
      })
      .optional()
      .parse(rawInput)
    return effectiveSchedule.getWidgetSchedule(
      input?.todayIso,
      input?.nowHm,
      input?.showAllCourses ?? false,
    )
  })

  // ---- 课程安排 CRUD 与冲突检测 ----
  ipcMain.handle('course:list', (_event, rawInput: unknown): CourseArrangement[] => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.listSemesterCourses(semesterId)
  })

  ipcMain.handle('course:create', (_event, rawInput: unknown): CourseArrangement => {
    const input = z
      .object({ semesterId: PositiveIdSchema, draft: ArrangementDraftSchema })
      .parse(rawInput)
    return repository.createCourse(input.semesterId, input.draft)
  })

  ipcMain.handle('course:update', (_event, rawInput: unknown): CourseArrangement => {
    const input = z
      .object({ arrangementId: PositiveIdSchema, draft: ArrangementDraftSchema })
      .parse(rawInput)
    return repository.updateCourse(input.arrangementId, input.draft)
  })

  ipcMain.handle('course:delete', (_event, rawInput: unknown): void => {
    const { arrangementId } = z.object({ arrangementId: PositiveIdSchema }).parse(rawInput)
    repository.deleteCourse(arrangementId)
  })

  ipcMain.handle('course:checkConflicts', (_event, rawInput: unknown): CourseArrangement[] => {
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        draft: ArrangementDraftSchema,
        excludingArrangementId: PositiveIdSchema.nullable().optional(),
      })
      .parse(rawInput)
    return repository.checkConflicts(input.semesterId, input.draft, input.excludingArrangementId)
  })

  // ---- 调休覆盖 ----
  ipcMain.handle('override:list', (_event, rawInput: unknown): ScheduleOverride[] => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.listOverrides(semesterId)
  })

  ipcMain.handle('override:create', (_event, rawInput: unknown): ScheduleOverride => {
    const draft = OverrideDraftSchema.parse(rawInput)
    return repository.createOverride(draft)
  })

  ipcMain.handle('override:delete', (_event, rawInput: unknown): void => {
    const { overrideId } = z.object({ overrideId: PositiveIdSchema }).parse(rawInput)
    repository.deleteOverride(overrideId)
  })

  // ---- 课程笔记与自定义配色 ----
  ipcMain.handle('note:list', (_event, rawInput: unknown): CourseNote[] => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.listCourseNotes(semesterId)
  })

  ipcMain.handle('note:save', (_event, rawInput: unknown): CourseNote | null => {
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        courseName: z.string().trim().min(1),
        noteText: z.string(),
        customColorIndex: z.number().int().min(0).max(7).nullable().optional(),
      })
      .parse(rawInput)
    return repository.saveCourseNote(
      input.semesterId,
      input.courseName,
      input.noteText,
      input.customColorIndex,
    )
  })

  // ---- 待办任务 ----
  ipcMain.handle('task:listCourseTasks', (_event, rawInput: unknown): CourseTask[] => {
    const input = z
      .object({ semesterId: PositiveIdSchema, unfinishedOnly: z.boolean().optional() })
      .parse(rawInput)
    return repository.listCourseTasksForSemester(input.semesterId, input.unfinishedOnly ?? false)
  })

  ipcMain.handle('task:createCourseTask', (_event, rawInput: unknown): CourseTask => {
    const input = z
      .object({
        courseId: PositiveIdSchema,
        title: z.string().trim().min(1),
        content: z.string().nullable().optional(),
        deadlineEpochMillis: z.number().int().positive(),
        type: TaskTypeSchema,
      })
      .parse(rawInput)
    return repository.createCourseTask(input)
  })

  ipcMain.handle('task:toggleCourseTask', (_event, rawInput: unknown): void => {
    const input = z
      .object({ taskId: PositiveIdSchema, isCompleted: z.boolean() })
      .parse(rawInput)
    repository.toggleCourseTask(input.taskId, input.isCompleted)
  })

  ipcMain.handle('task:deleteCourseTask', (_event, rawInput: unknown): void => {
    const { taskId } = z.object({ taskId: PositiveIdSchema }).parse(rawInput)
    repository.deleteCourseTask(taskId)
  })

  ipcMain.handle('task:listCampusTasks', (_event, rawInput: unknown): CampusTask[] => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.listCampusTasks(semesterId)
  })

  ipcMain.handle('task:createCampusTask', (_event, rawInput: unknown): CampusTask => {
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        title: z.string().trim().min(1),
        content: z.string().nullable().optional(),
        deadlineEpochMillis: z.number().int().positive(),
        type: TaskTypeSchema,
      })
      .parse(rawInput)
    return repository.createCampusTask(input)
  })

  ipcMain.handle('task:toggleCampusTask', (_event, rawInput: unknown): void => {
    const input = z
      .object({ taskId: PositiveIdSchema, isCompleted: z.boolean() })
      .parse(rawInput)
    repository.toggleCampusTask(input.taskId, input.isCompleted)
  })

  ipcMain.handle('task:deleteCampusTask', (_event, rawInput: unknown): void => {
    const { taskId } = z.object({ taskId: PositiveIdSchema }).parse(rawInput)
    repository.deleteCampusTask(taskId)
  })

  // ---- JSON 备份导入导出 ----
  ipcMain.handle('backup:exportJson', (_event, rawInput: unknown): string => {
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
    return repository.exportSemesterBackupJson(semesterId)
  })

  ipcMain.handle(
    'backup:importJson',
    (_event, rawInput: unknown): { semester: Semester; importedCount: number } => {
      const input = z
        .object({ rawJson: z.string().min(2), activate: z.boolean().optional() })
        .parse(rawInput)
      return repository.importSemesterBackupJson(input.rawJson, input.activate ?? true)
    },
  )

  // ---- 正方教务在线导入与离线解析预览 ----
  const ZhengfangTermSchema = z.object({
    yearStart: z.number().int().min(1900).max(2098),
    term: z.union([z.literal(1), z.literal(2)]),
  })

  ipcMain.handle('import:openZhengfangWindow', () => {
    return zhengfangWindow.openLoginWindow(getMainWindow())
  })

  ipcMain.handle('import:closeZhengfangWindow', async () => {
    await zhengfangWindow.closeAndClear()
  })

  ipcMain.handle(
    'import:readFromWindow',
    async (_event, rawInput: unknown): Promise<ImportPreviewSummary> => {
      const input = z
        .object({
          semesterId: PositiveIdSchema,
          term: ZhengfangTermSchema,
        })
        .parse(rawInput)
      const parsed = await zhengfangWindow.readScheduleFromOpenWindow(input.term)
      return importCoordinator.preparePreview(input.semesterId, parsed)
    },
  )

  ipcMain.handle(
    'import:prepareFromJson',
    (_event, rawInput: unknown): ImportPreviewSummary => {
      const input = z
        .object({
          semesterId: PositiveIdSchema,
          rawJson: z.string().min(2),
          term: ZhengfangTermSchema.optional(),
        })
        .parse(rawInput)
      const parsed = parseZhengfangKbListResponse(input.rawJson, input.term)
      return importCoordinator.preparePreview(input.semesterId, parsed)
    },
  )

  ipcMain.handle('import:commitPreview', (_event, rawInput: unknown): ImportCommitReceipt => {
    const { previewId } = z.object({ previewId: z.string().min(1) }).parse(rawInput)
    return importCoordinator.commitPreview(previewId)
  })

  ipcMain.handle('import:discardPreview', (_event, rawInput: unknown): void => {
    const { previewId } = z.object({ previewId: z.string().min(1) }).parse(rawInput)
    importCoordinator.discardPreview(previewId)
  })

  // ---- 空教室快照与日历导出 ----
  ipcMain.handle('campus:getSnapshot', (): CampusSnapshot | null => campusSnapshotStore.load())

  ipcMain.handle('campus:importSnapshotJson', (_event, rawInput: unknown): CampusSnapshot => {
    const { rawJson } = z.object({ rawJson: z.string().min(2) }).parse(rawInput)
    return campusSnapshotStore.saveRawJson(rawJson)
  })

  ipcMain.handle('campus:pickAndImportSnapshot', async (): Promise<CampusSnapshot | null> => {
    const parent = getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择空教室快照 JSON 文件（如 campus-snapshot-2026-1.json）',
      properties: ['openFile'],
      filters: [{ name: 'JSON 快照', extensions: ['json'] }],
    }
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    const filePath = picked.filePaths[0]
    // 先看文件大小再读：空教室快照上限 20000 间教室，超过 32MB 的文件必然是异常数据，
    // 整份 readFileSync 会直接把主进程内存打满。
    const fileSize = statSync(filePath).size
    if (fileSize > MAX_SNAPSHOT_FILE_BYTES) {
      throw new Error(
        `快照文件过大（约 ${(fileSize / (1024 * 1024)).toFixed(1)} MB），单文件上限 ${MAX_SNAPSHOT_FILE_BYTES / (1024 * 1024)} MB，请确认选择的是空教室快照 JSON`,
      )
    }
    const raw = readFileSync(filePath, 'utf8')
    return campusSnapshotStore.saveRawJson(raw)
  })

  // ---- 全校班级课表 JSONL 导入 ----
  ipcMain.handle('import:pickClassJsonlFile', async (): Promise<ClassArchiveLoadInfo | null> => {
    const parent = getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择全校班级课表 JSONL 文件（如 timetables-2026-1.jsonl）',
      properties: ['openFile'],
      filters: [{ name: 'JSONL 课表档案', extensions: ['jsonl', 'json'] }],
    }
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return classArchiveService.loadFromFile(picked.filePaths[0])
  })

  ipcMain.handle('import:getClassJsonlInfo', async (_event, rawInput: unknown): Promise<ClassArchiveLoadInfo | null> => {
    const input = z.object({ termKey: z.string().optional() }).optional().parse(rawInput)
    return cloudCampusProxy.getClassArchiveInfo(input?.termKey)
  })

  ipcMain.handle('import:searchClassJsonl', async (_event, rawInput: unknown): Promise<ClassTimetableSummary[]> => {
    const input = z
      .object({
        keyword: z.string().optional(),
        college: z.string().optional(),
        grade: z.string().optional(),
        onlyWithCourses: z.boolean().optional(),
        limit: z.number().int().min(1).max(300).optional(),
        termKey: z.string().optional(),
      })
      .optional()
      .parse(rawInput)
    const { termKey, ...searchOptions } = input ?? {}
    return cloudCampusProxy.searchClassArchive(searchOptions, termKey)
  })

  ipcMain.handle(
    'school:getClassSchedule',
    async (_event, rawInput: unknown): Promise<SchoolClassScheduleDetail | null> => {
      const { classKey, termKey } = z
        .object({ classKey: z.string().min(1), termKey: z.string().optional() })
        .parse(rawInput)
      return cloudCampusProxy.getClassSchedule(classKey, termKey)
    },
  )

  // ---- 教室课表（基于全校档案倒排索引） ----
  ipcMain.handle('roomSchedule:getOverview', async (_event, rawInput: unknown): Promise<RoomIndexOverview> => {
    const input = z.object({ termKey: z.string().optional() }).optional().parse(rawInput)
    return cloudCampusProxy.getRoomOverview(input?.termKey)
  })

  ipcMain.handle(
    'roomSchedule:listRooms',
    async (_event, rawInput: unknown): Promise<IndexedRoomSummary[]> => {
      const input = z
        .object({
          campus: z.string().optional(),
          building: z.string().optional(),
          keyword: z.string().optional(),
          limit: z.number().int().min(1).max(300).optional(),
          termKey: z.string().optional(),
        })
        .optional()
        .parse(rawInput)
      const { termKey, ...listOptions } = input ?? {}
      return cloudCampusProxy.listRooms(listOptions, termKey)
    },
  )

  ipcMain.handle(
    'roomSchedule:getRoomDetail',
    async (_event, rawInput: unknown): Promise<IndexedRoomDetail | null> => {
      const { roomName, termKey } = z
        .object({ roomName: z.string().min(1), termKey: z.string().optional() })
        .parse(rawInput)
      return cloudCampusProxy.getRoomDetail(roomName, termKey)
    },
  )

  // ---- 前瞻课表（参考一年前同专业历史课表） ----
  ipcMain.handle('forecast:getSourceInfo', async (_event, rawInput: unknown): Promise<ForecastSourceInfo> => {
    const input = z.object({ termKey: z.string().optional() }).optional().parse(rawInput)
    return cloudCampusProxy.getForecastSourceInfo(input?.termKey)
  })

  ipcMain.handle('forecast:pickReferenceJsonlFile', async (): Promise<ForecastSourceInfo | null> => {
    const parent = getMainWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择用于前瞻推算的历史学期全校课表 JSONL（如去年对应学期 timetables-*.jsonl）',
      properties: ['openFile'],
      filters: [{ name: 'JSONL 课表档案', extensions: ['jsonl', 'json'] }],
    }
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return classArchiveService.loadForecastArchiveFromFile(picked.filePaths[0])
  })

  ipcMain.handle('forecast:clearReferenceArchive', (): ForecastSourceInfo => {
    return classArchiveService.clearForecastArchive()
  })

  ipcMain.handle('forecast:getOptions', async (_event, rawInput: unknown): Promise<ForecastTargetOption[]> => {
    const input = z.object({ termKey: z.string().optional() }).optional().parse(rawInput)
    return cloudCampusProxy.getForecastOptions(input?.termKey)
  })

  ipcMain.handle('forecast:compute', async (_event, rawInput: unknown): Promise<ForecastScheduleResult> => {
    const input = z
      .object({
        collegeName: z.string().optional(),
        majorName: z.string().trim().min(1),
        targetGrade: z.number().int().min(2000).max(2099),
        gradeDelta: z.number().int().min(-4).max(4).optional(),
        selectedReferenceClassKey: z.string().nullable().optional(),
        termKey: z.string().optional(),
        targetTermKey: z.string().optional(),
        referenceTermKey: z.string().optional(),
      })
      .parse(rawInput)
    return cloudCampusProxy.computeForecast(input)
  })

  // ---- 多学期全校课表库（活跃学期 + 前瞻目标学期） ----
  ipcMain.handle('campus:listTerms', async (): Promise<ClassArchiveTermsOverview> => {
    return cloudCampusProxy.listTerms()
  })

  ipcMain.handle(
    'campus:getForecastTermTargets',
    async (_event, rawInput: unknown): Promise<ForecastTermTarget[]> => {
      const input = z
        .object({ horizonSemesters: z.number().int().min(1).max(24).optional() })
        .optional()
        .parse(rawInput)
      return cloudCampusProxy.getForecastTermTargets(input?.horizonSemesters)
    },
  )

  ipcMain.handle(
    'import:prepareFromClassJsonl',
    (_event, rawInput: unknown): ImportPreviewSummary => {
      const input = z
        .object({
          semesterId: PositiveIdSchema,
          classKey: z.string().min(1),
          termKey: z.string().optional(),
        })
        .parse(rawInput)
      const entry = classArchiveService.getEntry(input.classKey)
      if (!entry) {
        throw new Error('未找到对应班级，请重新加载 JSONL 文件后选择')
      }
      const parsed = convertClassEntryToParsedSchedule(entry)
      return importCoordinator.preparePreview(input.semesterId, parsed)
    },
  )

  ipcMain.handle('campus:clearSnapshot', (): void => {
    campusSnapshotStore.clear()
  })

  ipcMain.handle('export:generateIcs', (_event, rawInput: unknown): string => {
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        reminderMinutes: z.number().int().min(0).max(120).optional(),
      })
      .parse(rawInput)
    const semester = repository.getSemester(input.semesterId)
    if (!semester) throw new Error(`学期不存在: ${input.semesterId}`)
    const courses = repository.listSemesterCourses(input.semesterId)
    const overrides = repository.listOverrides(input.semesterId)
    return generateSemesterIcs(semester, courses, overrides, input.reminderMinutes ?? 15)
  })

  // ---- 桌面偏好、托盘、挂件与提醒 ----
  ipcMain.handle('prefs:get', (): DesktopPreferences => settingsStore.getPreferences())

  ipcMain.handle('prefs:update', (_event, rawPatch: unknown): DesktopPreferences => {
    const patch = z
      .object({
        reminderEnabled: z.boolean().optional(),
        reminderAdvanceMinutes: z.number().int().min(5).max(60).optional(),
        minimizeToTrayOnClose: z.boolean().optional(),
        autoLaunch: z.boolean().optional(),
        widgetEnabled: z.boolean().optional(),
        widgetAlwaysOnTop: z.boolean().optional(),
        widgetOpacity: z.number().min(0.4).max(1).optional(),
        widgetShowAllCourses: z.boolean().optional(),
      })
      .parse(rawPatch)
    const updated = settingsStore.updatePreferences(patch)
    if (patch.autoLaunch !== undefined) {
      try {
        app.setLoginItemSettings({ openAtLogin: updated.autoLaunch })
      } catch {
        // 某些受限系统或开发模式不支持登录项写入，忽略即可
      }
    }
    widgetWindow.syncWithPreferences(updated)
    reminderScheduler.tick()
    return updated
  })

  ipcMain.handle('widget:toggle', (): boolean => widgetWindow.toggle())

  // ---- WebDAV 云备份同步 ----
  const WebDavConfigInputSchema = z.object({
    serverUrl: z.string(),
    username: z.string(),
    password: z.string(),
    remoteDir: z.string(),
  })

  ipcMain.handle('webdav:getConfig', (): WebDavConfig => webDavService.getConfig())

  ipcMain.handle('webdav:getConfigError', (): string | null => webDavService.getConfigError())

  ipcMain.handle('webdav:saveConfig', (_event, rawConfig: unknown) => {
    const cfg = WebDavConfigInputSchema.parse(rawConfig)
    return webDavService.saveConfig(cfg)
  })

  ipcMain.handle('webdav:testConnection', async (_event, rawConfig: unknown): Promise<void> => {
    const cfg = WebDavConfigInputSchema.parse(rawConfig)
    await webDavService.testConnection(cfg)
  })

  ipcMain.handle('webdav:listBackups', async (): Promise<WebDavBackupItem[]> => {
    return webDavService.listBackups()
  })

  ipcMain.handle(
    'webdav:backupSemester',
    async (_event, rawInput: unknown): Promise<WebDavBackupItem> => {
      const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(rawInput)
      const semester = repository.getSemester(semesterId)
      if (!semester) throw new Error(`学期不存在: ${semesterId}`)
      const json = repository.exportSemesterBackupJson(semesterId)
      return webDavService.uploadBackup(semester.displayName, json)
    },
  )

  ipcMain.handle(
    'webdav:restoreBackup',
    async (_event, rawInput: unknown): Promise<{ semester: Semester; importedCount: number }> => {
      const { fileName } = z.object({ fileName: z.string().min(1) }).parse(rawInput)
      const json = await webDavService.downloadBackup(fileName)
      return repository.importSemesterBackupJson(json, true)
    },
  )

  ipcMain.handle('webdav:deleteBackup', async (_event, rawInput: unknown): Promise<void> => {
    const { fileName } = z.object({ fileName: z.string().min(1) }).parse(rawInput)
    await webDavService.deleteBackup(fileName)
  })

  // ==================== 云账号与三端课表云同步 ====================

  const CloudOriginInputSchema = z.object({
    serverOrigin: z.string().optional(),
    fallbackOrigin: z.string().optional(),
    autoSyncCampus: z.boolean().optional(),
  })

  ipcMain.handle('cloud:getConfig', (): DesktopCloudConfig => cloudAccountService.getConfig())

  ipcMain.handle(
    'cloud:saveConfig',
    (_event, rawInput: unknown): DesktopCloudConfig => {
      const patch = CloudOriginInputSchema.parse(rawInput ?? {})
      return cloudAccountService.saveConfig(patch)
    },
  )

  ipcMain.handle(
    'cloud:getStatus',
    async (_event, rawInput?: unknown): Promise<DesktopCloudStatus> => {
      const input = z
        .object({ refreshRemote: z.boolean().optional() })
        .optional()
        .parse(rawInput)
      return cloudAccountService.fetchStatus(Boolean(input?.refreshRemote))
    },
  )

  ipcMain.handle(
    'cloud:loginWithOidc',
    async (_event, rawInput: unknown): Promise<DesktopCloudStatus> => {
      const input = z
        .object({ authChannel: z.enum(['primary', 'cdn']).optional() })
        .optional()
        .parse(rawInput)
      return cloudAccountService.loginWithOidc(input?.authChannel ?? 'primary')
    },
  )

  ipcMain.handle(
    'cloud:loginWithDev',
    async (_event, rawInput: unknown): Promise<DesktopCloudStatus> => {
      const input = z
        .object({
          subject: z.string().trim().min(1).max(120).optional(),
          nickname: z.string().trim().min(1).max(60).optional(),
          email: z.string().trim().email().max(190).optional(),
          role: z.enum(['user', 'admin']).optional(),
        })
        .optional()
        .parse(rawInput)
      return cloudAccountService.loginWithDev(input ?? {})
    },
  )

  ipcMain.handle(
    'cloud:logout',
    async (_event, rawInput: unknown): Promise<DesktopCloudStatus> => {
      const input = z.object({ global: z.boolean().optional() }).optional().parse(rawInput)
      return cloudAccountService.logout(input?.global ?? false)
    },
  )

  ipcMain.handle('cloud:getSyncMeta', async (): Promise<CloudSyncMeta> => {
    return cloudAccountService.getSyncMeta()
  })

  ipcMain.handle(
    'cloud:updateSyncMode',
    async (_event, rawInput: unknown): Promise<CloudSyncMeta> => {
      const { syncMode } = z
        .object({ syncMode: z.enum(['MOBILE_TO_WEB', 'WEB_TO_MOBILE', 'BIDIRECTIONAL']) })
        .parse(rawInput)
      return cloudAccountService.updateSyncMode(syncMode as CloudSyncMode)
    },
  )

  ipcMain.handle(
    'cloud:syncNow',
    async (_event, rawInput: unknown): Promise<DesktopCloudSyncResult> => {
      const input = z
        .object({ strategy: z.enum(['auto', 'pull', 'push']).optional() })
        .optional()
        .parse(rawInput)
      return cloudAccountService.syncNow(input?.strategy ?? 'auto')
    },
  )

  // ---- 分享密钥（比对密钥） ----
  ipcMain.handle('cloud:listShareKeys', async (): Promise<ShareKeySummary[]> => {
    return cloudAccountService.listShareKeys()
  })

  ipcMain.handle(
    'cloud:createShareKey',
    async (_event, rawInput: unknown): Promise<ShareKeyCreated> => {
      const input = z
        .object({
          label: z.string().trim().max(40).optional(),
          ttlMinutes: z.number().int().min(5).max(10080).optional(),
          privacyMode: z.enum(['BUSY_ONLY', 'FULL_SCHEDULE']).optional(),
          maxUses: z.number().int().min(1).max(50).nullable().optional(),
        })
        .optional()
        .parse(rawInput)
      return cloudAccountService.createShareKey({
        label: input?.label,
        ttlMinutes: input?.ttlMinutes,
        privacyMode: input?.privacyMode as ShareKeyPrivacyMode | undefined,
        maxUses: input?.maxUses,
      })
    },
  )

  ipcMain.handle(
    'cloud:revokeShareKey',
    async (_event, rawInput: unknown): Promise<void> => {
      const { shareKeyId } = z.object({ shareKeyId: PositiveIdSchema }).parse(rawInput)
      await cloudAccountService.revokeShareKey(shareKeyId)
    },
  )

  ipcMain.handle(
    'cloud:redeemShareKey',
    async (_event, rawInput: unknown): Promise<RedeemedShareSchedule> => {
      const { key } = z.object({ key: z.string().trim().min(8).max(40) }).parse(rawInput)
      return cloudAccountService.redeemShareKey(key)
    },
  )

  // ---- 课表分享码 ----
  ipcMain.handle('cloud:listScheduleShares', async (): Promise<ScheduleShareSummary[]> => {
    return cloudAccountService.listScheduleShares()
  })

  ipcMain.handle(
    'cloud:createScheduleShare',
    async (_event, rawInput: unknown): Promise<ScheduleShareCreated> => {
      const input = z
        .object({
          semesterId: PositiveIdSchema.optional(),
          label: z.string().trim().max(40).optional(),
          ttlMinutes: z.number().int().min(15).max(10080).optional(),
          maxUses: z.number().int().min(1).max(200).nullable().optional(),
        })
        .optional()
        .parse(rawInput)
      return cloudAccountService.createScheduleShare(input ?? {})
    },
  )

  ipcMain.handle(
    'cloud:revokeScheduleShare',
    async (_event, rawInput: unknown): Promise<void> => {
      const { shareId } = z.object({ shareId: PositiveIdSchema }).parse(rawInput)
      await cloudAccountService.revokeScheduleShare(shareId)
    },
  )

  ipcMain.handle(
    'cloud:redeemScheduleShare',
    async (_event, rawInput: unknown): Promise<RedeemedScheduleShare> => {
      const { code } = z.object({ code: z.string().trim().min(6).max(40) }).parse(rawInput)
      return cloudAccountService.redeemScheduleShare(code)
    },
  )

  ipcMain.handle(
    'cloud:importRedeemedScheduleShare',
    async (
      _event,
      rawInput: unknown,
    ): Promise<{ semester: Semester; importedCount: number }> => {
      const input = z
        .object({
          share: z.record(z.string(), z.unknown()),
          activate: z.boolean().optional(),
        })
        .parse(rawInput)
      return cloudAccountService.importRedeemedScheduleShare(
        input.share as unknown as RedeemedScheduleShare,
        input.activate ?? true,
      )
    },
  )

  // ---- 云端历史快照（时光机） ----
  ipcMain.handle('cloud:listHistorySnapshots', async (): Promise<CloudHistorySnapshotItem[]> => {
    return cloudAccountService.listHistorySnapshots()
  })

  ipcMain.handle(
    'cloud:createHistorySnapshot',
    async (_event, rawInput: unknown): Promise<CloudHistorySnapshotItem> => {
      const input = z
        .object({ label: z.string().trim().max(60).optional() })
        .optional()
        .parse(rawInput)
      return cloudAccountService.createHistorySnapshot(input?.label)
    },
  )

  ipcMain.handle(
    'cloud:restoreHistorySnapshot',
    async (_event, rawInput: unknown) => {
      const { snapshotId } = z.object({ snapshotId: PositiveIdSchema }).parse(rawInput)
      return cloudAccountService.restoreHistorySnapshot(snapshotId)
    },
  )

  // ---- 个人日历订阅 ----
  ipcMain.handle(
    'cloud:getCalendarSubscription',
    async (): Promise<CalendarSubscriptionStatus> => {
      return cloudAccountService.getCalendarSubscription()
    },
  )

  ipcMain.handle(
    'cloud:enableCalendarSubscription',
    async (): Promise<CalendarSubscriptionStatus> => {
      return cloudAccountService.enableCalendarSubscription()
    },
  )

  ipcMain.handle(
    'cloud:rotateCalendarSubscription',
    async (): Promise<CalendarSubscriptionStatus> => {
      return cloudAccountService.rotateCalendarSubscription()
    },
  )

  ipcMain.handle(
    'cloud:disableCalendarSubscription',
    async (): Promise<CalendarSubscriptionStatus> => {
      return cloudAccountService.disableCalendarSubscription()
    },
  )

  // ---- 多端活跃会话 ----
  ipcMain.handle('cloud:listSessions', async (): Promise<UserSessionSummary[]> => {
    return cloudAccountService.listSessions()
  })

  ipcMain.handle('cloud:revokeSession', async (_event, rawInput: unknown): Promise<void> => {
    const { sessionId } = z.object({ sessionId: z.string().trim().min(16).max(16) }).parse(rawInput)
    await cloudAccountService.revokeSession(sessionId)
  })

  ipcMain.handle('cloud:revokeOtherSessions', async (): Promise<number> => {
    const res = await cloudAccountService.revokeOtherSessions()
    return res.revoked
  })

  // ---- 校园公共数据集云同步与代理 ----
  ipcMain.handle('cloud:getCampusManifest', async () => {
    return cloudCampusProxy.getCampusManifest()
  })

  ipcMain.handle(
    'cloud:syncCampusSnapshot',
    async (): Promise<DesktopCampusCloudSyncResult> => {
      return cloudCampusProxy.syncCampusSnapshot()
    },
  )

  // ---- 管理端校园数据集 ----
  ipcMain.handle('cloud:getAdminCampusStatus', async () => {
    return cloudAccountService.getAdminCampusStatus()
  })

  ipcMain.handle(
    'cloud:uploadAdminCampusSnapshot',
    async (_event, rawInput: unknown) => {
      const input = z
        .object({
          rawJson: z.string().min(2),
          sourceName: z.string().max(180).optional(),
        })
        .parse(rawInput)
      return cloudAccountService.uploadAdminCampusSnapshot(input)
    },
  )

  ipcMain.handle('cloud:upsertAdminCampusTerm', async (_event, rawInput: unknown) => {
    const input = z
      .object({
        rawText: z.string().min(2),
        sourceName: z.string().max(180).optional(),
        yearStart: z.number().int().min(1900).max(2098).optional(),
        term: z.union([z.literal(1), z.literal(2)]).optional(),
        termKey: z.string().optional(),
        setAsActive: z.boolean().optional(),
      })
      .parse(rawInput)
    return cloudAccountService.upsertAdminCampusTerm(input)
  })

  ipcMain.handle(
    'cloud:activateAdminCampusTerm',
    async (_event, rawInput: unknown) => {
      const { termKey } = z.object({ termKey: z.string().min(1) }).parse(rawInput)
      return cloudAccountService.activateAdminCampusTerm(termKey)
    },
  )

  ipcMain.handle('cloud:deleteAdminCampusTerm', async (_event, rawInput: unknown) => {
    const { termKey } = z.object({ termKey: z.string().min(1) }).parse(rawInput)
    return cloudAccountService.deleteAdminCampusTerm(termKey)
  })

  ipcMain.handle(
    'cloud:listAdminAuditLogs',
    async (_event, rawInput: unknown) => {
      const input = z
        .object({ limit: z.number().int().min(1).max(200).optional() })
        .optional()
        .parse(rawInput)
      return cloudAccountService.listAdminAuditLogs(input?.limit ?? 50)
    },
  )
}
