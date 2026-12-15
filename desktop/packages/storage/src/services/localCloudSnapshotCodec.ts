import { createHash, randomUUID } from 'node:crypto'
import {
  IsoDateSchema,
  TimeHmSchema,
  parseTimeHmToMinutes,
  validateSemesterConfig,
  type CloudSyncArrangementPayload,
  type CloudSyncCampusTaskPayload,
  type CloudSyncCourseNotePayload,
  type CloudSyncCourseTaskPayload,
  type CloudSyncOriginPayload,
  type CloudSyncOverridePayload,
  type CloudSyncSemesterPayload,
  type CourseArrangement,
  type CourseOriginType,
  type Semester,
  type SemesterConfigDraft,
} from '@fjnu-schedule/core'
import { z } from 'zod'
import { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'
import type { DesktopDatabase } from '../db/database.js'
import { ScheduleRepository } from '../repo/scheduleRepository.js'

/**
 * 桌面端本地课表快照与云端快照（`/sync/snapshot`）之间的编解码器。
 *
 * 字段命名、数组排序与 contentHash 算法与 `apps/server/src/services/cloudSyncService.ts` 逐行对齐：
 * 只有两端对同一份数据算出同一个 contentHash，客户端才能在同步前判断「本地与云端是否一致」，
 * 从而决定 pull / push / noop，避免每次同步都被误判为冲突。
 */

/** 单学期各类数组的行数上限（与云端保持一致）。 */
const MAX_ROWS_PER_SEMESTER = 2000
/** 单份快照的总行数上限（课程 + 备注 + 调休 + 待办 + 作息）。 */
const MAX_ROWS_PER_SNAPSHOT = 20_000
/** 单份快照允许的学期数量上限。 */
const MAX_SEMESTERS_PER_SNAPSHOT = 50
/** 单日节次上限（与云端 `SyncSectionTimeSchema.section` 的最大值一致）。 */
const MAX_SECTION_COUNT = 20
/** 单学期周次上限（与云端 `weeks` / `targetWeek` 的最大值一致）。 */
const MAX_WEEK_COUNT = 60

/** 云快照内容不合法（结构缺项、范围越界或规模超限）。 */
export class CloudSnapshotValidationError extends Error {
  readonly code = 'INVALID_CLOUD_SNAPSHOT'

  constructor(message: string) {
    super(message)
    this.name = 'CloudSnapshotValidationError'
  }
}

const CloudSectionTimeInputSchema = z.object({
  section: z.number().int().min(1).max(MAX_SECTION_COUNT),
  start: TimeHmSchema,
  end: TimeHmSchema,
})

const CloudOriginInputSchema = z.object({
  type: z.enum(['MANUAL', 'LEGACY', 'SCHOOL_IMPORT']).default('MANUAL'),
  schoolId: z.string().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  sourceTermId: z.string().nullable().optional(),
  sourceEntryId: z.string().nullable().optional(),
})

const CloudArrangementInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  teacher: z.string().max(120).nullable().optional(),
  location: z.string().max(160).nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7),
  startSection: z.number().int().min(1).max(MAX_SECTION_COUNT),
  endSection: z.number().int().min(1).max(MAX_SECTION_COUNT),
  weeks: z.array(z.number().int().min(1).max(MAX_WEEK_COUNT)).min(1),
  origin: CloudOriginInputSchema.optional(),
})

const CloudNoteInputSchema = z.object({
  courseName: z.string().trim().min(1).max(160),
  noteText: z.string().max(4000).default(''),
  customColorIndex: z.number().int().min(0).max(7).nullable().optional(),
  updatedAt: z.number().int().optional(),
})

const CloudOverrideInputSchema = z.object({
  type: z.enum(['HOLIDAY_OFF', 'MAKEUP_DAY', 'CANCEL_COURSE', 'RESCHEDULE_COURSE']),
  targetCourseKey: z.string().nullable().optional(),
  targetWeek: z.number().int().min(1).max(MAX_WEEK_COUNT).nullable().optional(),
  // 日期格式交由业务层（core 规则）约束：这里与云端一致只校验形状，避免拒绝云端已接受的快照。
  sourceDate: z.string().nullable().optional(),
  mappedDate: z.string().nullable().optional(),
  overrideLocation: z.string().max(160).nullable().optional(),
  overrideStartSection: z.number().int().min(1).max(MAX_SECTION_COUNT).nullable().optional(),
  overrideEndSection: z.number().int().min(1).max(MAX_SECTION_COUNT).nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  createdAt: z.number().int().optional(),
})

const CloudCourseTaskInputSchema = z.object({
  courseKey: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']).default('HOMEWORK'),
  isCompleted: z.boolean().default(false),
  createdAt: z.number().int().optional(),
})

const CloudCampusTaskInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']).default('CUSTOM'),
  isCompleted: z.boolean().default(false),
  createdAt: z.number().int().optional(),
})

const CloudSemesterInputSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  isActive: z.boolean().default(false),
  firstWeekMonday: IsoDateSchema.nullable().optional(),
  totalWeeks: z.number().int().min(1).max(MAX_WEEK_COUNT).nullable().optional(),
  totalSections: z.number().int().min(1).max(MAX_SECTION_COUNT).nullable().optional(),
  sectionTimes: z.array(CloudSectionTimeInputSchema).max(MAX_SECTION_COUNT).default([]),
  arrangements: z.array(CloudArrangementInputSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  courseNotes: z.array(CloudNoteInputSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  overrides: z.array(CloudOverrideInputSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  courseTasks: z.array(CloudCourseTaskInputSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  campusTasks: z.array(CloudCampusTaskInputSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
})

const CloudSnapshotInputSchema = z.object({
  semesters: z.array(CloudSemesterInputSchema).max(MAX_SEMESTERS_PER_SNAPSHOT),
})

type ParsedSemester = z.infer<typeof CloudSemesterInputSchema>

/** 校验通过的学期配置：节次时间已折算为分钟，写入 section_times 时无需再做空值判断。 */
interface ValidatedSemesterConfig {
  firstWeekMonday: string
  totalWeeks: number
  totalSections: number
  slots: { section: number; startMinute: number; endMinute: number }[]
}

/** 校验通过的学期：配置已收敛为「有/无」两种形态，数组字段可直接落库。 */
interface ValidatedSemester {
  displayName: string
  isActive: boolean
  config: ValidatedSemesterConfig | null
  arrangements: CloudSyncArrangementPayload[]
  courseNotes: CloudSyncCourseNotePayload[]
  overrides: CloudSyncOverridePayload[]
  courseTasks: CloudSyncCourseTaskPayload[]
  campusTasks: CloudSyncCampusTaskPayload[]
}

/** 本地导出的完整快照，`contentHash` 与云端快照的 contentHash 可直接比较。 */
export interface LocalCloudSnapshot {
  semesters: CloudSyncSemesterPayload[]
  contentHash: string
  semesterCount: number
  totalCourses: number
}

export interface LocalCloudSnapshotReplaceResult {
  semesterCount: number
  totalCourses: number
}

interface ImportBatchScope {
  schoolId: string
  sourceId: string
  sourceTermId: string
}

// ==================== 导出：本地库 -> 云端快照结构 ====================

/** 与云端 `makeCourseKey` 完全一致：跨设备重建后主键会变，只能用结构化 key 关联调休与待办。 */
function makeCourseKey(course: {
  name: string
  dayOfWeek: number
  startSection: number
  endSection: number
}): string {
  return `${course.name.trim()}|${course.dayOfWeek}|${course.startSection}|${course.endSection}`
}

/**
 * 编解码器只需要读仓储的查询能力，不需要向界面广播变更；
 * 这里用一条私有总线构造仓储，避免要求调用方额外传入总线或触发无关事件。
 */
function createReadRepository(db: DesktopDatabase): ScheduleRepository {
  return new ScheduleRepository(db, new ScheduleChangeBus())
}

function loadBatchScopes(db: DesktopDatabase, semesterId: number): Map<string, ImportBatchScope> {
  const rows = db.all<{
    id: string
    school_id: string
    source_id: string
    source_term_id: string
  }>('SELECT id, school_id, source_id, source_term_id FROM import_batches WHERE semester_id = ?', [
    semesterId,
  ])
  const scopes = new Map<string, ImportBatchScope>()
  for (const row of rows) {
    scopes.set(String(row.id), {
      schoolId: String(row.school_id),
      sourceId: String(row.source_id),
      sourceTermId: String(row.source_term_id),
    })
  }
  return scopes
}

function buildArrangementPayload(
  course: CourseArrangement,
  batchScopes: Map<string, ImportBatchScope>,
): CloudSyncArrangementPayload {
  const scope = course.importBatchId ? batchScopes.get(course.importBatchId) : undefined
  const origin: CloudSyncOriginPayload =
    course.originType === 'SCHOOL_IMPORT' && scope
      ? {
          type: 'SCHOOL_IMPORT',
          schoolId: scope.schoolId,
          sourceId: scope.sourceId,
          sourceTermId: scope.sourceTermId,
          sourceEntryId: course.sourceEntryId,
        }
      : {
          type: course.originType === 'LEGACY' ? 'LEGACY' : 'MANUAL',
          schoolId: null,
          sourceId: null,
          sourceTermId: null,
          sourceEntryId: null,
        }
  return {
    name: course.name,
    teacher: course.teacher,
    location: course.location,
    dayOfWeek: course.dayOfWeek,
    startSection: course.startSection,
    endSection: course.endSection,
    weeks: [...course.weeks].sort((a, b) => a - b),
    origin,
  }
}

function buildSemesterPayload(
  db: DesktopDatabase,
  repository: ScheduleRepository,
  semester: Semester,
  activeSemesterId: number | null,
): CloudSyncSemesterPayload {
  const courses = repository.listSemesterCourses(semester.id)
  const courseKeyById = new Map<number, string>()
  for (const course of courses) {
    courseKeyById.set(course.id, makeCourseKey(course))
  }
  const batchScopes = loadBatchScopes(db, semester.id)

  const overrides = repository.listOverrides(semester.id).map((override) => ({
    type: override.type,
    targetCourseKey:
      override.targetCourseId !== null
        ? (courseKeyById.get(override.targetCourseId) ?? null)
        : null,
    targetWeek: override.targetWeek,
    sourceDate: override.sourceDate,
    mappedDate: override.mappedDate,
    overrideLocation: override.overrideLocation,
    overrideStartSection: override.overrideStartSection,
    overrideEndSection: override.overrideEndSection,
    reason: override.reason,
    createdAt: override.createdAt,
  }))

  const courseTasks = repository
    .listCourseTasksForSemester(semester.id, false)
    .map((task) => ({
      courseKey: courseKeyById.get(task.courseId) ?? '',
      title: task.title,
      content: task.content,
      deadlineEpochMillis: task.deadlineEpochMillis,
      type: task.type,
      isCompleted: task.isCompleted,
      createdAt: task.createdAt,
    }))
    // 找不到宿主课程的待办无法跨设备重建，与云端一样直接跳过，保证两端导出内容一致。
    .filter((task) => task.courseKey.length > 0)

  const campusTasks = repository.listCampusTasks(semester.id).map((task) => ({
    title: task.title,
    content: task.content,
    deadlineEpochMillis: task.deadlineEpochMillis,
    type: task.type,
    isCompleted: task.isCompleted,
    createdAt: task.createdAt,
  }))

  return {
    displayName: semester.displayName,
    isActive: semester.id === activeSemesterId,
    firstWeekMonday: semester.config?.firstWeekMonday ?? null,
    totalWeeks: semester.config?.totalWeeks ?? null,
    totalSections: semester.config?.totalSections ?? null,
    sectionTimes:
      semester.config?.sectionTimes.map((slot) => ({
        section: slot.section,
        start: slot.start,
        end: slot.end,
      })) ?? [],
    arrangements: courses.map((course) => buildArrangementPayload(course, batchScopes)),
    courseNotes: repository.listCourseNotes(semester.id).map((note) => ({
      courseName: note.courseName,
      noteText: note.noteText,
      customColorIndex: note.customColorIndex,
      updatedAt: note.updatedAt,
    })),
    overrides,
    courseTasks,
    campusTasks,
  }
}

/**
 * 计算快照内容哈希：与云端 `computeCanonicalHash` 使用同一套规范化规则（字段顺序、默认值与数组排序），
 * 任何字段顺序差异都会导致哈希不同，因此这里的对象字面量键序不可随意调整。
 */
export function computeCloudSnapshotContentHash(
  semesters: readonly CloudSyncSemesterPayload[],
): string {
  const normalized = semesters.map((sem) => ({
    displayName: sem.displayName,
    isActive: sem.isActive,
    firstWeekMonday: sem.firstWeekMonday ?? null,
    totalWeeks: sem.totalWeeks ?? null,
    totalSections: sem.totalSections ?? null,
    sectionTimes: sem.sectionTimes
      .map((slot) => ({ section: slot.section, start: slot.start, end: slot.end }))
      .sort((a, b) => a.section - b.section),
    arrangements: sem.arrangements
      .map((item) => ({
        name: item.name,
        teacher: item.teacher ?? null,
        location: item.location ?? null,
        dayOfWeek: item.dayOfWeek,
        startSection: item.startSection,
        endSection: item.endSection,
        weeks: Array.from(new Set(item.weeks)).sort((x, y) => x - y),
        origin: item.origin?.type ?? 'MANUAL',
      }))
      .sort((a, b) =>
        `${a.dayOfWeek}:${a.startSection}:${a.endSection}:${a.name}`.localeCompare(
          `${b.dayOfWeek}:${b.startSection}:${b.endSection}:${b.name}`,
        ),
      ),
    courseNotes: sem.courseNotes
      .map((note) => ({
        courseName: note.courseName,
        noteText: note.noteText ?? '',
        customColorIndex: note.customColorIndex ?? null,
      }))
      .sort((a, b) => a.courseName.localeCompare(b.courseName)),
    overrides: sem.overrides
      .map((override) => ({
        type: override.type,
        targetCourseKey: override.targetCourseKey ?? null,
        targetWeek: override.targetWeek ?? null,
        sourceDate: override.sourceDate ?? null,
        mappedDate: override.mappedDate ?? null,
        overrideLocation: override.overrideLocation ?? null,
        overrideStartSection: override.overrideStartSection ?? null,
        overrideEndSection: override.overrideEndSection ?? null,
        reason: override.reason ?? null,
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    courseTasks: sem.courseTasks
      .map((task) => ({
        courseKey: task.courseKey,
        title: task.title,
        content: task.content ?? null,
        deadlineEpochMillis: task.deadlineEpochMillis,
        type: task.type ?? 'HOMEWORK',
        isCompleted: task.isCompleted ?? false,
      }))
      .sort(
        (a, b) => a.deadlineEpochMillis - b.deadlineEpochMillis || a.title.localeCompare(b.title),
      ),
    campusTasks: sem.campusTasks
      .map((task) => ({
        title: task.title,
        content: task.content ?? null,
        deadlineEpochMillis: task.deadlineEpochMillis,
        type: task.type ?? 'CUSTOM',
        isCompleted: task.isCompleted ?? false,
      }))
      .sort(
        (a, b) => a.deadlineEpochMillis - b.deadlineEpochMillis || a.title.localeCompare(b.title),
      ),
  }))
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

/** 导出本地课表快照（结构与云端快照完全一致，可直接 PUT 到 `/sync/snapshot` 或与拉取结果比对）。 */
export function exportLocalCloudSnapshot(db: DesktopDatabase): LocalCloudSnapshot {
  const repository = createReadRepository(db)
  const activeSemesterId = repository.getActiveSemesterId()
  const semesters = repository
    .listSemesters()
    .map((semester) => buildSemesterPayload(db, repository, semester, activeSemesterId))

  const totalCourses = semesters.reduce((acc, sem) => acc + sem.arrangements.length, 0)
  return {
    semesters,
    contentHash: computeCloudSnapshotContentHash(semesters),
    semesterCount: semesters.length,
    totalCourses,
  }
}

// ==================== 导入：云端快照结构 -> 本地库 ====================

function requireMinutes(timeHm: string, label: string): number {
  const minutes = parseTimeHmToMinutes(timeHm)
  if (minutes === null) {
    throw new CloudSnapshotValidationError(`${label}格式不正确：${timeHm}`)
  }
  return minutes
}

function validateConfiguredSemester(
  sem: ParsedSemester,
  config: { firstWeekMonday: string; totalWeeks: number; totalSections: number },
): ValidatedSemesterConfig {
  const label = `学期「${sem.displayName}」`
  if (sem.sectionTimes.length !== config.totalSections) {
    throw new CloudSnapshotValidationError(
      `${label}的作息时间数量（${sem.sectionTimes.length}）与总节数（${config.totalSections}）不一致`,
    )
  }
  const draft: SemesterConfigDraft = {
    displayName: sem.displayName,
    firstWeekMonday: config.firstWeekMonday,
    totalWeeks: config.totalWeeks,
    totalSections: config.totalSections,
    sectionTimes: sem.sectionTimes.map((slot) => ({
      section: slot.section,
      start: slot.start,
      end: slot.end,
    })),
  }
  // 复用核心规则校验学期配置：节次必须 1..N 连续、时间格式合法、起止不倒挂、相邻节次不重叠。
  const issues = validateSemesterConfig(draft)
  if (issues.length > 0) {
    const detail = issues
      .map((issue) => (issue.section ? `${issue.code}(第 ${issue.section} 节)` : issue.code))
      .join('、')
    throw new CloudSnapshotValidationError(`${label}的学期配置校验未通过：${detail}`)
  }
  return {
    ...config,
    slots: sem.sectionTimes.map((slot) => ({
      section: slot.section,
      startMinute: requireMinutes(slot.start, `${label}第 ${slot.section} 节开始时间`),
      endMinute: requireMinutes(slot.end, `${label}第 ${slot.section} 节结束时间`),
    })),
  }
}

/** 学期配置必须「要么齐全、要么全缺」：只有作息没有总节数会让作息被静默丢弃，必须直接拒绝。 */
function buildValidatedConfig(sem: ParsedSemester): ValidatedSemesterConfig | null {
  const { firstWeekMonday, totalWeeks, totalSections } = sem
  if (firstWeekMonday && totalWeeks && totalSections) {
    return validateConfiguredSemester(sem, { firstWeekMonday, totalWeeks, totalSections })
  }
  const missing: string[] = []
  if (!firstWeekMonday) missing.push('firstWeekMonday')
  if (!totalWeeks) missing.push('totalWeeks')
  if (!totalSections) missing.push('totalSections')
  if (missing.length < 3) {
    throw new CloudSnapshotValidationError(
      `学期「${sem.displayName}」的学期基础配置不完整，缺少：${missing.join('、')}`,
    )
  }
  if (sem.sectionTimes.length > 0) {
    throw new CloudSnapshotValidationError(
      `学期「${sem.displayName}」提供了作息时间但缺少学期基础配置（${missing.join('、')}），请先补齐后再同步`,
    )
  }
  return null
}

/**
 * 节次与周次范围校验：库级触发器会拒绝越界课程，这里提前给出可定位的中文错误，
 * 同时避免「整份快照因为单条脏数据被 SQLITE_CONSTRAINT 打断」。
 */
function assertArrangementRanges(sem: ParsedSemester, config: ValidatedSemesterConfig | null): void {
  const maxSection = config?.totalSections ?? MAX_SECTION_COUNT
  const maxWeek = config?.totalWeeks ?? MAX_WEEK_COUNT
  sem.arrangements.forEach((item, index) => {
    const label = `学期「${sem.displayName}」第 ${index + 1} 条课程「${item.name}」`
    if (item.endSection < item.startSection) {
      throw new CloudSnapshotValidationError(`${label}的结束节次小于开始节次`)
    }
    if (item.endSection > maxSection) {
      throw new CloudSnapshotValidationError(
        `${label}的节次范围（${item.startSection}-${item.endSection}）超过学期总节数（${maxSection}）`,
      )
    }
    if (item.weeks.some((week) => week > maxWeek)) {
      throw new CloudSnapshotValidationError(`${label}的周次超出学期总周数（${maxWeek}）`)
    }
  })
}

/** 笔记以 (semester_id, course_name) 唯一，重复条目会让导入后的条目数与快照对不上，直接拒绝。 */
function assertUniqueNoteNames(sem: ParsedSemester): void {
  const seen = new Set<string>()
  for (const note of sem.courseNotes) {
    if (seen.has(note.courseName)) {
      throw new CloudSnapshotValidationError(
        `学期「${sem.displayName}」存在重复的课程笔记：「${note.courseName}」`,
      )
    }
    seen.add(note.courseName)
  }
}

/**
 * 教务来源绑定以 (school_id, source_id, source_term_id) 为主键全局唯一，
 * 同一 scope 出现在多个学期时 source_bindings/import_batches 的复合外键无法同时成立。
 */
function assertUniqueImportScopes(semesters: readonly ParsedSemester[]): void {
  const semesterByScope = new Map<string, string>()
  for (const sem of semesters) {
    for (const item of sem.arrangements) {
      const origin = item.origin
      if (origin?.type !== 'SCHOOL_IMPORT') continue
      if (!origin.schoolId || !origin.sourceId || !origin.sourceTermId) continue
      const key = `${origin.schoolId}|${origin.sourceId}|${origin.sourceTermId}`
      const owner = semesterByScope.get(key)
      if (owner !== undefined && owner !== sem.displayName) {
        throw new CloudSnapshotValidationError(
          `教务来源「${key}」同时出现在学期「${owner}」与「${sem.displayName}」中，同一来源只能归属一个学期`,
        )
      }
      semesterByScope.set(key, sem.displayName)
    }
  }
}

function countSnapshotRows(sem: ParsedSemester): number {
  return (
    sem.arrangements.length +
    sem.courseNotes.length +
    sem.overrides.length +
    sem.courseTasks.length +
    sem.campusTasks.length +
    sem.sectionTimes.length
  )
}

function validateSemester(sem: ParsedSemester): ValidatedSemester {
  const config = buildValidatedConfig(sem)
  assertArrangementRanges(sem, config)
  assertUniqueNoteNames(sem)
  return {
    displayName: sem.displayName,
    isActive: sem.isActive,
    config,
    arrangements: sem.arrangements,
    courseNotes: sem.courseNotes,
    overrides: sem.overrides,
    courseTasks: sem.courseTasks,
    campusTasks: sem.campusTasks,
  }
}

/**
 * 解析并校验整份快照。校验全部发生在写库之前，保证畸形快照不会破坏原有本地数据。
 */
function parseSnapshot(payload: unknown): ValidatedSemester[] {
  const parsed = CloudSnapshotInputSchema.safeParse(payload)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.join('.') || 'semesters'
    throw new CloudSnapshotValidationError(
      `云快照格式校验失败：${path} - ${issue?.message ?? '未知错误'}`,
    )
  }
  const semesters = parsed.data.semesters

  const activeCount = semesters.filter((sem) => sem.isActive).length
  if (activeCount > 1) {
    throw new CloudSnapshotValidationError(
      `快照中只能有一个激活学期，实际标记了 ${activeCount} 个`,
    )
  }

  const totalRows = semesters.reduce((acc, sem) => acc + countSnapshotRows(sem), 0)
  if (totalRows > MAX_ROWS_PER_SNAPSHOT) {
    throw new CloudSnapshotValidationError(
      `快照包含 ${totalRows} 条记录，超过单次同步上限 ${MAX_ROWS_PER_SNAPSHOT} 条，请分批同步`,
    )
  }

  assertUniqueImportScopes(semesters)
  return semesters.map(validateSemester)
}

function clearScheduleTables(db: DesktopDatabase): void {
  db.run('UPDATE app_settings SET active_semester_id = NULL WHERE id = 0')
  // 按外键依赖逆序清空：courses 依赖 import_batches（RESTRICT），
  // import_batches 依赖 source_bindings（RESTRICT），其余子表依赖 semesters / courses 的 CASCADE。
  const tables = [
    'course_tasks',
    'campus_tasks',
    'schedule_overrides',
    'course_notes',
    'course_weeks',
    'courses',
    'import_batches',
    'source_bindings',
    'section_times',
    'semester_configs',
    'semesters',
  ]
  for (const table of tables) {
    db.run(`DELETE FROM ${table}`)
  }
}

function ensureImportBatch(
  db: DesktopDatabase,
  semesterId: number,
  displayName: string,
  batchIdByScope: Map<string, string>,
  scope: ImportBatchScope,
  now: number,
): string {
  const key = `${scope.schoolId}|${scope.sourceId}|${scope.sourceTermId}`
  const existing = batchIdByScope.get(key)
  if (existing) return existing

  db.run(
    `INSERT OR IGNORE INTO source_bindings
       (school_id, source_id, source_term_id, semester_id, source_term_label)
     VALUES (?, ?, ?, ?, ?)`,
    [scope.schoolId, scope.sourceId, scope.sourceTermId, semesterId, displayName],
  )
  const batchId = randomUUID()
  db.run(
    `INSERT INTO import_batches
       (id, semester_id, school_id, source_id, source_term_id, committed_at, saved_count, removed_count)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0)`,
    [batchId, semesterId, scope.schoolId, scope.sourceId, scope.sourceTermId, now],
  )
  batchIdByScope.set(key, batchId)
  return batchId
}

interface ResolvedOrigin {
  originType: CourseOriginType
  batchId: string | null
  sourceEntryId: string | null
}

function resolveOrigin(
  db: DesktopDatabase,
  semesterId: number,
  displayName: string,
  origin: CloudSyncOriginPayload | undefined,
  batchIdByScope: Map<string, string>,
  now: number,
): ResolvedOrigin {
  if (
    origin?.type === 'SCHOOL_IMPORT' &&
    origin.schoolId &&
    origin.sourceId &&
    origin.sourceTermId
  ) {
    const batchId = ensureImportBatch(
      db,
      semesterId,
      displayName,
      batchIdByScope,
      { schoolId: origin.schoolId, sourceId: origin.sourceId, sourceTermId: origin.sourceTermId },
      now,
    )
    return { originType: 'SCHOOL_IMPORT', batchId, sourceEntryId: origin.sourceEntryId ?? null }
  }
  if (origin?.type === 'LEGACY') {
    return { originType: 'LEGACY', batchId: null, sourceEntryId: null }
  }
  // 缺少 scope 的 SCHOOL_IMPORT 无法建立批次外键，按 MANUAL 处理（与云端一致）。
  return { originType: 'MANUAL', batchId: null, sourceEntryId: null }
}

function insertArrangements(
  db: DesktopDatabase,
  semesterId: number,
  sem: ValidatedSemester,
  now: number,
): Map<string, number> {
  const batchIdByScope = new Map<string, string>()
  const courseIdByKey = new Map<string, number>()

  for (const item of sem.arrangements) {
    const resolved = resolveOrigin(
      db,
      semesterId,
      sem.displayName,
      item.origin,
      batchIdByScope,
      now,
    )
    const courseId = db.run(
      `INSERT INTO courses
         (name, teacher, location, day_of_week, start_section, end_section, semester_id, origin_type, import_batch_id, source_entry_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.name.trim(),
        item.teacher ?? null,
        item.location ?? null,
        item.dayOfWeek,
        item.startSection,
        item.endSection,
        semesterId,
        resolved.originType,
        resolved.batchId,
        resolved.sourceEntryId,
      ],
    ).lastInsertRowid

    const courseKey = makeCourseKey(item)
    if (!courseIdByKey.has(courseKey)) {
      courseIdByKey.set(courseKey, courseId)
    }
    for (const week of Array.from(new Set(item.weeks)).sort((a, b) => a - b)) {
      db.run('INSERT OR IGNORE INTO course_weeks (course_id, week) VALUES (?, ?)', [
        courseId,
        week,
      ])
    }
  }
  return courseIdByKey
}

function insertCourseNotes(
  db: DesktopDatabase,
  semesterId: number,
  notes: readonly CloudSyncCourseNotePayload[],
  now: number,
): void {
  // 顺序写入：course_notes 按 `updated_at DESC, id ASC` 读出，与插入顺序同向，
  // 才能让「替换后再次导出」的笔记顺序与本次快照一致（同一毫秒内写入的笔记靠主键决定先后）。
  for (const note of notes) {
    db.run(
      `INSERT OR REPLACE INTO course_notes
         (semester_id, course_name, note_text, custom_color_index, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        semesterId,
        note.courseName,
        note.noteText ?? '',
        note.customColorIndex ?? null,
        note.updatedAt ?? now,
      ],
    )
  }
}

function insertOverrides(
  db: DesktopDatabase,
  semesterId: number,
  overrides: readonly CloudSyncOverridePayload[],
  courseIdByKey: Map<string, number>,
  now: number,
): void {
  // 逆序写入，理由同 insertCourseNotes：schedule_overrides 按 `created_at DESC, id DESC` 读出。
  for (let index = overrides.length - 1; index >= 0; index -= 1) {
    const override = overrides[index]
    const targetCourseId = override.targetCourseKey
      ? (courseIdByKey.get(override.targetCourseKey) ?? null)
      : null
    db.run(
      `INSERT INTO schedule_overrides
         (semester_id, override_type, target_course_id, target_week, source_date, mapped_date, override_location, override_start_section, override_end_section, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        semesterId,
        override.type,
        targetCourseId,
        override.targetWeek ?? null,
        override.sourceDate ?? null,
        override.mappedDate ?? null,
        override.overrideLocation ?? null,
        override.overrideStartSection ?? null,
        override.overrideEndSection ?? null,
        override.reason ?? null,
        override.createdAt ?? now,
      ],
    )
  }
}

function insertCourseTasks(
  db: DesktopDatabase,
  courseTasks: readonly CloudSyncCourseTaskPayload[],
  courseIdByKey: Map<string, number>,
  now: number,
): void {  for (const task of courseTasks) {
    const courseId = courseIdByKey.get(task.courseKey)
    // 宿主课程已不在快照内的待办无法建立 course_tasks 外键，与云端一致地跳过。
    if (!courseId) continue
    db.run(
      `INSERT INTO course_tasks
         (course_id, title, content, deadline_epoch_millis, type, is_completed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        courseId,
        task.title,
        task.content ?? null,
        task.deadlineEpochMillis,
        task.type ?? 'HOMEWORK',
        task.isCompleted ? 1 : 0,
        task.createdAt ?? now,
      ],
    )
  }
}

function insertCampusTasks(
  db: DesktopDatabase,
  semesterId: number,
  tasks: readonly CloudSyncCampusTaskPayload[],
  now: number,
): void {
  for (const task of tasks) {
    db.run(
      `INSERT INTO campus_tasks
         (semester_id, title, content, deadline_epoch_millis, type, is_completed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        semesterId,
        task.title,
        task.content ?? null,
        task.deadlineEpochMillis,
        task.type ?? 'CUSTOM',
        task.isCompleted ? 1 : 0,
        task.createdAt ?? now,
      ],
    )
  }
}

function insertSemester(db: DesktopDatabase, sem: ValidatedSemester, now: number): number {
  const semesterId = db.run('INSERT INTO semesters (display_name) VALUES (?)', [
    sem.displayName,
  ]).lastInsertRowid

  if (sem.config) {
    db.run(
      `INSERT INTO semester_configs
         (semester_id, first_week_monday, total_weeks, total_sections, revision)
       VALUES (?, ?, ?, ?, 1)`,
      [
        semesterId,
        sem.config.firstWeekMonday,
        sem.config.totalWeeks,
        sem.config.totalSections,
      ],
    )
    for (const slot of sem.config.slots) {
      db.run(
        `INSERT INTO section_times (semester_id, section, start_minute, end_minute)
         VALUES (?, ?, ?, ?)`,
        [semesterId, slot.section, slot.startMinute, slot.endMinute],
      )
    }
  }

  const courseIdByKey = insertArrangements(db, semesterId, sem, now)
  insertCourseNotes(db, semesterId, sem.courseNotes, now)
  insertOverrides(db, semesterId, sem.overrides, courseIdByKey, now)
  insertCourseTasks(db, sem.courseTasks, courseIdByKey, now)
  insertCampusTasks(db, semesterId, sem.campusTasks, now)
  return semesterId
}

function insertSnapshotSemesters(
  db: DesktopDatabase,
  semesters: readonly ValidatedSemester[],
  now: number,
): void {
  const semesterIdByIndex = new Map<number, number>()
  // 逆序插入：semesters 表按 id DESC 读出，逆序插入才能让「替换后再次导出」的学期顺序
  // 与本次快照完全一致；否则两端学期数组顺序相反，contentHash 永远对不上。
  for (let index = semesters.length - 1; index >= 0; index -= 1) {
    semesterIdByIndex.set(index, insertSemester(db, semesters[index], now))
  }

  if (semesters.length === 0) {
    db.run('UPDATE app_settings SET active_semester_id = NULL WHERE id = 0')
    return
  }
  // 快照没有标记激活学期时回落到第一个学期（与云端 `activeSemesterId ?? firstSemesterId` 一致）。
  const activeIndex = semesters.findIndex((sem) => sem.isActive)
  const effectiveIndex = activeIndex >= 0 ? activeIndex : 0
  db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [
    semesterIdByIndex.get(effectiveIndex) ?? null,
  ])
}

/**
 * 用云端快照整体替换本地课表数据（单次事务内原子完成）。
 *
 * 校验全部前置：畸形快照在事务开始前就被拒绝，原有本地数据不受任何影响；
 * 事务内任何写入失败也会整批回滚，不会留下「清空了但只写进去一半」的中间状态。
 */
export function replaceLocalWithCloudSnapshot(
  db: DesktopDatabase,
  payload: { semesters: CloudSyncSemesterPayload[] },
): LocalCloudSnapshotReplaceResult {
  const semesters = parseSnapshot(payload)
  const totalCourses = semesters.reduce((acc, sem) => acc + sem.arrangements.length, 0)
  const now = Date.now()

  db.transaction(() => {
    clearScheduleTables(db)
    insertSnapshotSemesters(db, semesters, now)
  })

  return { semesterCount: semesters.length, totalCourses }
}
