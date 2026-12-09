import { createHash, randomUUID } from 'node:crypto'
import {
  formatMinutesToTimeHm,
  parseTimeHmToMinutes,
  type CloudHistorySnapshotItem,
  type CloudSyncMeta,
  type CloudSyncMode,
  type CourseArrangement,
} from '@fjnu-schedule/core'
import { z } from 'zod'
import type { UserWorkspace } from './userWorkspaceManager.js'

/** 单学期各类数组的行数上限：40MB 请求体下仍需挡住「一个请求塞几十万行」的资源耗尽。 */
const MAX_ROWS_PER_SEMESTER = 2000
/** 单次快照所有学期的总行数上限（课程 + 备注 + 调休 + 待办 + 作息）。 */
const MAX_ROWS_PER_SNAPSHOT = 20_000

/** 云端快照内容不合法（结构缺项或规模超限），对应 HTTP 422。 */
export class CloudSyncPayloadError extends Error {
  /** 供路由层错误中间件直接采用的 HTTP 状态码。 */
  readonly status = 422

  constructor(message: string) {
    super(message)
    this.name = 'CloudSyncPayloadError'
  }
}

const SyncSectionTimeSchema = z.object({
  section: z.number().int().min(1).max(20),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
})

const SyncOriginSchema = z.object({
  type: z.enum(['MANUAL', 'LEGACY', 'SCHOOL_IMPORT']).default('MANUAL'),
  schoolId: z.string().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  sourceTermId: z.string().nullable().optional(),
  sourceEntryId: z.string().nullable().optional(),
})

const SyncArrangementSchema = z.object({
  name: z.string().trim().min(1).max(160),
  teacher: z.string().max(120).nullable().optional(),
  location: z.string().max(160).nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7),
  startSection: z.number().int().min(1).max(20),
  endSection: z.number().int().min(1).max(20),
  weeks: z.array(z.number().int().min(1).max(60)).min(1),
  origin: SyncOriginSchema.optional(),
})

const SyncNoteSchema = z.object({
  courseName: z.string().trim().min(1).max(160),
  noteText: z.string().max(4000).default(''),
  customColorIndex: z.number().int().min(0).max(7).nullable().optional(),
  updatedAt: z.number().int().optional(),
})

const SyncOverrideSchema = z.object({
  type: z.enum(['HOLIDAY_OFF', 'MAKEUP_DAY', 'CANCEL_COURSE', 'RESCHEDULE_COURSE']),
  targetCourseKey: z.string().nullable().optional(),
  targetWeek: z.number().int().min(1).max(60).nullable().optional(),
  sourceDate: z.string().nullable().optional(),
  mappedDate: z.string().nullable().optional(),
  overrideLocation: z.string().max(160).nullable().optional(),
  overrideStartSection: z.number().int().min(1).max(20).nullable().optional(),
  overrideEndSection: z.number().int().min(1).max(20).nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  createdAt: z.number().int().optional(),
})

const SyncCourseTaskSchema = z.object({
  courseKey: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']).default('HOMEWORK'),
  isCompleted: z.boolean().default(false),
  createdAt: z.number().int().optional(),
})

const SyncCampusTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(4000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']).default('CUSTOM'),
  isCompleted: z.boolean().default(false),
  createdAt: z.number().int().optional(),
})

const SyncSemesterSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  isActive: z.boolean().default(false),
  firstWeekMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  totalWeeks: z.number().int().min(1).max(60).nullable().optional(),
  totalSections: z.number().int().min(1).max(20).nullable().optional(),
  sectionTimes: z.array(SyncSectionTimeSchema).max(20).default([]),
  arrangements: z.array(SyncArrangementSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  courseNotes: z.array(SyncNoteSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  overrides: z.array(SyncOverrideSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  courseTasks: z.array(SyncCourseTaskSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
  campusTasks: z.array(SyncCampusTaskSchema).max(MAX_ROWS_PER_SEMESTER).default([]),
})

export const CloudSyncPutBodySchema = z.object({
  formatVersion: z.literal(1).default(1),
  updatedBy: z.string().trim().min(1).max(40).default('android'),
  /**
   * 客户端推送所基于的云端版本号。云端已有数据（revision > 0）时必须提供且与当前一致，
   * 否则说明客户端基于旧快照推送，继续覆盖会静默丢失其他设备的改动。
   */
  baseRevision: z.number().int().min(0).optional(),
  semesters: z.array(SyncSemesterSchema).max(50),
})

/**
 * 校验快照的结构一致性：学期基础配置（首周一 / 总周数 / 总节数）与作息时间是一个整体，
 * 缺任何一项或数量对不上都直接拒绝，避免「同步成功但作息时间被静默丢弃」的半成功状态。
 */
function assertSnapshotShape(semesters: SyncSemesterPayload[]): void {
  let totalRows = 0
  for (const sem of semesters) {
    totalRows +=
      sem.arrangements.length +
      sem.courseNotes.length +
      sem.overrides.length +
      sem.courseTasks.length +
      sem.campusTasks.length +
      sem.sectionTimes.length

    const missing: string[] = []
    if (!sem.firstWeekMonday) missing.push('firstWeekMonday')
    if (!sem.totalWeeks) missing.push('totalWeeks')
    if (!sem.totalSections) missing.push('totalSections')

    if (missing.length === 3) {
      if (sem.sectionTimes.length > 0) {
        throw new CloudSyncPayloadError(
          `学期「${sem.displayName}」提供了作息时间但缺少学期基础配置（${missing.join('、')}），请先补齐后再同步`,
        )
      }
      continue
    }
    if (missing.length > 0) {
      throw new CloudSyncPayloadError(
        `学期「${sem.displayName}」的学期基础配置不完整，缺少：${missing.join('、')}`,
      )
    }
    if (sem.sectionTimes.length !== sem.totalSections) {
      throw new CloudSyncPayloadError(
        `学期「${sem.displayName}」的作息时间数量（${sem.sectionTimes.length}）与总节数（${sem.totalSections}）不一致`,
      )
    }
    for (const slot of sem.sectionTimes) {
      if (parseTimeHmToMinutes(slot.start) === null || parseTimeHmToMinutes(slot.end) === null) {
        throw new CloudSyncPayloadError(
          `学期「${sem.displayName}」第 ${slot.section} 节的起止时间格式不正确`,
        )
      }
    }
    // 库级触发器会拒绝越界课程，这里提前给出可定位的错误，避免整份快照因单条脏数据被 SQLITE_CONSTRAINT 打断。
    const totalWeeks = sem.totalWeeks ?? 0
    for (const [index, item] of sem.arrangements.entries()) {
      const label = `学期「${sem.displayName}」第 ${index + 1} 条课程「${item.name}」`
      if (item.endSection < item.startSection) {
        throw new CloudSyncPayloadError(`${label}的结束节次小于开始节次`)
      }
      if (item.startSection > sem.totalSections) {
        throw new CloudSyncPayloadError(
          `${label}的开始节次（${item.startSection}）超过学期总节数（${sem.totalSections}）`,
        )
      }
      if (item.weeks.some((week) => week > totalWeeks)) {
        throw new CloudSyncPayloadError(`${label}的周次超出学期总周数（${totalWeeks}）`)
      }
    }
  }

  if (totalRows > MAX_ROWS_PER_SNAPSHOT) {
    throw new CloudSyncPayloadError(
      `快照包含 ${totalRows} 条记录，超过单次同步上限 ${MAX_ROWS_PER_SNAPSHOT} 条，请分批同步`,
    )
  }
}

/** 云同步版本冲突：请求所基于的 revision 与云端不一致。 */
export class CloudSyncConflictError extends Error {
  /** 机器可读的错误码，客户端据此区分「版本冲突」与其它 4xx。 */
  readonly code = 'SYNC_REVISION_CONFLICT'

  constructor(
    /** 面向排查的技术细节（含 revision 数字），不直接展示给用户。 */
    public readonly detail: string,
    public readonly currentMeta: CloudSyncMeta,
    public readonly reason: 'MISSING_BASE_REVISION' | 'STALE_BASE_REVISION',
  ) {
    super('云端课表已在其它设备更新，本次上传已取消，请刷新后重试。')
    this.name = 'CloudSyncConflictError'
  }
}

export type SyncSemesterPayload = z.infer<typeof SyncSemesterSchema>

export interface CloudScheduleSnapshot {
  formatVersion: 1
  revision: number
  updatedAt: number
  updatedBy: string
  contentHash: string
  semesters: SyncSemesterPayload[]
}

const META_REVISION_KEY = 'cloud_sync_revision'
const META_UPDATED_AT_KEY = 'cloud_sync_updated_at'
const META_UPDATED_BY_KEY = 'cloud_sync_updated_by'
export const META_SYNC_MODE_KEY = 'cloud_sync_mode'
export const CLOUD_SYNC_MODES = ['MOBILE_TO_WEB', 'WEB_TO_MOBILE', 'BIDIRECTIONAL'] as const
const MAX_HISTORY_SNAPSHOTS = 12

const DEFAULT_SYNC_MODE: CloudSyncMode = 'MOBILE_TO_WEB'

function normalizeSyncMode(raw: unknown): CloudSyncMode {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  return (CLOUD_SYNC_MODES as readonly string[]).includes(value)
    ? (value as CloudSyncMode)
    : DEFAULT_SYNC_MODE
}

const HISTORY_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS cloud_history_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  revision INTEGER NOT NULL,
  label TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  semester_count INTEGER NOT NULL,
  total_courses INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cloud_history_created ON cloud_history_snapshots(created_at DESC);
`

function makeCourseKey(course: {
  name: string
  dayOfWeek: number
  startSection: number
  endSection: number
}): string {
  return `${course.name.trim()}|${course.dayOfWeek}|${course.startSection}|${course.endSection}`
}

function readMetaNumber(ws: UserWorkspace, key: string, fallback = 0): number {
  const row = ws.db.get<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', [key])
  const parsed = row ? Number(row.value) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function readMetaString(ws: UserWorkspace, key: string, fallback: string): string {
  const row = ws.db.get<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', [key])
  return row?.value ? String(row.value) : fallback
}

function writeMeta(ws: UserWorkspace, key: string, value: string, now: number): void {
  ws.db.run(
    'INSERT OR REPLACE INTO schema_meta (key, value, updated_at) VALUES (?, ?, ?)',
    [key, value, now],
  )
}

function computeCanonicalHash(semesters: readonly SyncSemesterPayload[]): string {
  const normalized = semesters.map((sem) => ({
    displayName: sem.displayName,
    isActive: sem.isActive,
    firstWeekMonday: sem.firstWeekMonday ?? null,
    totalWeeks: sem.totalWeeks ?? null,
    totalSections: sem.totalSections ?? null,
    sectionTimes: [...sem.sectionTimes].sort((a, b) => a.section - b.section),
    arrangements: [...sem.arrangements]
      .map((a) => ({
        name: a.name,
        teacher: a.teacher ?? null,
        location: a.location ?? null,
        dayOfWeek: a.dayOfWeek,
        startSection: a.startSection,
        endSection: a.endSection,
        weeks: Array.from(new Set(a.weeks)).sort((x, y) => x - y),
        origin: a.origin?.type ?? 'MANUAL',
      }))
      .sort((a, b) =>
        `${a.dayOfWeek}:${a.startSection}:${a.endSection}:${a.name}`.localeCompare(
          `${b.dayOfWeek}:${b.startSection}:${b.endSection}:${b.name}`,
        ),
      ),
    courseNotes: [...sem.courseNotes]
      .map((n) => ({
        courseName: n.courseName,
        noteText: n.noteText,
        customColorIndex: n.customColorIndex ?? null,
      }))
      .sort((a, b) => a.courseName.localeCompare(b.courseName)),
    overrides: [...sem.overrides]
      .map((o) => ({
        type: o.type,
        targetCourseKey: o.targetCourseKey ?? null,
        targetWeek: o.targetWeek ?? null,
        sourceDate: o.sourceDate ?? null,
        mappedDate: o.mappedDate ?? null,
        overrideLocation: o.overrideLocation ?? null,
        overrideStartSection: o.overrideStartSection ?? null,
        overrideEndSection: o.overrideEndSection ?? null,
        reason: o.reason ?? null,
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    courseTasks: [...sem.courseTasks]
      .map((t) => ({
        courseKey: t.courseKey,
        title: t.title,
        content: t.content ?? null,
        deadlineEpochMillis: t.deadlineEpochMillis,
        type: t.type,
        isCompleted: t.isCompleted,
      }))
      .sort((a, b) => a.deadlineEpochMillis - b.deadlineEpochMillis || a.title.localeCompare(b.title)),
    campusTasks: [...sem.campusTasks]
      .map((t) => ({
        title: t.title,
        content: t.content ?? null,
        deadlineEpochMillis: t.deadlineEpochMillis,
        type: t.type,
        isCompleted: t.isCompleted,
      }))
      .sort((a, b) => a.deadlineEpochMillis - b.deadlineEpochMillis || a.title.localeCompare(b.title)),
  }))
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

interface MetaCacheEntry {
  key: string
  meta: CloudSyncMeta
}

export class CloudSyncService {
  private readonly suppressedWorkspaces = new WeakSet<UserWorkspace>()
  /**
   * 元数据缓存：`getMeta` 原先每次都 `exportSnapshot()`（全量读库 + 规范化 + sha256），
   * 而 `/sync/meta` 是客户端轮询接口。缓存以「revision + updatedAt」为键，
   * 任何写操作都会经过 `bumpRevision` 改变 revision，键不匹配即视为失效。
   */
  private readonly metaCache = new WeakMap<UserWorkspace, MetaCacheEntry>()

  attachWorkspace(ws: UserWorkspace): void {
    this.ensureHistoryTable(ws)
    ws.changeBus.subscribe((event) => {
      if (this.suppressedWorkspaces.has(ws)) return
      if (event.topic === 'settings') return
      this.bumpRevision(ws, 'web')
    })
  }

  private invalidateMetaCache(ws: UserWorkspace): void {
    this.metaCache.delete(ws)
  }

  private ensureHistoryTable(ws: UserWorkspace): void {
    ws.db.exec(HISTORY_TABLE_DDL)
  }

  private recordHistorySnapshot(ws: UserWorkspace, label: string, snap: CloudScheduleSnapshot): CloudHistorySnapshotItem {
    this.ensureHistoryTable(ws)
    const now = Date.now()
    const totalCourses = snap.semesters.reduce((acc, s) => acc + s.arrangements.length, 0)
    const inserted = ws.db.run(
      `INSERT INTO cloud_history_snapshots
         (revision, label, updated_by, semester_count, total_courses, snapshot_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        snap.revision,
        label,
        snap.updatedBy,
        snap.semesters.length,
        totalCourses,
        JSON.stringify({ formatVersion: 1, updatedBy: snap.updatedBy, semesters: snap.semesters }),
        now,
      ],
    )
    // 仅保留最新 MAX_HISTORY_SNAPSHOTS 条历史版本
    ws.db.run(
      `DELETE FROM cloud_history_snapshots
       WHERE id NOT IN (
         SELECT id FROM cloud_history_snapshots ORDER BY id DESC LIMIT ?
       )`,
      [MAX_HISTORY_SNAPSHOTS],
    )
    return {
      id: inserted.lastInsertRowid,
      revision: snap.revision,
      label,
      updatedBy: snap.updatedBy,
      semesterCount: snap.semesters.length,
      totalCourses,
      createdAt: now,
    }
  }

  listHistorySnapshots(ws: UserWorkspace): CloudHistorySnapshotItem[] {
    this.ensureHistoryTable(ws)
    const rows = ws.db.all<{
      id: number
      revision: number
      label: string
      updated_by: string
      semester_count: number
      total_courses: number
      created_at: number
    }>(
      `SELECT id, revision, label, updated_by, semester_count, total_courses, created_at
       FROM cloud_history_snapshots
       ORDER BY id DESC
       LIMIT ?`,
      [MAX_HISTORY_SNAPSHOTS],
    )
    return rows.map((r) => ({
      id: Number(r.id),
      revision: Number(r.revision),
      label: String(r.label),
      updatedBy: String(r.updated_by),
      semesterCount: Number(r.semester_count),
      totalCourses: Number(r.total_courses),
      createdAt: Number(r.created_at),
    }))
  }

  createManualSnapshot(ws: UserWorkspace, label?: string): CloudHistorySnapshotItem {
    const snap = this.exportSnapshot(ws)
    const cleanLabel = label?.trim().slice(0, 60) || `手动备份 · v${snap.revision}`
    return this.recordHistorySnapshot(ws, cleanLabel, snap)
  }

  restoreHistorySnapshot(ws: UserWorkspace, snapshotId: number): CloudSyncMeta {
    this.ensureHistoryTable(ws)
    const row = ws.db.get<{ snapshot_json: string; label: string }>(
      'SELECT snapshot_json, label FROM cloud_history_snapshots WHERE id = ?',
      [snapshotId],
    )
    if (!row) {
      throw new Error('目标历史快照不存在或已被清理')
    }
    const current = this.exportSnapshot(ws)
    if (current.semesters.length > 0) {
      this.recordHistorySnapshot(ws, `回滚前自动备份 · v${current.revision}`, current)
    }
    const parsedPayload = JSON.parse(String(row.snapshot_json)) as Record<string, unknown>
    return this.applySnapshot(
      ws,
      { ...parsedPayload, updatedBy: 'web-restore' },
      // 回滚是用户显式选择的破坏性操作，跳过版本校验，但覆盖前已自动备份当前数据。
      { recordBeforeOverwrite: false, skipRevisionCheck: true },
    )
  }

  bumpRevision(ws: UserWorkspace, updatedBy: string): { revision: number; updatedAt: number } {
    const now = Date.now()
    const nextRevision = readMetaNumber(ws, META_REVISION_KEY, 0) + 1
    ws.db.transaction(() => {
      writeMeta(ws, META_REVISION_KEY, String(nextRevision), now)
      writeMeta(ws, META_UPDATED_AT_KEY, String(now), now)
      writeMeta(ws, META_UPDATED_BY_KEY, updatedBy, now)
    })
    return { revision: nextRevision, updatedAt: now }
  }

  exportSnapshot(ws: UserWorkspace): CloudScheduleSnapshot {
    const semesters = ws.repository.listSemesters()
    const activeSemesterId = ws.repository.getActiveSemesterId()
    const payloadSemesters: SyncSemesterPayload[] = semesters.map((sem) => {
      const courses = ws.repository.listSemesterCourses(sem.id)
      const courseKeyById = new Map<number, string>()
      for (const course of courses) {
        courseKeyById.set(course.id, makeCourseKey(course))
      }

      const batchScopeById = new Map<
        string,
        { schoolId: string; sourceId: string; sourceTermId: string }
      >()
      const batchRows = ws.db.all<{
        id: string
        school_id: string
        source_id: string
        source_term_id: string
      }>(
        'SELECT id, school_id, source_id, source_term_id FROM import_batches WHERE semester_id = ?',
        [sem.id],
      )
      for (const row of batchRows) {
        batchScopeById.set(String(row.id), {
          schoolId: String(row.school_id),
          sourceId: String(row.source_id),
          sourceTermId: String(row.source_term_id),
        })
      }

      const arrangements = courses.map((course: CourseArrangement) => {
        const scope = course.importBatchId ? batchScopeById.get(course.importBatchId) : undefined
        return {
          name: course.name,
          teacher: course.teacher,
          location: course.location,
          dayOfWeek: course.dayOfWeek,
          startSection: course.startSection,
          endSection: course.endSection,
          weeks: [...course.weeks].sort((a, b) => a - b),
          origin:
            course.originType === 'SCHOOL_IMPORT' && scope
              ? {
                  type: 'SCHOOL_IMPORT' as const,
                  schoolId: scope.schoolId,
                  sourceId: scope.sourceId,
                  sourceTermId: scope.sourceTermId,
                  sourceEntryId: course.sourceEntryId,
                }
              : {
                  type: course.originType === 'LEGACY' ? ('LEGACY' as const) : ('MANUAL' as const),
                  schoolId: null,
                  sourceId: null,
                  sourceTermId: null,
                  sourceEntryId: null,
                },
        }
      })

      const courseNotes = ws.repository.listCourseNotes(sem.id).map((n) => ({
        courseName: n.courseName,
        noteText: n.noteText,
        customColorIndex: n.customColorIndex,
        updatedAt: n.updatedAt,
      }))

      const overrides = ws.repository.listOverrides(sem.id).map((o) => ({
        type: o.type,
        targetCourseKey:
          o.targetCourseId !== null ? (courseKeyById.get(o.targetCourseId) ?? null) : null,
        targetWeek: o.targetWeek,
        sourceDate: o.sourceDate,
        mappedDate: o.mappedDate,
        overrideLocation: o.overrideLocation,
        overrideStartSection: o.overrideStartSection,
        overrideEndSection: o.overrideEndSection,
        reason: o.reason,
        createdAt: o.createdAt,
      }))

      const courseTasks = ws.repository
        .listCourseTasksForSemester(sem.id, false)
        .map((t) => ({
          courseKey: courseKeyById.get(t.courseId) ?? '',
          title: t.title,
          content: t.content,
          deadlineEpochMillis: t.deadlineEpochMillis,
          type: t.type,
          isCompleted: t.isCompleted,
          createdAt: t.createdAt,
        }))
        .filter((t) => t.courseKey.length > 0)

      const campusTasks = ws.repository.listCampusTasks(sem.id).map((t) => ({
        title: t.title,
        content: t.content,
        deadlineEpochMillis: t.deadlineEpochMillis,
        type: t.type,
        isCompleted: t.isCompleted,
        createdAt: t.createdAt,
      }))

      return {
        displayName: sem.displayName,
        isActive: sem.id === activeSemesterId,
        firstWeekMonday: sem.config?.firstWeekMonday ?? null,
        totalWeeks: sem.config?.totalWeeks ?? null,
        totalSections: sem.config?.totalSections ?? null,
        sectionTimes:
          sem.config?.sectionTimes.map((s) => ({
            section: s.section,
            start: formatMinutesToTimeHm(parseTimeHmToMinutes(s.start) ?? 0),
            end: formatMinutesToTimeHm(parseTimeHmToMinutes(s.end) ?? 0),
          })) ?? [],
        arrangements,
        courseNotes,
        overrides,
        courseTasks,
        campusTasks,
      }
    })

    const revision = readMetaNumber(ws, META_REVISION_KEY, semesters.length > 0 ? 1 : 0)
    const updatedAt = readMetaNumber(ws, META_UPDATED_AT_KEY, 0)
    const updatedBy = readMetaString(ws, META_UPDATED_BY_KEY, 'web')
    const contentHash = computeCanonicalHash(payloadSemesters)

    return {
      formatVersion: 1,
      revision,
      updatedAt,
      updatedBy,
      contentHash,
      semesters: payloadSemesters,
    }
  }

  getSyncMode(ws: UserWorkspace): CloudSyncMode {
    const row = ws.db.get<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', [
      META_SYNC_MODE_KEY,
    ])
    return normalizeSyncMode(row?.value)
  }

  setSyncMode(ws: UserWorkspace, mode: CloudSyncMode): CloudSyncMeta {
    const nextMode = normalizeSyncMode(mode)
    writeMeta(ws, META_SYNC_MODE_KEY, nextMode, Date.now())
    this.invalidateMetaCache(ws)
    return this.getMeta(ws)
  }

  getMeta(ws: UserWorkspace): CloudSyncMeta {
    const revision = readMetaNumber(ws, META_REVISION_KEY, 0)
    const updatedAt = readMetaNumber(ws, META_UPDATED_AT_KEY, 0)
    const syncMode = this.getSyncMode(ws)
    // revision 缺失（历史库尚未写入元数据）时无法用键区分快照，直接走全量计算，避免返回过期摘要。
    if (revision > 0) {
      const key = `${revision}:${updatedAt}:${syncMode}`
      const cached = this.metaCache.get(ws)
      if (cached && cached.key === key) {
        return cached.meta
      }
      const meta: CloudSyncMeta = { ...this.metaFromSnapshot(ws, this.exportSnapshot(ws)), syncMode }
      this.metaCache.set(ws, { key, meta })
      return meta
    }
    return { ...this.metaFromSnapshot(ws, this.exportSnapshot(ws)), syncMode }
  }

  private metaFromSnapshot(ws: UserWorkspace, snap: CloudScheduleSnapshot): CloudSyncMeta {
    const totalCourses = snap.semesters.reduce((acc, s) => acc + s.arrangements.length, 0)
    return {
      revision: snap.revision,
      updatedAt: snap.updatedAt,
      updatedBy: snap.updatedBy,
      contentHash: snap.contentHash,
      semesterCount: snap.semesters.length,
      totalCourses,
      syncMode: this.getSyncMode(ws),
    }
  }

  applySnapshot(
    ws: UserWorkspace,
    rawBody: unknown,
    options: { recordBeforeOverwrite?: boolean; skipRevisionCheck?: boolean } = {},
  ): CloudSyncMeta {
    const parsed = CloudSyncPutBodySchema.parse(rawBody)
    assertSnapshotShape(parsed.semesters)
    const incomingHash = computeCanonicalHash(parsed.semesters)
    const currentSnap = this.exportSnapshot(ws)
    const currentMeta = this.metaFromSnapshot(ws, currentSnap)
    if (incomingHash === currentSnap.contentHash && currentSnap.revision > 0) {
      return currentMeta
    }

    // 云端已有数据时，推送必须声明所基于的版本，避免旧客户端用旧快照整体覆盖新数据。
    if (!options.skipRevisionCheck && currentSnap.revision > 0) {
      if (parsed.baseRevision === undefined) {
        throw new CloudSyncConflictError(
          '推送未携带 baseRevision',
          currentMeta,
          'MISSING_BASE_REVISION',
        )
      }
      if (parsed.baseRevision !== currentSnap.revision) {
        throw new CloudSyncConflictError(
          `当前 revision ${currentSnap.revision}，本次推送基于 ${parsed.baseRevision}`,
          currentMeta,
          'STALE_BASE_REVISION',
        )
      }
    }

    if (options.recordBeforeOverwrite !== false && currentSnap.semesters.length > 0) {
      const sourceText = parsed.updatedBy === 'android' ? '手机同步前自动备份' : '同步覆盖前自动备份'
      this.recordHistorySnapshot(ws, `${sourceText} · v${currentSnap.revision}`, currentSnap)
    }

    const now = Date.now()
    const nextRevision = readMetaNumber(ws, META_REVISION_KEY, 0) + 1

    this.suppressedWorkspaces.add(ws)
    try {
      ws.db.transaction(() => {
        // 按外键依赖逆序清空当前用户个人工作区全部业务表（app_settings 仅重置 active_semester_id）
        ws.db.run('UPDATE app_settings SET active_semester_id = NULL WHERE id = 0')
        ws.db.run('DELETE FROM course_tasks')
        ws.db.run('DELETE FROM campus_tasks')
        ws.db.run('DELETE FROM schedule_overrides')
        ws.db.run('DELETE FROM course_notes')
        ws.db.run('DELETE FROM course_weeks')
        ws.db.run('DELETE FROM courses')
        ws.db.run('DELETE FROM import_batches')
        ws.db.run('DELETE FROM source_bindings')
        ws.db.run('DELETE FROM section_times')
        ws.db.run('DELETE FROM semester_configs')
        ws.db.run('DELETE FROM semesters')

        let activeSemesterId: number | null = null
        let firstSemesterId: number | null = null

        for (const sem of parsed.semesters) {
          const semInsert = ws.db.run('INSERT INTO semesters (display_name) VALUES (?)', [
            sem.displayName,
          ])
          const semesterId = semInsert.lastInsertRowid
          if (firstSemesterId === null) firstSemesterId = semesterId
          if (sem.isActive) activeSemesterId = semesterId

          if (sem.firstWeekMonday && sem.totalWeeks && sem.totalSections) {
            ws.db.run(
              `INSERT INTO semester_configs
                 (semester_id, first_week_monday, total_weeks, total_sections, revision)
               VALUES (?, ?, ?, ?, 1)`,
              [semesterId, sem.firstWeekMonday, sem.totalWeeks, sem.totalSections],
            )
            for (const slot of sem.sectionTimes) {
              ws.db.run(
                `INSERT INTO section_times (semester_id, section, start_minute, end_minute)
                 VALUES (?, ?, ?, ?)`,
                [
                  semesterId,
                  slot.section,
                  parseTimeHmToMinutes(slot.start),
                  parseTimeHmToMinutes(slot.end),
                ],
              )
            }
          }

          // 为 SCHOOL_IMPORT 课程按 scope 创建 source_bindings 与 import_batches
          const batchByScopeKey = new Map<string, string>()
          const ensureBatchForScope = (
            schoolId: string,
            sourceId: string,
            sourceTermId: string,
          ): string => {
            const key = `${schoolId}|${sourceId}|${sourceTermId}`
            const existing = batchByScopeKey.get(key)
            if (existing) return existing
            ws.db.run(
              `INSERT OR IGNORE INTO source_bindings
                 (school_id, source_id, source_term_id, semester_id, source_term_label)
               VALUES (?, ?, ?, ?, ?)`,
              [schoolId, sourceId, sourceTermId, semesterId, sem.displayName],
            )
            const batchId = randomUUID()
            ws.db.run(
              `INSERT INTO import_batches
                 (id, semester_id, school_id, source_id, source_term_id, committed_at, saved_count, removed_count)
               VALUES (?, ?, ?, ?, ?, ?, 0, 0)`,
              [batchId, semesterId, schoolId, sourceId, sourceTermId, now],
            )
            batchByScopeKey.set(key, batchId)
            return batchId
          }

          const courseIdByKey = new Map<string, number>()
          for (const item of sem.arrangements) {
            const origin = item.origin
            let originType = 'MANUAL'
            let batchId: string | null = null
            let sourceEntryId: string | null = null

            if (
              origin?.type === 'SCHOOL_IMPORT' &&
              origin.schoolId &&
              origin.sourceId &&
              origin.sourceTermId
            ) {
              originType = 'SCHOOL_IMPORT'
              batchId = ensureBatchForScope(origin.schoolId, origin.sourceId, origin.sourceTermId)
              sourceEntryId = origin.sourceEntryId ?? null
            } else if (origin?.type === 'LEGACY') {
              originType = 'LEGACY'
            }

            const courseInsert = ws.db.run(
              `INSERT INTO courses
                 (name, teacher, location, day_of_week, start_section, end_section, semester_id, origin_type, import_batch_id, source_entry_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                item.name,
                item.teacher ?? null,
                item.location ?? null,
                item.dayOfWeek,
                item.startSection,
                item.endSection,
                semesterId,
                originType,
                batchId,
                sourceEntryId,
              ],
            )
            const courseId = courseInsert.lastInsertRowid
            const courseKey = makeCourseKey(item)
            if (!courseIdByKey.has(courseKey)) {
              courseIdByKey.set(courseKey, courseId)
            }
            const uniqueWeeks = Array.from(new Set(item.weeks)).sort((a, b) => a - b)
            for (const week of uniqueWeeks) {
              ws.db.run('INSERT OR IGNORE INTO course_weeks (course_id, week) VALUES (?, ?)', [
                courseId,
                week,
              ])
            }
          }

          for (const note of sem.courseNotes) {
            ws.db.run(
              `INSERT OR REPLACE INTO course_notes
                 (semester_id, course_name, note_text, custom_color_index, updated_at)
               VALUES (?, ?, ?, ?, ?)`,
              [
                semesterId,
                note.courseName,
                note.noteText,
                note.customColorIndex ?? null,
                note.updatedAt ?? now,
              ],
            )
          }

          for (const ov of sem.overrides) {
            const targetCourseId = ov.targetCourseKey
              ? (courseIdByKey.get(ov.targetCourseKey) ?? null)
              : null
            ws.db.run(
              `INSERT INTO schedule_overrides
                 (semester_id, override_type, target_course_id, target_week, source_date, mapped_date, override_location, override_start_section, override_end_section, reason, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                semesterId,
                ov.type,
                targetCourseId,
                ov.targetWeek ?? null,
                ov.sourceDate ?? null,
                ov.mappedDate ?? null,
                ov.overrideLocation ?? null,
                ov.overrideStartSection ?? null,
                ov.overrideEndSection ?? null,
                ov.reason ?? null,
                ov.createdAt ?? now,
              ],
            )
          }

          for (const task of sem.courseTasks) {
            const courseId = courseIdByKey.get(task.courseKey)
            if (!courseId) continue
            ws.db.run(
              `INSERT INTO course_tasks
                 (course_id, title, content, deadline_epoch_millis, type, is_completed, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                courseId,
                task.title,
                task.content ?? null,
                task.deadlineEpochMillis,
                task.type,
                task.isCompleted ? 1 : 0,
                task.createdAt ?? now,
              ],
            )
          }

          for (const task of sem.campusTasks) {
            ws.db.run(
              `INSERT INTO campus_tasks
                 (semester_id, title, content, deadline_epoch_millis, type, is_completed, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                semesterId,
                task.title,
                task.content ?? null,
                task.deadlineEpochMillis,
                task.type,
                task.isCompleted ? 1 : 0,
                task.createdAt ?? now,
              ],
            )
          }
        }

        const effectiveActive = activeSemesterId ?? firstSemesterId
        if (effectiveActive !== null) {
          ws.db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [effectiveActive])
        }

        writeMeta(ws, META_REVISION_KEY, String(nextRevision), now)
        writeMeta(ws, META_UPDATED_AT_KEY, String(now), now)
        writeMeta(ws, META_UPDATED_BY_KEY, parsed.updatedBy, now)
      })
    } finally {
      this.suppressedWorkspaces.delete(ws)
    }

    this.invalidateMetaCache(ws)
    return this.getMeta(ws)
  }
}
