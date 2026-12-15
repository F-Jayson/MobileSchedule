import { z } from 'zod'
import type {
  ClassArchiveTermsOverview,
  ForecastSourceInfo,
  ForecastTermTarget,
} from '../campus/forecastSchedule.js'
import type { RoomIndexOverview } from '../campus/roomSchedule.js'

export type {
  ClassArchiveTermSummary,
  ClassArchiveTermsOverview,
  ForecastTermTarget,
} from '../campus/forecastSchedule.js'

export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期必须为 YYYY-MM-DD 格式')
export const TimeHmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间必须为 HH:mm 格式')

export type FirstDayOfWeek = 'MONDAY' | 'SUNDAY'

export interface SectionTime {
  section: number
  start: string // HH:mm
  end: string // HH:mm
}

export interface SemesterConfig {
  firstWeekMonday: string // YYYY-MM-DD
  totalWeeks: number
  totalSections: number
  sectionTimes: SectionTime[]
  revision: number
}

export interface SemesterConfigDraft {
  displayName: string
  firstWeekMonday: string // YYYY-MM-DD
  totalWeeks: number
  totalSections: number
  sectionTimes: SectionTime[]
}

export interface Semester {
  id: number
  displayName: string
  config: SemesterConfig | null
}

export type CourseOriginType = 'MANUAL' | 'SCHOOL_IMPORT' | 'LEGACY'

export interface SourceScope {
  schoolId: string
  sourceId: string
  sourceTermId: string
}

export interface CourseArrangement {
  id: number
  semesterId: number
  name: string
  teacher: string | null
  location: string | null
  dayOfWeek: number // 1 (Mon) .. 7 (Sun)
  startSection: number
  endSection: number
  weeks: number[]
  originType: CourseOriginType
  importBatchId?: string | null
  sourceEntryId?: string | null
  sourceScope?: SourceScope | null
}

export interface ArrangementDraft {
  name: string
  teacher?: string | null
  location?: string | null
  dayOfWeek: number
  startSection: number
  endSection: number
  weeks: number[]
}

export type RuleField =
  | 'DISPLAY_NAME'
  | 'FIRST_WEEK_MONDAY'
  | 'TOTAL_WEEKS'
  | 'TOTAL_SECTIONS'
  | 'SECTION_TIMES'
  | 'NAME'
  | 'TEACHER'
  | 'LOCATION'
  | 'DAY_OF_WEEK'
  | 'SECTION_RANGE'
  | 'WEEKS'

export type RuleIssueCode =
  | 'DISPLAY_NAME_REQUIRED'
  | 'FIRST_DAY_NOT_MONDAY'
  | 'TOTAL_WEEKS_OUT_OF_RANGE'
  | 'TOTAL_SECTIONS_OUT_OF_RANGE'
  | 'TIMES_INCOMPLETE'
  | 'SECTION_TIMES_REQUIRED'
  | 'SECTION_ORDER_INVALID'
  | 'TIME_FORMAT_INVALID'
  | 'TIME_RANGE_INVALID'
  | 'TIME_OVERLAP'
  | 'ARRANGEMENT_NAME_REQUIRED'
  | 'ARRANGEMENT_NAME_TOO_LONG'
  | 'TEACHER_TOO_LONG'
  | 'LOCATION_TOO_LONG'
  | 'DAY_OUT_OF_RANGE'
  | 'SECTION_RANGE_INVALID'
  | 'WEEKS_REQUIRED'
  | 'WEEKS_DUPLICATED'
  | 'WEEK_OUT_OF_RANGE'

export interface RuleIssue {
  field: RuleField
  code: RuleIssueCode
  section?: number
}

export type CourseSlotState =
  | { kind: 'active'; isActive: true }
  | { kind: 'inactive'; isActive: false; weekDescription: string; weeks: number[]; notice: string }

export interface CourseSlotItem {
  arrangement: CourseArrangement
  state: CourseSlotState
  isActive: boolean
  isNonCurrentWeek: boolean
}

export interface WeekSchedule {
  semesterId: number
  week: number
  monday: string // YYYY-MM-DD
  sunday: string // YYYY-MM-DD
  arrangements: CourseArrangement[]
  allArrangements: CourseArrangement[]
}

export type CourseStatus = 'UPCOMING' | 'CURRENT' | 'PAST'

export interface TodayCourseItem {
  arrangement: CourseArrangement
  startTime: string | null
  endTime: string | null
  status: CourseStatus
  isNext: boolean
}

export type TodaySchedule =
  | { kind: 'no_active_semester' }
  | { kind: 'config_required'; semester: Semester }
  | { kind: 'before_semester'; semester: Semester; date: string; daysUntilStart: number }
  | { kind: 'after_semester'; semester: Semester; date: string }
  | {
      kind: 'ready'
      semester: Semester
      currentWeek: number
      date: string
      dayOfWeek: number
      courses: TodayCourseItem[]
    }

export interface WidgetCourseItem {
  id: number
  title: string
  sectionText: string
  timeText: string
  location: string
  teacher: string | null
  isOngoing: boolean
  isTomorrow: boolean
  isFinished: boolean
}

export type WidgetScheduleData =
  | { kind: 'no_semester'; dateText: string; weekText: string; message: string }
  | {
      kind: 'before_semester'
      dateText: string
      weekText: string
      daysUntilStart: number
      message: string
    }
  | { kind: 'after_semester'; dateText: string; weekText: string; message: string }
  | {
      kind: 'today_courses'
      dateText: string
      weekText: string
      subtitle: string
      courses: WidgetCourseItem[]
      totalRemainingCount: number
    }
  | {
      kind: 'tomorrow_preview'
      dateText: string
      weekText: string
      statusNotice: string
      subtitle: string
      tomorrowCourses: WidgetCourseItem[]
    }
  | { kind: 'all_completed'; dateText: string; weekText: string; message: string; hint: string }

export type ScheduleOverrideType =
  | 'HOLIDAY_OFF'
  | 'MAKEUP_DAY'
  | 'CANCEL_COURSE'
  | 'RESCHEDULE_COURSE'

export interface ScheduleOverride {
  id: number
  semesterId: number
  type: ScheduleOverrideType
  targetCourseId: number | null
  targetWeek: number | null
  sourceDate: string | null
  mappedDate: string | null
  overrideLocation: string | null
  overrideStartSection: number | null
  overrideEndSection: number | null
  reason: string | null
  createdAt: number
}

export interface ScheduleOverrideDraft {
  semesterId: number
  type: ScheduleOverrideType
  targetCourseId?: number | null
  targetWeek?: number | null
  sourceDate?: string | null
  mappedDate?: string | null
  overrideLocation?: string | null
  overrideStartSection?: number | null
  overrideEndSection?: number | null
  reason?: string | null
}

export type CourseTaskType = 'HOMEWORK' | 'EXAM' | 'EXPERIMENT' | 'CUSTOM'

export interface CourseTask {
  id: number
  courseId: number
  title: string
  content: string | null
  deadlineEpochMillis: number
  type: CourseTaskType
  isCompleted: boolean
  createdAt: number
}

export interface CourseTaskDraft {
  courseId: number
  title: string
  content?: string | null
  deadlineEpochMillis: number
  type: CourseTaskType
}

export interface CampusTask {
  id: number
  semesterId: number
  title: string
  content: string | null
  deadlineEpochMillis: number
  type: CourseTaskType
  isCompleted: boolean
  createdAt: number
}

export interface CampusTaskDraft {
  semesterId: number
  title: string
  content?: string | null
  deadlineEpochMillis: number
  type: CourseTaskType
}

export interface CourseNote {
  id: number
  semesterId: number
  courseName: string
  noteText: string
  customColorIndex: number | null
  updatedAt: number
}

export type WeekPosition =
  | { kind: 'before_semester' }
  | { kind: 'in_semester'; week: number }
  | { kind: 'after_semester' }

export interface ActiveWeekBundle {
  semester: Semester
  schedule: WeekSchedule
  currentPosition: WeekPosition
  today: string
  unfinishedTaskCounts: Record<number, number>
  overrides: ScheduleOverride[]
  courseNotes: CourseNote[]
}

export type ScheduleChangeTopic =
  | 'semester'
  | 'course'
  | 'override'
  | 'task'
  | 'note'
  | 'settings'
  | 'import'

export interface ScheduleChangeEvent {
  topic: ScheduleChangeTopic
  semesterId?: number | null
  timestamp: number
}

export interface AppBootstrapInfo {
  appName: string
  appVersion: string
  platform: string
  electronVersion: string
  nodeVersion: string
  chromeVersion: string
  sqliteEngine: 'better-sqlite3' | 'sql.js'
  databasePath: string
  schemaVersion: number
  activeSemesterCount: number
  defaultSectionCount: number
}

export interface DatabaseHealthReport {
  ok: boolean
  engine: 'better-sqlite3' | 'sql.js'
  databasePath: string
  schemaVersion: number
  /** 当前应用支持的 schema 版本，用于判断库是否落后或超前。 */
  latestSchemaVersion?: number
  /** 外键约束是否开启（关闭时级联删除与悬空引用都不再生效）。 */
  foreignKeysEnabled?: boolean
  /** 临时表写探针结果；只读挂载时为 false。 */
  writable?: boolean
  latencyMs: number
  checkedAt: number
  /** 当前 journal 模式（`wal` / `delete` / `unknown`），用于判断回退引擎是否处于安全状态。 */
  journalMode?: string
  /** 回退到 sql.js 的原因；使用原生驱动时为 null。 */
  fallbackReason?: string | null
  error?: string
}

export interface DesktopWidgetBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface DesktopPreferences {
  reminderEnabled: boolean
  reminderAdvanceMinutes: number
  minimizeToTrayOnClose: boolean
  autoLaunch: boolean
  widgetEnabled: boolean
  widgetAlwaysOnTop: boolean
  widgetOpacity: number
  widgetShowAllCourses: boolean
  widgetBounds?: DesktopWidgetBounds
}

export interface WebDavConfig {
  serverUrl: string
  username: string
  password: string
  remoteDir: string
}

export interface WebDavBackupItem {
  fileName: string
  href: string
  contentLength: number
  lastModified: string | null
}

export interface ClassArchiveLoadInfo {
  filePath: string
  totalClasses: number
  classesWithCourses: number
  colleges: string[]
  grades?: string[]
  sourceName?: string
  persisted?: boolean
}

export type UserRole = 'user' | 'admin'

export interface AuthUser {
  id: number
  issuer: string
  subject: string
  nickname: string
  email: string | null
  role: UserRole
  createdAt: number
  lastLoginAt: number
}

export interface AuthSessionStatus {
  authenticated: boolean
  user: AuthUser | null
  oidcConfigured: boolean
  oidcIssuer: string | null
  accountCenterUrl: string | null
  devLoginEnabled: boolean
  primaryOrigin?: string | null
  fallbackOrigin?: string | null
  fallbackOidcIssuer?: string | null
  fallbackAccountCenterUrl?: string | null
}

export interface RuntimeCapabilities {
  runtime: 'electron' | 'web'
  supportsZhengfangWindow: boolean
  supportsDesktopWidget: boolean
  supportsWebDav: boolean
  canManageCampusArchive: boolean
  /** 桌面端是否已接入云账号体系（统一登录 + 课表云同步）；缺省视为 false，保持旧调用方向后兼容。 */
  supportsCloudAccount?: boolean
}

/**
 * 云端同步方向：
 * - MOBILE_TO_WEB（默认，推荐）：手机端为唯一权威来源，网页端仅展示；
 * - WEB_TO_MOBILE：网页端为权威来源，手机端仅拉取；
 * - BIDIRECTIONAL：两端按 revision/contentHash 双向覆盖式同步。
 */
export type CloudSyncMode = 'MOBILE_TO_WEB' | 'WEB_TO_MOBILE' | 'BIDIRECTIONAL'

export const DEFAULT_CLOUD_SYNC_MODE: CloudSyncMode = 'MOBILE_TO_WEB'

export interface CloudSyncMeta {
  revision: number
  updatedAt: number
  updatedBy: string
  contentHash: string
  semesterCount: number
  totalCourses: number
  /** 当前云端同步方向，缺省视为 MOBILE_TO_WEB */
  syncMode?: CloudSyncMode
}

export type ShareKeyPrivacyMode = 'BUSY_ONLY' | 'FULL_SCHEDULE'

export interface ShareKeySummary {
  id: number
  label: string
  keyPreview: string
  privacyMode: ShareKeyPrivacyMode
  maxUses: number | null
  usedCount: number
  expiresAt: number
  revoked: boolean
  createdAt: number
}

export interface ShareKeyCreated extends ShareKeySummary {
  key: string
}

export interface RedeemedShareSchedule {
  ownerLabel: string
  semesterName: string
  privacyMode: ShareKeyPrivacyMode
  totalWeeks: number
  totalSections: number
  arrangements: CourseArrangement[]
  expiresAt: number
}

// ==================== 课表分享码（SC-XXXX-XXXX-XXXX） ====================

/**
 * 课表分享快照中的单条课程安排。
 * 仅承载分享课表所需的最小字段，不含课程待办、备注、来源绑定或任何账号标识。
 */
export interface SharedScheduleCourseItem {
  name: string
  teacher: string | null
  location: string | null
  dayOfWeek: number
  startSection: number
  endSection: number
  weeks: number[]
  colorIndex?: number | null
}

/**
 * 课表分享快照：学期元数据 + 完整课程安排列表。
 * 用于分享码创建（Android 可直接上传）与兑换后恢复课表。
 */
export interface SharedScheduleSnapshot {
  semesterName: string
  firstWeekMonday: string
  totalWeeks: number
  totalSections: number
  sectionTimes: SectionTime[]
  courses: SharedScheduleCourseItem[]
}

/** 分享码概要（列表展示用，不含明文与哈希） */
export interface ScheduleShareSummary {
  id: number
  codePreview: string
  label: string
  semesterName: string
  courseCount: number
  maxUses: number | null
  usedCount: number
  expiresAt: number
  revoked: boolean
  createdAt: number
}

/** 创建响应：明文分享码只在创建时返回一次 */
export interface ScheduleShareCreated extends ScheduleShareSummary {
  code: string
}

/** 兑换结果：访客（可未登录）获取到的完整课表快照 */
export interface RedeemedScheduleShare {
  ownerLabel: string
  ownerNickname: string
  label: string
  semesterName: string
  firstWeekMonday: string
  totalWeeks: number
  totalSections: number
  sectionTimes: SectionTime[]
  courses: SharedScheduleCourseItem[]
  createdAt: number
  expiresAt: number
}

export interface CalendarSubscriptionStatus {
  enabled: boolean
  subscriptionUrl: string | null
  updatedAt: number | null
}

export interface CloudHistorySnapshotItem {
  id: number
  revision: number
  label: string
  updatedBy: string
  semesterCount: number
  totalCourses: number
  createdAt: number
}

export interface UserSessionSummary {
  id: string
  isCurrent: boolean
  userAgent: string | null
  ip: string | null
  createdAt: number
  expiresAt: number
}

// ==================== 管理端校园共享数据集状态 ====================

/** 管理端可管理的三类校园共享数据集 */
export type CampusDatasetType = 'class_archive' | 'campus_snapshot' | 'forecast_reference'

/** 管理端数据集操作类型 */
export type CampusAuditAction = 'upload' | 'clear'

/** 管理端上传/清除共享数据集的审计日志条目 */
export interface CampusAuditLogEntry {
  id: number
  operatorUserId: number
  operatorNickname: string
  action: CampusAuditAction
  datasetType: CampusDatasetType
  sourceName: string | null
  summary: string
  createdAt: number
}

/** 空教室快照（campus snapshot）概要，用于对外发布状态展示 */
export interface CampusSnapshotSummary {
  loaded: boolean
  academicYear: string
  term: number
  roomCount: number
  sourceName: string | null
  generatedAt: string | null
  digest: string | null
}

/** 管理端校园共享数据集总览状态 */
export interface AdminCampusStatus {
  classArchive: ClassArchiveLoadInfo | null
  roomIndex: RoomIndexOverview
  snapshot: CampusSnapshotSummary
  forecastReference: ForecastSourceInfo
  auditLogs: CampusAuditLogEntry[]
  /** 多学期全校课表库总览（活跃学期 + 各学期概要） */
  termsOverview?: ClassArchiveTermsOverview
  /** 可自动复用历史学期推算的前瞻目标学期列表 */
  forecastTargets?: ForecastTermTarget[]
}

/** 对外公开的校园共享数据集发布清单（公开只读，不含服务器本地路径） */
export interface CampusManifest {
  updatedAt: number
  classArchive: {
    loaded: boolean
    sourceName: string | null
    totalClasses: number
    classesWithCourses: number
    collegeCount: number
    totalRooms: number
    totalBuildings: number
  } | null
  snapshot: CampusSnapshotSummary
  forecastReference: {
    loaded: boolean
    sourceName: string | null
    sourceMode: ForecastSourceInfo['sourceMode']
    totalClasses: number
    classesWithCourses: number
    availableGrades: number[]
  }
  /** 多学期全校课表库总览（对外脱敏，不含服务器本地路径） */
  termsOverview?: ClassArchiveTermsOverview
  /** 可自动复用历史学期推算的前瞻目标学期列表 */
  forecastTargets?: ForecastTermTarget[]
}

// ==================== 桌面端云账号与课表云同步 ====================

/** 云端快照里单条课程安排的来源标记（与 server `SyncOriginSchema` 对齐）。 */
export type CloudSyncOriginType = 'MANUAL' | 'LEGACY' | 'SCHOOL_IMPORT'

export interface CloudSyncOriginPayload {
  type: CloudSyncOriginType
  schoolId?: string | null
  sourceId?: string | null
  sourceTermId?: string | null
  sourceEntryId?: string | null
}

export interface CloudSyncSectionTimePayload {
  section: number
  start: string // HH:mm
  end: string // HH:mm
}

export interface CloudSyncArrangementPayload {
  name: string
  teacher?: string | null
  location?: string | null
  dayOfWeek: number
  startSection: number
  endSection: number
  weeks: number[]
  origin?: CloudSyncOriginPayload
}

export interface CloudSyncCourseNotePayload {
  courseName: string
  noteText?: string
  customColorIndex?: number | null
  updatedAt?: number
}

/** 调休规则以课程标识（courseKey）而非课程主键引用课程，跨设备重建后主键必然不同。 */
export interface CloudSyncOverridePayload {
  type: ScheduleOverrideType
  targetCourseKey?: string | null
  targetWeek?: number | null
  sourceDate?: string | null
  mappedDate?: string | null
  overrideLocation?: string | null
  overrideStartSection?: number | null
  overrideEndSection?: number | null
  reason?: string | null
  createdAt?: number
}

export interface CloudSyncCourseTaskPayload {
  courseKey: string
  title: string
  content?: string | null
  deadlineEpochMillis: number
  type?: CourseTaskType
  isCompleted?: boolean
  createdAt?: number
}

export interface CloudSyncCampusTaskPayload {
  title: string
  content?: string | null
  deadlineEpochMillis: number
  type?: CourseTaskType
  isCompleted?: boolean
  createdAt?: number
}

/** 单学期完整云端快照（与 server `SyncSemesterSchema` 的字段一一对应）。 */
export interface CloudSyncSemesterPayload {
  displayName: string
  isActive: boolean
  firstWeekMonday?: string | null
  totalWeeks?: number | null
  totalSections?: number | null
  sectionTimes: CloudSyncSectionTimePayload[]
  arrangements: CloudSyncArrangementPayload[]
  courseNotes: CloudSyncCourseNotePayload[]
  overrides: CloudSyncOverridePayload[]
  courseTasks: CloudSyncCourseTaskPayload[]
  campusTasks: CloudSyncCampusTaskPayload[]
}

/**
 * 推送到 `/sync/snapshot` 的请求体（与 server `CloudSyncPutBodySchema` 对齐）。
 * 云端 GET 响应会额外携带 `revision` / `updatedAt` / `contentHash`，因此一并声明为可选字段，
 * 便于客户端在同一个类型下同时表达「拉取结果」与「推送负载」。
 */
export interface CloudSyncSnapshotPayload {
  formatVersion: 1
  updatedBy: string
  /** 推送所基于的云端版本号；云端已有数据时必须提供，避免旧快照覆盖新数据。 */
  baseRevision?: number
  semesters: CloudSyncSemesterPayload[]
  /** 以下字段仅在服务端返回的快照元信息中出现，推送时可忽略。 */
  revision?: number
  updatedAt?: number
  contentHash?: string
}

/** 桌面端云账号配置（作用于桌面端本地，不随课表快照同步）。 */
export interface DesktopCloudConfig {
  serverOrigin: string
  fallbackOrigin: string
  autoSyncCampus: boolean
}

/** 桌面端云账号与云同步的综合状态快照，供设置页与状态栏展示。 */
export interface DesktopCloudStatus {
  serverOrigin: string
  fallbackOrigin: string
  authenticated: boolean
  /** 刷新令牌是否已写入系统安全存储（keytar / 安全存储不可用时为 false）。 */
  persistedTokenSecurely: boolean
  tokenError: string | null
  authStatus: AuthSessionStatus | null
  lastSyncedRevision: number | null
  lastSyncedHash: string | null
  lastSyncedAt: number | null
}

/** 一次桌面端课表云同步的结论动作。 */
export type DesktopCloudSyncAction = 'pull' | 'push' | 'noop' | 'conflict'

export interface DesktopCloudSyncResult {
  action: DesktopCloudSyncAction
  revision: number
  contentHash: string
  semesterCount: number
  totalCourses: number
  syncMode: CloudSyncMode
  message: string
}

/** 全校课表（校园共享数据集）云同步结果。 */
export interface DesktopCampusCloudSyncResult {
  snapshotUpdated: boolean
  termsCount: number
  activeTermKey: string | null
  message: string
}



