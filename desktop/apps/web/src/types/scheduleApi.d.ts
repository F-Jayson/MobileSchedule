import type {
  ActiveWeekBundle,
  AppBootstrapInfo,
  ArrangementDraft,
  CampusSnapshot,
  CampusTask,
  CampusTaskDraft,
  ClassArchiveLoadInfo,
  ClassArchiveTermsOverview,
  ClassTimetableSummary,
  CourseArrangement,
  CourseNote,
  CourseTask,
  CourseTaskDraft,
  DatabaseHealthReport,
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
  RoomIndexOverview,
  RuntimeCapabilities,
  ScheduleChangeEvent,
  ScheduleChangeTopic,
  ScheduleOverride,
  ScheduleOverrideDraft,
  SchoolClassScheduleDetail,
  Semester,
  SemesterConfigDraft,
  TodaySchedule,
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
}

declare global {
  interface Window {
    scheduleApi?: ScheduleWebApi
  }
}

export {}
