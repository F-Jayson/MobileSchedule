import { contextBridge, ipcRenderer } from 'electron'
import type {
  ActiveWeekBundle,
  AdminCampusStatus,
  AppBootstrapInfo,
  ArrangementDraft,
  CalendarSubscriptionStatus,
  CampusAuditLogEntry,
  CampusManifest,
  CampusSnapshot,
  CampusTask,
  CampusTaskDraft,
  ClassArchiveLoadInfo,
  ClassArchiveTermsOverview,
  ClassTimetableSummary,
  CloudHistorySnapshotItem,
  CloudSyncMeta,
  CloudSyncMode,
  CourseArrangement,
  CourseNote,
  CourseTask,
  CourseTaskDraft,
  DatabaseHealthReport,
  DesktopCampusCloudSyncResult,
  DesktopCloudConfig,
  DesktopCloudStatus,
  DesktopCloudSyncResult,
  DesktopPreferences,
  DesktopUpdateCheckResult,
  ForecastScheduleResult,
  ForecastSourceInfo,
  ForecastTargetOption,
  ForecastTermTarget,
  ImportCommitReceipt,
  ImportPreviewSummary,
  IndexedRoomDetail,
  IndexedRoomSummary,
  RedeemedScheduleShare,
  RedeemedShareSchedule,
  RoomIndexOverview,
  RuntimeCapabilities,
  ScheduleChangeEvent,
  ScheduleChangeTopic,
  ScheduleOverride,
  ScheduleOverrideDraft,
  ScheduleShareCreated,
  ScheduleShareSummary,
  SchoolClassScheduleDetail,
  Semester,
  SemesterConfigDraft,
  ShareKeyCreated,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  TodaySchedule,
  UserSessionSummary,
  WebDavBackupItem,
  WebDavConfig,
  WidgetScheduleData,
  ZhengfangTerm,
} from '@fjnu-schedule/core'

export interface ScheduleDesktopApi {
  capabilities?: RuntimeCapabilities
  getBootstrap(): Promise<AppBootstrapInfo>
  checkDatabaseHealth(): Promise<DatabaseHealthReport>
  pingChangeBus(topic: ScheduleChangeTopic): Promise<ScheduleChangeEvent>
  onScheduleChanged(listener: (event: ScheduleChangeEvent) => void): () => void
  checkDesktopUpdate?: () => Promise<DesktopUpdateCheckResult>
  openExternalUrl?: (url: string) => Promise<void>

  listSemesters(): Promise<Semester[]>
  getActiveSemester(): Promise<Semester | null>
  createSemester(draft: SemesterConfigDraft, activate?: boolean): Promise<Semester>
  saveSemesterConfig(
    semesterId: number,
    expectedRevision: number,
    draft: SemesterConfigDraft,
  ): Promise<Semester>
  setActiveSemester(semesterId: number): Promise<void>
  deleteSemester(semesterId: number): Promise<void>
  clearSemesterCourses(semesterId: number): Promise<number>

  getActiveWeek(week?: number | null, todayIso?: string): Promise<ActiveWeekBundle | null>
  getTodaySchedule(todayIso?: string, nowHm?: string): Promise<TodaySchedule>
  getWidgetSchedule(
    todayIso?: string,
    nowHm?: string,
    showAllCourses?: boolean,
  ): Promise<WidgetScheduleData>

  listSemesterCourses(semesterId: number): Promise<CourseArrangement[]>
  createCourse(semesterId: number, draft: ArrangementDraft): Promise<CourseArrangement>
  updateCourse(arrangementId: number, draft: ArrangementDraft): Promise<CourseArrangement>
  deleteCourse(arrangementId: number): Promise<void>
  checkCourseConflicts(
    semesterId: number,
    draft: ArrangementDraft,
    excludingArrangementId?: number | null,
  ): Promise<CourseArrangement[]>

  listOverrides(semesterId: number): Promise<ScheduleOverride[]>
  createOverride(draft: ScheduleOverrideDraft): Promise<ScheduleOverride>
  deleteOverride(overrideId: number): Promise<void>

  listCourseNotes(semesterId: number): Promise<CourseNote[]>
  saveCourseNote(
    semesterId: number,
    courseName: string,
    noteText: string,
    customColorIndex?: number | null,
  ): Promise<CourseNote | null>

  listCourseTasks(semesterId: number, unfinishedOnly?: boolean): Promise<CourseTask[]>
  createCourseTask(draft: CourseTaskDraft): Promise<CourseTask>
  toggleCourseTask(taskId: number, isCompleted: boolean): Promise<void>
  deleteCourseTask(taskId: number): Promise<void>

  listCampusTasks(semesterId: number): Promise<CampusTask[]>
  createCampusTask(draft: CampusTaskDraft): Promise<CampusTask>
  toggleCampusTask(taskId: number, isCompleted: boolean): Promise<void>
  deleteCampusTask(taskId: number): Promise<void>

  exportSemesterBackupJson(semesterId: number): Promise<string>
  importSemesterBackupJson(
    rawJson: string,
    activate?: boolean,
  ): Promise<{ semester: Semester; importedCount: number }>

  openZhengfangLoginWindow(): Promise<{ opened: boolean; url: string }>
  closeZhengfangLoginWindow(): Promise<void>
  readZhengfangFromWindow(semesterId: number, term: ZhengfangTerm): Promise<ImportPreviewSummary>
  prepareZhengfangFromJson(
    semesterId: number,
    rawJson: string,
    term?: ZhengfangTerm,
  ): Promise<ImportPreviewSummary>
  commitImportPreview(previewId: string): Promise<ImportCommitReceipt>
  discardImportPreview(previewId: string): Promise<void>

  getCampusSnapshot(): Promise<CampusSnapshot | null>
  importCampusSnapshotJson(rawJson: string): Promise<CampusSnapshot>
  pickAndImportCampusSnapshot(): Promise<CampusSnapshot | null>
  clearCampusSnapshot(): Promise<void>
  generateSemesterIcs(semesterId: number, reminderMinutes?: number): Promise<string>

  pickClassJsonlFile(): Promise<ClassArchiveLoadInfo | null>
  getClassJsonlInfo(termKey?: string): Promise<ClassArchiveLoadInfo | null>
  searchClassJsonl(options?: {
    keyword?: string
    college?: string
    grade?: string
    onlyWithCourses?: boolean
    limit?: number
    termKey?: string
  }): Promise<ClassTimetableSummary[]>
  prepareClassJsonlPreview(
    semesterId: number,
    classKey: string,
    termKey?: string,
  ): Promise<ImportPreviewSummary>
  getSchoolClassSchedule(
    classKey: string,
    termKey?: string,
  ): Promise<SchoolClassScheduleDetail | null>

  getRoomIndexOverview(termKey?: string): Promise<RoomIndexOverview>
  listIndexedRooms(options?: {
    campus?: string
    building?: string
    keyword?: string
    limit?: number
    termKey?: string
  }): Promise<IndexedRoomSummary[]>
  getRoomScheduleDetail(roomName: string, termKey?: string): Promise<IndexedRoomDetail | null>

  getForecastSourceInfo(termKey?: string): Promise<ForecastSourceInfo>
  pickForecastReferenceJsonlFile(): Promise<ForecastSourceInfo | null>
  clearForecastReferenceArchive(): Promise<ForecastSourceInfo>
  getForecastOptions(termKey?: string): Promise<ForecastTargetOption[]>
  computeForecastSchedule(params: {
    collegeName?: string
    majorName: string
    targetGrade: number
    gradeDelta?: number
    selectedReferenceClassKey?: string | null
    termKey?: string
    targetTermKey?: string
    referenceTermKey?: string
  }): Promise<ForecastScheduleResult>

  /** 多学期全校课表库总览（活跃学期 + 全部已上传学期概要） */
  listCampusTerms(): Promise<ClassArchiveTermsOverview>
  /** 可自动复用历史同季节学期推算的前瞻目标学期列表 */
  getForecastTermTargets(horizonSemesters?: number): Promise<ForecastTermTarget[]>

  getDesktopPreferences(): Promise<DesktopPreferences>
  updateDesktopPreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences>
  toggleDesktopWidget(): Promise<boolean>

  getWebDavConfig(): Promise<WebDavConfig>
  /** 读取配置时发现的问题（配置损坏、密码无法解密）；null 表示正常或尚未配置 */
  getWebDavConfigError(): Promise<string | null>
  saveWebDavConfig(config: WebDavConfig): Promise<{ persistedPasswordSecurely: boolean }>
  testWebDavConnection(config: WebDavConfig): Promise<void>
  listWebDavBackups(): Promise<WebDavBackupItem[]>
  backupSemesterToWebDav(semesterId: number): Promise<WebDavBackupItem>
  restoreWebDavBackup(fileName: string): Promise<{ semester: Semester; importedCount: number }>
  deleteWebDavBackup(fileName: string): Promise<void>

  // ---- 云账号与三端课表云同步 ----
  getCloudConfig(): Promise<DesktopCloudConfig>
  saveCloudConfig(patch: Partial<DesktopCloudConfig>): Promise<DesktopCloudConfig>
  getCloudStatus(refreshRemote?: boolean): Promise<DesktopCloudStatus>
  loginCloudWithOidc(authChannel?: 'primary' | 'cdn'): Promise<DesktopCloudStatus>
  loginCloudWithDev(input?: {
    subject?: string
    nickname?: string
    email?: string
    role?: 'user' | 'admin'
  }): Promise<DesktopCloudStatus>
  logoutCloud(global?: boolean): Promise<void>
  getCloudSyncMeta(): Promise<CloudSyncMeta>
  updateCloudSyncMode(syncMode: CloudSyncMode): Promise<CloudSyncMeta>
  syncCloudNow(strategy?: 'auto' | 'pull' | 'push'): Promise<DesktopCloudSyncResult>

  listCloudShareKeys(): Promise<ShareKeySummary[]>
  createCloudShareKey(input?: {
    label?: string
    ttlMinutes?: number
    privacyMode?: ShareKeyPrivacyMode
    maxUses?: number | null
  }): Promise<ShareKeyCreated>
  revokeCloudShareKey(shareKeyId: number): Promise<void>
  redeemCloudShareKey(key: string): Promise<RedeemedShareSchedule>

  listCloudScheduleShares(): Promise<ScheduleShareSummary[]>
  createCloudScheduleShare(input?: {
    semesterId?: number
    label?: string
    ttlMinutes?: number
    maxUses?: number | null
  }): Promise<ScheduleShareCreated>
  revokeCloudScheduleShare(shareId: number): Promise<void>
  redeemCloudScheduleShare(code: string): Promise<RedeemedScheduleShare>
  importRedeemedScheduleShare(
    share: RedeemedScheduleShare,
    activate?: boolean,
  ): Promise<{ semester: Semester; importedCount: number }>

  listCloudHistorySnapshots(): Promise<CloudHistorySnapshotItem[]>
  createCloudHistorySnapshot(label?: string): Promise<CloudHistorySnapshotItem>
  restoreCloudHistorySnapshot(snapshotId: number): Promise<{
    revision: number
    contentHash: string
    semesterCount: number
    totalCourses: number
    syncMode: CloudSyncMode
    message: string
  }>

  getCloudCalendarSubscription(): Promise<CalendarSubscriptionStatus>
  enableCloudCalendarSubscription(): Promise<CalendarSubscriptionStatus>
  rotateCloudCalendarSubscription(): Promise<CalendarSubscriptionStatus>
  disableCloudCalendarSubscription(): Promise<CalendarSubscriptionStatus>

  listCloudSessions(): Promise<UserSessionSummary[]>
  revokeCloudSession(sessionId: string): Promise<void>
  revokeOtherCloudSessions(): Promise<number>

  getCloudCampusManifest(): Promise<CampusManifest | null>
  syncCloudCampusSnapshot(): Promise<DesktopCampusCloudSyncResult>

  getCloudAdminCampusStatus(): Promise<AdminCampusStatus>
  uploadCloudAdminCampusSnapshot(rawJson: string, sourceName?: string): Promise<AdminCampusStatus>
  upsertCloudAdminCampusTerm(input: {
    rawText: string
    sourceName?: string
    yearStart?: number
    term?: 1 | 2
    termKey?: string
    setAsActive?: boolean
  }): Promise<AdminCampusStatus>
  activateCloudAdminCampusTerm(termKey: string): Promise<AdminCampusStatus>
  deleteCloudAdminCampusTerm(termKey: string): Promise<AdminCampusStatus>
  listCloudAdminAuditLogs(limit?: number): Promise<CampusAuditLogEntry[]>
}

const scheduleApi: ScheduleDesktopApi = {
  capabilities: {
    runtime: 'electron',
    supportsZhengfangWindow: true,
    supportsDesktopWidget: true,
    supportsWebDav: true,
    canManageCampusArchive: true,
    supportsCloudAccount: true,
  },
  getBootstrap: () => ipcRenderer.invoke('app:getBootstrap'),
  checkDatabaseHealth: () => ipcRenderer.invoke('db:healthCheck'),
  pingChangeBus: (topic) => ipcRenderer.invoke('app:pingBus', { topic }),
  checkDesktopUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  openExternalUrl: (url) => ipcRenderer.invoke('app:openExternalUrl', { url }),
  onScheduleChanged: (listener) => {
    const wrapped = (_ipcEvent: Electron.IpcRendererEvent, payload: ScheduleChangeEvent) => {
      listener(payload)
    }
    ipcRenderer.on('schedule:changed', wrapped)
    return () => {
      ipcRenderer.removeListener('schedule:changed', wrapped)
    }
  },

  listSemesters: () => ipcRenderer.invoke('semester:list'),
  getActiveSemester: () => ipcRenderer.invoke('semester:getActive'),
  createSemester: (draft, activate = true) =>
    ipcRenderer.invoke('semester:create', { draft, activate }),
  saveSemesterConfig: (semesterId, expectedRevision, draft) =>
    ipcRenderer.invoke('semester:saveConfig', { semesterId, expectedRevision, draft }),
  setActiveSemester: (semesterId) => ipcRenderer.invoke('semester:setActive', { semesterId }),
  deleteSemester: (semesterId) => ipcRenderer.invoke('semester:delete', { semesterId }),
  clearSemesterCourses: (semesterId) => ipcRenderer.invoke('semester:clearCourses', { semesterId }),

  getActiveWeek: (week, todayIso) =>
    ipcRenderer.invoke('schedule:getActiveWeek', { week, todayIso }),
  getTodaySchedule: (todayIso, nowHm) =>
    ipcRenderer.invoke('schedule:getToday', { todayIso, nowHm }),
  getWidgetSchedule: (todayIso, nowHm, showAllCourses = false) =>
    ipcRenderer.invoke('schedule:getWidget', { todayIso, nowHm, showAllCourses }),

  listSemesterCourses: (semesterId) => ipcRenderer.invoke('course:list', { semesterId }),
  createCourse: (semesterId, draft) => ipcRenderer.invoke('course:create', { semesterId, draft }),
  updateCourse: (arrangementId, draft) =>
    ipcRenderer.invoke('course:update', { arrangementId, draft }),
  deleteCourse: (arrangementId) => ipcRenderer.invoke('course:delete', { arrangementId }),
  checkCourseConflicts: (semesterId, draft, excludingArrangementId) =>
    ipcRenderer.invoke('course:checkConflicts', { semesterId, draft, excludingArrangementId }),

  listOverrides: (semesterId) => ipcRenderer.invoke('override:list', { semesterId }),
  createOverride: (draft) => ipcRenderer.invoke('override:create', draft),
  deleteOverride: (overrideId) => ipcRenderer.invoke('override:delete', { overrideId }),

  listCourseNotes: (semesterId) => ipcRenderer.invoke('note:list', { semesterId }),
  saveCourseNote: (semesterId, courseName, noteText, customColorIndex) =>
    ipcRenderer.invoke('note:save', { semesterId, courseName, noteText, customColorIndex }),

  listCourseTasks: (semesterId, unfinishedOnly = false) =>
    ipcRenderer.invoke('task:listCourseTasks', { semesterId, unfinishedOnly }),
  createCourseTask: (draft) => ipcRenderer.invoke('task:createCourseTask', draft),
  toggleCourseTask: (taskId, isCompleted) =>
    ipcRenderer.invoke('task:toggleCourseTask', { taskId, isCompleted }),
  deleteCourseTask: (taskId) => ipcRenderer.invoke('task:deleteCourseTask', { taskId }),

  listCampusTasks: (semesterId) => ipcRenderer.invoke('task:listCampusTasks', { semesterId }),
  createCampusTask: (draft) => ipcRenderer.invoke('task:createCampusTask', draft),
  toggleCampusTask: (taskId, isCompleted) =>
    ipcRenderer.invoke('task:toggleCampusTask', { taskId, isCompleted }),
  deleteCampusTask: (taskId) => ipcRenderer.invoke('task:deleteCampusTask', { taskId }),

  exportSemesterBackupJson: (semesterId) => ipcRenderer.invoke('backup:exportJson', { semesterId }),
  importSemesterBackupJson: (rawJson, activate = true) =>
    ipcRenderer.invoke('backup:importJson', { rawJson, activate }),

  openZhengfangLoginWindow: () => ipcRenderer.invoke('import:openZhengfangWindow'),
  closeZhengfangLoginWindow: () => ipcRenderer.invoke('import:closeZhengfangWindow'),
  readZhengfangFromWindow: (semesterId, term) =>
    ipcRenderer.invoke('import:readFromWindow', { semesterId, term }),
  prepareZhengfangFromJson: (semesterId, rawJson, term) =>
    ipcRenderer.invoke('import:prepareFromJson', { semesterId, rawJson, term }),
  commitImportPreview: (previewId) => ipcRenderer.invoke('import:commitPreview', { previewId }),
  discardImportPreview: (previewId) => ipcRenderer.invoke('import:discardPreview', { previewId }),

  getCampusSnapshot: () => ipcRenderer.invoke('campus:getSnapshot'),
  importCampusSnapshotJson: (rawJson) => ipcRenderer.invoke('campus:importSnapshotJson', { rawJson }),
  pickAndImportCampusSnapshot: () => ipcRenderer.invoke('campus:pickAndImportSnapshot'),
  clearCampusSnapshot: () => ipcRenderer.invoke('campus:clearSnapshot'),
  generateSemesterIcs: (semesterId, reminderMinutes = 15) =>
    ipcRenderer.invoke('export:generateIcs', { semesterId, reminderMinutes }),

  pickClassJsonlFile: () => ipcRenderer.invoke('import:pickClassJsonlFile'),
  getClassJsonlInfo: (termKey) => ipcRenderer.invoke('import:getClassJsonlInfo', { termKey }),
  searchClassJsonl: (options) => ipcRenderer.invoke('import:searchClassJsonl', options),
  prepareClassJsonlPreview: (semesterId, classKey, termKey) =>
    ipcRenderer.invoke('import:prepareFromClassJsonl', { semesterId, classKey, termKey }),
  getSchoolClassSchedule: (classKey, termKey) =>
    ipcRenderer.invoke('school:getClassSchedule', { classKey, termKey }),

  getRoomIndexOverview: (termKey) => ipcRenderer.invoke('roomSchedule:getOverview', { termKey }),
  listIndexedRooms: (options) => ipcRenderer.invoke('roomSchedule:listRooms', options),
  getRoomScheduleDetail: (roomName, termKey) =>
    ipcRenderer.invoke('roomSchedule:getRoomDetail', { roomName, termKey }),

  getForecastSourceInfo: (termKey) => ipcRenderer.invoke('forecast:getSourceInfo', { termKey }),
  pickForecastReferenceJsonlFile: () => ipcRenderer.invoke('forecast:pickReferenceJsonlFile'),
  clearForecastReferenceArchive: () => ipcRenderer.invoke('forecast:clearReferenceArchive'),
  getForecastOptions: (termKey) => ipcRenderer.invoke('forecast:getOptions', { termKey }),
  computeForecastSchedule: (params) => ipcRenderer.invoke('forecast:compute', params),

  listCampusTerms: () => ipcRenderer.invoke('campus:listTerms'),
  getForecastTermTargets: (horizonSemesters) =>
    ipcRenderer.invoke('campus:getForecastTermTargets', { horizonSemesters }),

  getDesktopPreferences: () => ipcRenderer.invoke('prefs:get'),
  updateDesktopPreferences: (patch) => ipcRenderer.invoke('prefs:update', patch),
  toggleDesktopWidget: () => ipcRenderer.invoke('widget:toggle'),

  getWebDavConfig: () => ipcRenderer.invoke('webdav:getConfig'),
  getWebDavConfigError: () => ipcRenderer.invoke('webdav:getConfigError'),
  saveWebDavConfig: (config) => ipcRenderer.invoke('webdav:saveConfig', config),
  testWebDavConnection: (config) => ipcRenderer.invoke('webdav:testConnection', config),
  listWebDavBackups: () => ipcRenderer.invoke('webdav:listBackups'),
  backupSemesterToWebDav: (semesterId) => ipcRenderer.invoke('webdav:backupSemester', { semesterId }),
  restoreWebDavBackup: (fileName) => ipcRenderer.invoke('webdav:restoreBackup', { fileName }),
  deleteWebDavBackup: (fileName) => ipcRenderer.invoke('webdav:deleteBackup', { fileName }),

  getCloudConfig: () => ipcRenderer.invoke('cloud:getConfig'),
  saveCloudConfig: (patch) => ipcRenderer.invoke('cloud:saveConfig', patch),
  getCloudStatus: (refreshRemote = false) =>
    ipcRenderer.invoke('cloud:getStatus', { refreshRemote }),
  loginCloudWithOidc: (authChannel = 'primary') =>
    ipcRenderer.invoke('cloud:loginWithOidc', { authChannel }),
  loginCloudWithDev: (input = {}) => ipcRenderer.invoke('cloud:loginWithDev', input),
  logoutCloud: async (global = false) => {
    await ipcRenderer.invoke('cloud:logout', { global })
  },
  getCloudSyncMeta: () => ipcRenderer.invoke('cloud:getSyncMeta'),
  updateCloudSyncMode: (syncMode) => ipcRenderer.invoke('cloud:updateSyncMode', { syncMode }),
  syncCloudNow: (strategy = 'auto') => ipcRenderer.invoke('cloud:syncNow', { strategy }),

  listCloudShareKeys: () => ipcRenderer.invoke('cloud:listShareKeys'),
  createCloudShareKey: (input = {}) => ipcRenderer.invoke('cloud:createShareKey', input),
  revokeCloudShareKey: (shareKeyId) => ipcRenderer.invoke('cloud:revokeShareKey', { shareKeyId }),
  redeemCloudShareKey: (key) => ipcRenderer.invoke('cloud:redeemShareKey', { key }),

  listCloudScheduleShares: () => ipcRenderer.invoke('cloud:listScheduleShares'),
  createCloudScheduleShare: (input = {}) => ipcRenderer.invoke('cloud:createScheduleShare', input),
  revokeCloudScheduleShare: (shareId) =>
    ipcRenderer.invoke('cloud:revokeScheduleShare', { shareId }),
  redeemCloudScheduleShare: (code) => ipcRenderer.invoke('cloud:redeemScheduleShare', { code }),
  importRedeemedScheduleShare: (share, activate = true) =>
    ipcRenderer.invoke('cloud:importRedeemedScheduleShare', { share, activate }),

  listCloudHistorySnapshots: () => ipcRenderer.invoke('cloud:listHistorySnapshots'),
  createCloudHistorySnapshot: (label) =>
    ipcRenderer.invoke('cloud:createHistorySnapshot', label ? { label } : {}),
  restoreCloudHistorySnapshot: (snapshotId) =>
    ipcRenderer.invoke('cloud:restoreHistorySnapshot', { snapshotId }),

  getCloudCalendarSubscription: () => ipcRenderer.invoke('cloud:getCalendarSubscription'),
  enableCloudCalendarSubscription: () => ipcRenderer.invoke('cloud:enableCalendarSubscription'),
  rotateCloudCalendarSubscription: () => ipcRenderer.invoke('cloud:rotateCalendarSubscription'),
  disableCloudCalendarSubscription: () => ipcRenderer.invoke('cloud:disableCalendarSubscription'),

  listCloudSessions: () => ipcRenderer.invoke('cloud:listSessions'),
  revokeCloudSession: (sessionId) => ipcRenderer.invoke('cloud:revokeSession', { sessionId }),
  revokeOtherCloudSessions: () => ipcRenderer.invoke('cloud:revokeOtherSessions'),

  getCloudCampusManifest: () => ipcRenderer.invoke('cloud:getCampusManifest'),
  syncCloudCampusSnapshot: () => ipcRenderer.invoke('cloud:syncCampusSnapshot'),

  getCloudAdminCampusStatus: () => ipcRenderer.invoke('cloud:getAdminCampusStatus'),
  uploadCloudAdminCampusSnapshot: (rawJson, sourceName) =>
    ipcRenderer.invoke('cloud:uploadAdminCampusSnapshot', { rawJson, sourceName }),
  upsertCloudAdminCampusTerm: (input) => ipcRenderer.invoke('cloud:upsertAdminCampusTerm', input),
  activateCloudAdminCampusTerm: (termKey) =>
    ipcRenderer.invoke('cloud:activateAdminCampusTerm', { termKey }),
  deleteCloudAdminCampusTerm: (termKey) =>
    ipcRenderer.invoke('cloud:deleteAdminCampusTerm', { termKey }),
  listCloudAdminAuditLogs: (limit) =>
    ipcRenderer.invoke('cloud:listAdminAuditLogs', limit !== undefined ? { limit } : {}),
}

contextBridge.exposeInMainWorld('scheduleApi', scheduleApi)
