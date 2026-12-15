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

export interface ScheduleWebApi {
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
  batchReplaceCourses(
    semesterId: number,
    drafts: ArrangementDraft[],
  ): Promise<{ courses: CourseArrangement[]; replaced: number }>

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
  toggleDesktopWidget(): Promise<{ visible: boolean }>

  getWebDavConfig(): Promise<WebDavConfig>
  /** 桌面端专有：读取配置时发现的问题；Web 端不提供 */
  getWebDavConfigError?(): Promise<string | null>
  saveWebDavConfig(config: WebDavConfig): Promise<{ persistedPasswordSecurely: boolean }>
  testWebDavConnection(
    config?: Partial<WebDavConfig>,
  ): Promise<{ ok: boolean; message: string }>
  listWebDavBackups(): Promise<WebDavBackupItem[]>
  backupSemesterToWebDav(semesterId: number): Promise<{ fileName: string; sizeBytes: number }>
  restoreWebDavBackup(
    fileName: string,
  ): Promise<{ semester: Semester; importedCount: number }>
  deleteWebDavBackup(fileName: string): Promise<void>

  // ==================== 云账号与三端同步（仅 Electron 桌面端提供） ====================
  // 全部声明为可选 `?`：Web 端 preload 桥接不提供这些方法，
  // 便于 apps/web 与 apps/electron 共用同一份渲染层页面类型。

  /** 读取桌面端云账号配置（服务器地址、备用地址、自动回退校园数据）。 */
  getCloudConfig?: () => Promise<DesktopCloudConfig>
  /** 保存桌面端云账号配置（局部更新）。 */
  saveCloudConfig?: (patch: Partial<DesktopCloudConfig>) => Promise<DesktopCloudConfig>
  /** 读取云账号与云同步综合状态；refreshRemote=true 时强制回源校验会话。 */
  getCloudStatus?: (refreshRemote?: boolean) => Promise<DesktopCloudStatus>
  /** 统一账号中心 OIDC 登录（primary 主线 / cdn 备用线路）。 */
  loginCloudWithOidc?: (authChannel?: 'primary' | 'cdn') => Promise<DesktopCloudStatus>
  /** 开发测试登录（仅服务端 devLoginEnabled=true 时可用）。 */
  loginCloudWithDev?: (input?: {
    subject?: string
    nickname?: string
    email?: string
    role?: 'user' | 'admin'
  }) => Promise<DesktopCloudStatus>
  /** 退出登录；global=true 时执行全局登出（撤销全部设备会话）。 */
  logoutCloud?: (global?: boolean) => Promise<void>

  /** 读取云端课表同步元信息（revision / 课程统计 / 同步方向）。 */
  getCloudSyncMeta?: () => Promise<CloudSyncMeta>
  /** 修改云端同步方向（MOBILE_TO_WEB / WEB_TO_MOBILE / BIDIRECTIONAL）。 */
  updateCloudSyncMode?: (syncMode: CloudSyncMode) => Promise<CloudSyncMeta>
  /** 立即执行一次课表云同步（auto 智能 / pull 拉取覆盖本地 / push 上传覆盖云端）。 */
  syncCloudNow?: (strategy?: 'auto' | 'pull' | 'push') => Promise<DesktopCloudSyncResult>

  /** 列出我创建的隐私空闲比对密钥。 */
  listCloudShareKeys?: () => Promise<ShareKeySummary[]>
  /** 创建限时隐私空闲比对密钥（明文密钥只在创建时返回一次）。 */
  createCloudShareKey?: (input: {
    label?: string
    privacyMode: ShareKeyPrivacyMode
    ttlMinutes: number
    maxUses?: number | null
  }) => Promise<ShareKeyCreated>
  /** 作废指定比对密钥。 */
  revokeCloudShareKey?: (shareKeyId: number) => Promise<void>
  /** 兑换同学发来的比对密钥，取回其课表（或仅忙闲）参与共同空闲计算。 */
  redeemCloudShareKey?: (key: string) => Promise<RedeemedShareSchedule>

  /** 列出我创建的课表分享码（SC-XXXX-XXXX-XXXX）。 */
  listCloudScheduleShares?: () => Promise<ScheduleShareSummary[]>
  /** 生成课表分享码（明文分享码仅创建时返回一次）。 */
  createCloudScheduleShare?: (input: {
    semesterId?: number
    label?: string
    ttlMinutes: number
    maxUses?: number | null
  }) => Promise<ScheduleShareCreated>
  /** 作废指定课表分享码。 */
  revokeCloudScheduleShare?: (shareId: number) => Promise<void>
  /** 兑换分享码并取回完整课表快照（只读预览）。 */
  redeemCloudScheduleShare?: (code: string) => Promise<RedeemedScheduleShare>
  /** 把兑换到的分享课表导入到本地数据库（activate=true 时同时设为当前学期）。 */
  importRedeemedScheduleShare?: (
    share: RedeemedScheduleShare,
    activate?: boolean,
  ) => Promise<{ semester: Semester; importedCount: number }>

  /** 列出云端课表历史快照（时光机）。 */
  listCloudHistorySnapshots?: () => Promise<CloudHistorySnapshotItem[]>
  /** 手动保存一份云端历史快照。 */
  createCloudHistorySnapshot?: (label?: string) => Promise<CloudHistorySnapshotItem>
  /** 回滚到指定云端历史快照，返回回滚后的同步元信息。 */
  restoreCloudHistorySnapshot?: (snapshotId: number) => Promise<CloudSyncMeta>

  /** 读取个人动态日历订阅（Webcal .ics）状态。 */
  getCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  /** 开启个人动态日历订阅。 */
  enableCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  /** 轮换日历订阅令牌（旧订阅链接立即失效）。 */
  rotateCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  /** 关闭并撤销个人动态日历订阅。 */
  disableCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>

  /** 列出当前统一账号在桌面端/网页端/手机端的活跃登录会话。 */
  listCloudSessions?: () => Promise<UserSessionSummary[]>
  /** 撤销指定设备会话。 */
  revokeCloudSession?: (sessionId: string) => Promise<void>
  /** 注销除当前设备外的全部会话，返回被注销数量。 */
  revokeOtherCloudSessions?: () => Promise<number>

  /** 读取云端校园共享数据集发布清单（公开只读）。 */
  getCloudCampusManifest?: () => Promise<CampusManifest>
  /** 从云端同步空教室快照与全校课表档案到本地。 */
  syncCloudCampusSnapshot?: () => Promise<DesktopCampusCloudSyncResult>

  /** 管理端：读取校园共享数据集总览状态（需 admin 角色）。 */
  getCloudAdminCampusStatus?: () => Promise<AdminCampusStatus>
  /** 管理端：上传/覆盖空教室快照 JSON。 */
  uploadCloudAdminCampusSnapshot?: (
    rawJson: string,
    sourceName?: string,
  ) => Promise<AdminCampusStatus>
  /** 管理端：上传/覆盖指定学年学期的全校课表 JSONL。 */
  upsertCloudAdminCampusTerm?: (input: {
    rawText: string
    sourceName?: string
    yearStart?: number
    term?: 1 | 2
    setAsActive?: boolean
  }) => Promise<AdminCampusStatus>
  /** 管理端：将指定学期设为对外活跃学期。 */
  activateCloudAdminCampusTerm?: (termKey: string) => Promise<AdminCampusStatus>
  /** 管理端：删除指定学期的全校课表档案。 */
  deleteCloudAdminCampusTerm?: (termKey: string) => Promise<AdminCampusStatus>
  /** 管理端：读取最近的管理操作审计日志。 */
  listCloudAdminAuditLogs?: (limit?: number) => Promise<CampusAuditLogEntry[]>
}

declare global {
  interface Window {
    scheduleApi?: ScheduleWebApi
  }
}

export {}
