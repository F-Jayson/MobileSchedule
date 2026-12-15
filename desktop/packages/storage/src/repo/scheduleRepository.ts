import {
  FJNU_DEFAULT_SECTION_TIMES,
  FJNU_DEFAULT_TOTAL_SECTIONS,
  FJNU_DEFAULT_TOTAL_WEEKS,
  compareArrangements,
  findConflicts,
  formatMinutesToTimeHm,
  parseSemesterBackup,
  parseTimeHmToMinutes,
  serializeSemesterBackup,
  validateArrangement,
  validateSemesterConfig,
  type ArrangementDraft,
  type CampusTask,
  type CampusTaskDraft,
  type CourseArrangement,
  type CourseNote,
  type CourseOriginType,
  type CourseTask,
  type CourseTaskDraft,
  type CourseTaskType,
  type ScheduleOverride,
  type ScheduleOverrideDraft,
  type ScheduleOverrideType,
  type SectionTime,
  type Semester,
  type SemesterConfig,
  type SemesterConfigDraft,
} from '@fjnu-schedule/core'
import type { DesktopDatabase } from '../db/database.js'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'

interface SemesterRow extends Record<string, unknown> {
  id: number
  display_name: string
  first_week_monday: string | null
  total_weeks: number | null
  total_sections: number | null
  revision: number | null
}

interface SectionTimeRow extends Record<string, unknown> {
  section: number
  start_minute: number
  end_minute: number
}

interface CourseRow extends Record<string, unknown> {
  id: number
  semester_id: number
  name: string
  teacher: string | null
  location: string | null
  day_of_week: number
  start_section: number
  end_section: number
  origin_type: string
  import_batch_id: string | null
  source_entry_id: string | null
}

interface CourseWeekRow extends Record<string, unknown> {
  course_id: number
  week: number
}

interface CourseTaskRow extends Record<string, unknown> {
  id: number
  course_id: number
  title: string
  content: string | null
  deadline_epoch_millis: number
  type: string
  is_completed: number
  created_at: number
}

interface CampusTaskRow extends Record<string, unknown> {
  id: number
  semester_id: number
  title: string
  content: string | null
  deadline_epoch_millis: number
  type: string
  is_completed: number
  created_at: number
}

interface CourseNoteRow extends Record<string, unknown> {
  id: number
  semester_id: number
  course_name: string
  note_text: string
  custom_color_index: number | null
  updated_at: number
}

interface OverrideRow extends Record<string, unknown> {
  id: number
  semester_id: number
  override_type: string
  target_course_id: number | null
  target_week: number | null
  source_date: string | null
  mapped_date: string | null
  override_location: string | null
  override_start_section: number | null
  override_end_section: number | null
  reason: string | null
  created_at: number
}

export class ScheduleRepository {
  constructor(
    private readonly db: DesktopDatabase,
    private readonly changeBus: ScheduleChangeBus,
  ) {}

  // ==================== 学期管理 ====================

  listSemesters(): Semester[] {
    const rows = this.db.all<SemesterRow>(`
      SELECT
        s.id,
        s.display_name,
        c.first_week_monday,
        c.total_weeks,
        c.total_sections,
        c.revision
      FROM semesters s
      LEFT JOIN semester_configs c ON c.semester_id = s.id
      ORDER BY s.id DESC
    `)
    const configuredIds = rows
      .filter(
        (row) =>
          row.first_week_monday !== null &&
          row.total_weeks !== null &&
          row.total_sections !== null,
      )
      .map((row) => Number(row.id))
    const sectionTimesBySemester = this.loadSectionTimes(configuredIds)
    return rows.map((row) =>
      this.hydrateSemester(row, sectionTimesBySemester.get(Number(row.id)) ?? []),
    )
  }

  getSemester(semesterId: number): Semester | null {
    const row = this.db.get<SemesterRow>(
      `
      SELECT
        s.id,
        s.display_name,
        c.first_week_monday,
        c.total_weeks,
        c.total_sections,
        c.revision
      FROM semesters s
      LEFT JOIN semester_configs c ON c.semester_id = s.id
      WHERE s.id = ?
      `,
      [semesterId],
    )
    return row ? this.hydrateSemester(row) : null
  }

  getActiveSemesterId(): number | null {
    const row = this.db.get<{ active_semester_id: number | null }>(
      'SELECT active_semester_id FROM app_settings WHERE id = 0',
    )
    return row?.active_semester_id !== null && row?.active_semester_id !== undefined
      ? Number(row.active_semester_id)
      : null
  }

  getActiveSemester(): Semester | null {
    const activeId = this.getActiveSemesterId()
    return activeId !== null ? this.getSemester(activeId) : null
  }

  createSemester(draft: SemesterConfigDraft, activate = true): Semester {
    const issues = validateSemesterConfig(draft)
    if (issues.length > 0) {
      throw new Error(`学期配置校验未通过：${issues.map((i) => i.code).join(', ')}`)
    }

    const created = this.db.transaction(() => {
      const insert = this.db.run('INSERT INTO semesters (display_name) VALUES (?)', [
        draft.displayName.trim(),
      ])
      const semesterId = insert.lastInsertRowid

      this.db.run(
        `
        INSERT INTO semester_configs (semester_id, first_week_monday, total_weeks, total_sections, revision)
        VALUES (?, ?, ?, ?, 1)
        `,
        [semesterId, draft.firstWeekMonday, draft.totalWeeks, draft.totalSections],
      )

      this.replaceSectionTimes(semesterId, draft.sectionTimes)

      const currentActive = this.getActiveSemesterId()
      if (activate || currentActive === null) {
        this.db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [semesterId])
      }

      const semester = this.getSemester(semesterId)
      if (!semester) {
        throw new Error('创建学期后回读失败')
      }
      return semester
    })

    this.changeBus.emitChange('semester', created.id)
    return created
  }

  saveSemesterConfig(
    semesterId: number,
    expectedRevision: number,
    draft: SemesterConfigDraft,
  ): Semester {
    const issues = validateSemesterConfig(draft)
    if (issues.length > 0) {
      throw new Error(`学期配置校验未通过：${issues.map((i) => i.code).join(', ')}`)
    }

    const updated = this.db.transaction(() => {
      const existing = this.getSemester(semesterId)
      if (!existing) {
        throw new Error(`学期不存在: ${semesterId}`)
      }
      if (existing.config && existing.config.revision !== expectedRevision) {
        throw new Error(
          `学期配置版本冲突（期望 revision=${expectedRevision}，当前 revision=${existing.config.revision}）`,
        )
      }

      this.db.run('UPDATE semesters SET display_name = ? WHERE id = ?', [
        draft.displayName.trim(),
        semesterId,
      ])

      const nextRevision = (existing.config?.revision ?? 0) + 1
      if (existing.config) {
        this.db.run(
          `
          UPDATE semester_configs
          SET first_week_monday = ?, total_weeks = ?, total_sections = ?, revision = ?
          WHERE semester_id = ?
          `,
          [draft.firstWeekMonday, draft.totalWeeks, draft.totalSections, nextRevision, semesterId],
        )
      } else {
        this.db.run(
          `
          INSERT INTO semester_configs (semester_id, first_week_monday, total_weeks, total_sections, revision)
          VALUES (?, ?, ?, ?, 1)
          `,
          [semesterId, draft.firstWeekMonday, draft.totalWeeks, draft.totalSections],
        )
      }

      this.replaceSectionTimes(semesterId, draft.sectionTimes)
      const semester = this.getSemester(semesterId)
      if (!semester) {
        throw new Error('更新学期后回读失败')
      }
      return semester
    })

    this.changeBus.emitChange('semester', semesterId)
    return updated
  }

  setActiveSemester(semesterId: number): void {
    const existing = this.getSemester(semesterId)
    if (!existing) {
      throw new Error(`学期不存在: ${semesterId}`)
    }
    this.db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [semesterId])
    this.changeBus.emitChange('semester', semesterId)
  }

  deleteSemester(semesterId: number): void {
    this.db.transaction(() => {
      const existing = this.getSemester(semesterId)
      if (!existing) {
        throw new Error(`学期不存在: ${semesterId}`)
      }
      const wasActive = this.getActiveSemesterId() === semesterId
      this.db.run('DELETE FROM courses WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM import_batches WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM source_bindings WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM semesters WHERE id = ?', [semesterId])

      if (wasActive) {
        const latest = this.db.get<{ id: number }>(
          'SELECT id FROM semesters ORDER BY id DESC LIMIT 1',
        )
        this.db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [
          latest ? Number(latest.id) : null,
        ])
      }
    })
    this.changeBus.emitChange('semester', semesterId)
  }

  clearSemesterCourses(semesterId: number): number {
    const removed = this.db.transaction(() => {
      const existing = this.getSemester(semesterId)
      if (!existing) {
        throw new Error(`学期不存在: ${semesterId}`)
      }
      const deleted = this.db.run('DELETE FROM courses WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM import_batches WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM source_bindings WHERE semester_id = ?', [semesterId])
      this.db.run('UPDATE semester_configs SET revision = revision + 1 WHERE semester_id = ?', [
        semesterId,
      ])
      return deleted.changes
    })
    this.changeBus.emitChange('course', semesterId)
    return removed
  }

  /**
   * 用一批课程整体替换某学期的课程表（覆盖导入）。
   *
   * 先对全部条目做校验，任一条不合法就在动数据之前抛出；校验通过后在同一事务里
   * 清空旧课程与旧导入批次、再逐条写入。这样「覆盖导入」不再出现「已经清空、
   * 却只写进去一半」的中间状态。
   */
  replaceSemesterCourses(semesterId: number, drafts: ArrangementDraft[]): CourseArrangement[] {
    const semester = this.getSemester(semesterId)
    if (!semester) throw new Error(`学期不存在: ${semesterId}`)
    const config = semester.config
    if (!config) throw new Error('学期尚未完成基础配置')

    const issues: string[] = []
    drafts.forEach((draft, index) => {
      const found = validateArrangement(config, draft)
      if (found.length > 0) {
        issues.push(`第 ${index + 1} 条（${draft.name?.trim() || '未命名'}）：${found.map((i) => i.code).join(', ')}`)
      }
    })
    if (issues.length > 0) {
      throw new Error(`课程批量写入校验未通过：${issues.join('；')}`)
    }

    const normalized = drafts.map((draft) => ({
      draft,
      weeks: Array.from(new Set(draft.weeks)).sort((a, b) => a - b),
    }))

    this.db.transaction(() => {
      this.db.run('DELETE FROM courses WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM import_batches WHERE semester_id = ?', [semesterId])
      this.db.run('DELETE FROM source_bindings WHERE semester_id = ?', [semesterId])
      for (const { draft, weeks } of normalized) {
        const insert = this.db.run(
          `
          INSERT INTO courses (
            name, teacher, location, day_of_week, start_section, end_section,
            semester_id, origin_type
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL')
          `,
          [
            draft.name.trim(),
            draft.teacher?.trim() || null,
            draft.location?.trim() || null,
            draft.dayOfWeek,
            draft.startSection,
            draft.endSection,
            semesterId,
          ],
        )
        const courseId = insert.lastInsertRowid
        for (const week of weeks) {
          this.db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, week])
        }
      }
      this.db.run('UPDATE semester_configs SET revision = revision + 1 WHERE semester_id = ?', [
        semesterId,
      ])
    })

    this.changeBus.emitChange('course', semesterId)
    return this.listSemesterCourses(semesterId)
  }

  // ==================== 课程安排 CRUD ====================

  listSemesterCourses(semesterId: number): CourseArrangement[] {
    const courseRows = this.db.all<CourseRow>(
      `
      SELECT
        id, semester_id, name, teacher, location, day_of_week,
        start_section, end_section, origin_type, import_batch_id, source_entry_id
      FROM courses
      WHERE semester_id = ?
      ORDER BY day_of_week ASC, start_section ASC, end_section ASC, id ASC
      `,
      [semesterId],
    )
    if (courseRows.length === 0) {
      return []
    }

    const weekRows = this.db.all<CourseWeekRow>(
      `
      SELECT cw.course_id, cw.week
      FROM course_weeks cw
      INNER JOIN courses c ON c.id = cw.course_id
      WHERE c.semester_id = ?
      ORDER BY cw.week ASC
      `,
      [semesterId],
    )

    const weeksByCourse = new Map<number, number[]>()
    for (const row of weekRows) {
      const courseId = Number(row.course_id)
      const list = weeksByCourse.get(courseId) ?? []
      list.push(Number(row.week))
      weeksByCourse.set(courseId, list)
    }

    return courseRows
      .map((row) => this.mapCourseRow(row, weeksByCourse.get(Number(row.id)) ?? []))
      .sort(compareArrangements)
  }

  getCourse(arrangementId: number): CourseArrangement | null {
    const row = this.db.get<CourseRow>(
      `
      SELECT
        id, semester_id, name, teacher, location, day_of_week,
        start_section, end_section, origin_type, import_batch_id, source_entry_id
      FROM courses
      WHERE id = ?
      `,
      [arrangementId],
    )
    if (!row) return null
    const weeks = this.db
      .all<{ week: number }>('SELECT week FROM course_weeks WHERE course_id = ? ORDER BY week ASC', [
        arrangementId,
      ])
      .map((w) => Number(w.week))
    return this.mapCourseRow(row, weeks)
  }

  createCourse(semesterId: number, draft: ArrangementDraft): CourseArrangement {
    const semester = this.getSemester(semesterId)
    if (!semester) throw new Error(`学期不存在: ${semesterId}`)
    if (!semester.config) throw new Error('学期尚未完成基础配置')

    const issues = validateArrangement(semester.config, draft)
    if (issues.length > 0) {
      throw new Error(`课程安排校验未通过：${issues.map((i) => i.code).join(', ')}`)
    }

    const normalizedWeeks = Array.from(new Set(draft.weeks)).sort((a, b) => a - b)
    const created = this.db.transaction(() => {
      const insert = this.db.run(
        `
        INSERT INTO courses (
          name, teacher, location, day_of_week, start_section, end_section,
          semester_id, origin_type
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL')
        `,
        [
          draft.name.trim(),
          draft.teacher?.trim() || null,
          draft.location?.trim() || null,
          draft.dayOfWeek,
          draft.startSection,
          draft.endSection,
          semesterId,
        ],
      )
      const courseId = insert.lastInsertRowid
      for (const week of normalizedWeeks) {
        this.db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, week])
      }
      const course = this.getCourse(courseId)
      if (!course) throw new Error('创建课程后回读失败')
      return course
    })

    this.changeBus.emitChange('course', semesterId)
    return created
  }

  updateCourse(arrangementId: number, draft: ArrangementDraft): CourseArrangement {
    const existing = this.getCourse(arrangementId)
    if (!existing) throw new Error(`课程不存在: ${arrangementId}`)

    const semester = this.getSemester(existing.semesterId)
    if (!semester?.config) throw new Error('学期尚未完成基础配置')

    const issues = validateArrangement(semester.config, draft)
    if (issues.length > 0) {
      throw new Error(`课程安排校验未通过：${issues.map((i) => i.code).join(', ')}`)
    }

    const normalizedWeeks = Array.from(new Set(draft.weeks)).sort((a, b) => a - b)
    const updated = this.db.transaction(() => {
      this.db.run(
        `
        UPDATE courses
        SET name = ?, teacher = ?, location = ?, day_of_week = ?, start_section = ?, end_section = ?
        WHERE id = ?
        `,
        [
          draft.name.trim(),
          draft.teacher?.trim() || null,
          draft.location?.trim() || null,
          draft.dayOfWeek,
          draft.startSection,
          draft.endSection,
          arrangementId,
        ],
      )
      this.db.run('DELETE FROM course_weeks WHERE course_id = ?', [arrangementId])
      for (const week of normalizedWeeks) {
        this.db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [
          arrangementId,
          week,
        ])
      }
      const course = this.getCourse(arrangementId)
      if (!course) throw new Error('更新课程后回读失败')
      return course
    })

    this.changeBus.emitChange('course', existing.semesterId)
    return updated
  }

  deleteCourse(arrangementId: number): void {
    const existing = this.getCourse(arrangementId)
    if (!existing) {
      throw new Error(`课程不存在: ${arrangementId}`)
    }
    this.db.run('DELETE FROM courses WHERE id = ?', [arrangementId])
    this.changeBus.emitChange('course', existing.semesterId)
  }

  checkConflicts(
    semesterId: number,
    draft: ArrangementDraft,
    excludingArrangementId?: number | null,
  ): CourseArrangement[] {
    const existing = this.listSemesterCourses(semesterId)
    return findConflicts(draft, existing, excludingArrangementId)
  }

  // ==================== 调休覆盖 ====================

  listOverrides(semesterId: number): ScheduleOverride[] {
    const rows = this.db.all<OverrideRow>(
      `
      SELECT
        id, semester_id, override_type, target_course_id, target_week,
        source_date, mapped_date, override_location, override_start_section,
        override_end_section, reason, created_at
      FROM schedule_overrides
      WHERE semester_id = ?
      ORDER BY created_at DESC, id DESC
      `,
      [semesterId],
    )
    return rows.map((row) => this.mapOverrideRow(row))
  }

  /**
   * 按主键单行回读调休覆盖规则。
   * 不依赖 `lastInsertRowid`：sql.js 回退引擎下该值可能对非 INSERT 语句保持陈旧。
   */
  getOverride(overrideId: number): ScheduleOverride | null {
    const row = this.db.get<OverrideRow>(
      `
      SELECT
        id, semester_id, override_type, target_course_id, target_week,
        source_date, mapped_date, override_location, override_start_section,
        override_end_section, reason, created_at
      FROM schedule_overrides
      WHERE id = ?
      `,
      [overrideId],
    )
    return row ? this.mapOverrideRow(row) : null
  }

  private mapOverrideRow(row: OverrideRow): ScheduleOverride {
    return {
      id: Number(row.id),
      semesterId: Number(row.semester_id),
      type: row.override_type as ScheduleOverrideType,
      targetCourseId: row.target_course_id !== null ? Number(row.target_course_id) : null,
      targetWeek: row.target_week !== null ? Number(row.target_week) : null,
      sourceDate: row.source_date,
      mappedDate: row.mapped_date,
      overrideLocation: row.override_location,
      overrideStartSection:
        row.override_start_section !== null ? Number(row.override_start_section) : null,
      overrideEndSection:
        row.override_end_section !== null ? Number(row.override_end_section) : null,
      reason: row.reason,
      createdAt: Number(row.created_at),
    }
  }

  createOverride(draft: ScheduleOverrideDraft): ScheduleOverride {
    const now = Date.now()
    const insert = this.db.run(
      `
      INSERT INTO schedule_overrides (
        semester_id, override_type, target_course_id, target_week,
        source_date, mapped_date, override_location, override_start_section,
        override_end_section, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        draft.semesterId,
        draft.type,
        draft.targetCourseId ?? null,
        draft.targetWeek ?? null,
        draft.sourceDate ?? null,
        draft.mappedDate ?? null,
        draft.overrideLocation?.trim() || null,
        draft.overrideStartSection ?? null,
        draft.overrideEndSection ?? null,
        draft.reason?.trim() || null,
        now,
      ],
    )
    this.changeBus.emitChange('override', draft.semesterId)
    const created = this.getOverride(Number(insert.lastInsertRowid))
    if (!created) throw new Error('创建调休覆盖规则失败')
    return created
  }

  deleteOverride(overrideId: number): void {
    const row = this.db.get<{ semester_id: number }>(
      'SELECT semester_id FROM schedule_overrides WHERE id = ?',
      [overrideId],
    )
    if (!row) return
    this.db.run('DELETE FROM schedule_overrides WHERE id = ?', [overrideId])
    this.changeBus.emitChange('override', Number(row.semester_id))
  }

  // ==================== 课程笔记与唯一自定义配色源 ====================

  listCourseNotes(semesterId: number): CourseNote[] {
    const rows = this.db.all<CourseNoteRow>(
      `
      SELECT id, semester_id, course_name, note_text, custom_color_index, updated_at
      FROM course_notes
      WHERE semester_id = ?
      ORDER BY updated_at DESC, id ASC
      `,
      [semesterId],
    )
    return rows.map((row) => ({
      id: Number(row.id),
      semesterId: Number(row.semester_id),
      courseName: row.course_name,
      noteText: row.note_text,
      customColorIndex:
        row.custom_color_index !== null ? Number(row.custom_color_index) : null,
      updatedAt: Number(row.updated_at),
    }))
  }

  getCourseNote(semesterId: number, courseName: string): CourseNote | null {
    const row = this.db.get<CourseNoteRow>(
      `
      SELECT id, semester_id, course_name, note_text, custom_color_index, updated_at
      FROM course_notes
      WHERE semester_id = ? AND course_name = ?
      `,
      [semesterId, courseName.trim()],
    )
    if (!row) return null
    return {
      id: Number(row.id),
      semesterId: Number(row.semester_id),
      courseName: row.course_name,
      noteText: row.note_text,
      customColorIndex:
        row.custom_color_index !== null ? Number(row.custom_color_index) : null,
      updatedAt: Number(row.updated_at),
    }
  }

  saveCourseNote(
    semesterId: number,
    courseName: string,
    noteText: string,
    customColorIndex?: number | null,
  ): CourseNote | null {
    const normalizedName = courseName.trim()
    if (!normalizedName) {
      throw new Error('课程名称不能为空')
    }
    const existing = this.getCourseNote(semesterId, normalizedName)
    const effectiveColor =
      customColorIndex !== undefined
        ? customColorIndex === null
          ? null
          : Math.max(0, Math.min(7, Math.trunc(customColorIndex)))
        : (existing?.customColorIndex ?? null)
    const trimmedNote = noteText.trim()

    if (trimmedNote.length === 0 && effectiveColor === null) {
      this.db.run('DELETE FROM course_notes WHERE semester_id = ? AND course_name = ?', [
        semesterId,
        normalizedName,
      ])
      this.changeBus.emitChange('note', semesterId)
      return null
    }

    const now = Date.now()
    this.db.run(
      `
      INSERT INTO course_notes (semester_id, course_name, note_text, custom_color_index, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(semester_id, course_name) DO UPDATE SET
        note_text = excluded.note_text,
        custom_color_index = excluded.custom_color_index,
        updated_at = excluded.updated_at
      `,
      [semesterId, normalizedName, trimmedNote, effectiveColor, now],
    )
    this.changeBus.emitChange('note', semesterId)
    return this.getCourseNote(semesterId, normalizedName)
  }

  // ==================== 课程待办与校园待办 ====================

  listCourseTasksForSemester(semesterId: number, unfinishedOnly = false): CourseTask[] {
    const sql = unfinishedOnly
      ? `
        SELECT t.id, t.course_id, t.title, t.content, t.deadline_epoch_millis, t.type, t.is_completed, t.created_at
        FROM course_tasks t
        INNER JOIN courses c ON c.id = t.course_id
        WHERE c.semester_id = ? AND t.is_completed = 0
        ORDER BY t.deadline_epoch_millis ASC, t.id ASC
      `
      : `
        SELECT t.id, t.course_id, t.title, t.content, t.deadline_epoch_millis, t.type, t.is_completed, t.created_at
        FROM course_tasks t
        INNER JOIN courses c ON c.id = t.course_id
        WHERE c.semester_id = ?
        ORDER BY t.is_completed ASC, t.deadline_epoch_millis ASC, t.id ASC
      `
    return this.db.all<CourseTaskRow>(sql, [semesterId]).map((row) => this.mapCourseTaskRow(row))
  }

  listCourseTasksForCourse(courseId: number): CourseTask[] {
    return this.db
      .all<CourseTaskRow>(
        `
        SELECT id, course_id, title, content, deadline_epoch_millis, type, is_completed, created_at
        FROM course_tasks
        WHERE course_id = ?
        ORDER BY is_completed ASC, deadline_epoch_millis ASC, id ASC
        `,
        [courseId],
      )
      .map((row) => this.mapCourseTaskRow(row))
  }

  createCourseTask(draft: CourseTaskDraft): CourseTask {
    const course = this.getCourse(draft.courseId)
    if (!course) throw new Error(`课程不存在: ${draft.courseId}`)
    const now = Date.now()
    const insert = this.db.run(
      `
      INSERT INTO course_tasks (
        course_id, title, content, deadline_epoch_millis, type, is_completed, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?)
      `,
      [
        draft.courseId,
        draft.title.trim(),
        draft.content?.trim() || null,
        draft.deadlineEpochMillis,
        draft.type,
        now,
      ],
    )
    this.changeBus.emitChange('task', course.semesterId)
    const row = this.db.get<CourseTaskRow>(
      'SELECT id, course_id, title, content, deadline_epoch_millis, type, is_completed, created_at FROM course_tasks WHERE id = ?',
      [insert.lastInsertRowid],
    )
    if (!row) throw new Error('创建课程待办后回读失败')
    return this.mapCourseTaskRow(row)
  }

  toggleCourseTask(taskId: number, isCompleted: boolean): void {
    const meta = this.db.get<{ semester_id: number }>(
      `
      SELECT c.semester_id
      FROM course_tasks t
      INNER JOIN courses c ON c.id = t.course_id
      WHERE t.id = ?
      `,
      [taskId],
    )
    if (!meta) return
    this.db.run('UPDATE course_tasks SET is_completed = ? WHERE id = ?', [
      isCompleted ? 1 : 0,
      taskId,
    ])
    this.changeBus.emitChange('task', Number(meta.semester_id))
  }

  deleteCourseTask(taskId: number): void {
    const meta = this.db.get<{ semester_id: number }>(
      `
      SELECT c.semester_id
      FROM course_tasks t
      INNER JOIN courses c ON c.id = t.course_id
      WHERE t.id = ?
      `,
      [taskId],
    )
    if (!meta) return
    this.db.run('DELETE FROM course_tasks WHERE id = ?', [taskId])
    this.changeBus.emitChange('task', Number(meta.semester_id))
  }

  listCampusTasks(semesterId: number): CampusTask[] {
    return this.db
      .all<CampusTaskRow>(
        `
        SELECT id, semester_id, title, content, deadline_epoch_millis, type, is_completed, created_at
        FROM campus_tasks
        WHERE semester_id = ?
        ORDER BY is_completed ASC, deadline_epoch_millis ASC, id ASC
        `,
        [semesterId],
      )
      .map((row) => this.mapCampusTaskRow(row))
  }

  /** 按主键单行回读校园待办，理由同 `getOverride`。 */
  getCampusTask(taskId: number): CampusTask | null {
    const row = this.db.get<CampusTaskRow>(
      `
      SELECT id, semester_id, title, content, deadline_epoch_millis, type, is_completed, created_at
      FROM campus_tasks
      WHERE id = ?
      `,
      [taskId],
    )
    return row ? this.mapCampusTaskRow(row) : null
  }

  private mapCampusTaskRow(row: CampusTaskRow): CampusTask {
    return {
      id: Number(row.id),
      semesterId: Number(row.semester_id),
      title: row.title,
      content: row.content,
      deadlineEpochMillis: Number(row.deadline_epoch_millis),
      type: row.type as CourseTaskType,
      isCompleted: Number(row.is_completed) === 1,
      createdAt: Number(row.created_at),
    }
  }

  createCampusTask(draft: CampusTaskDraft): CampusTask {
    const now = Date.now()
    const insert = this.db.run(
      `
      INSERT INTO campus_tasks (
        semester_id, title, content, deadline_epoch_millis, type, is_completed, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?)
      `,
      [
        draft.semesterId,
        draft.title.trim(),
        draft.content?.trim() || null,
        draft.deadlineEpochMillis,
        draft.type,
        now,
      ],
    )
    this.changeBus.emitChange('task', draft.semesterId)
    const created = this.getCampusTask(Number(insert.lastInsertRowid))
    if (!created) throw new Error('创建校园待办后回读失败')
    return created
  }

  toggleCampusTask(taskId: number, isCompleted: boolean): void {
    const row = this.db.get<{ semester_id: number }>(
      'SELECT semester_id FROM campus_tasks WHERE id = ?',
      [taskId],
    )
    if (!row) return
    this.db.run('UPDATE campus_tasks SET is_completed = ? WHERE id = ?', [
      isCompleted ? 1 : 0,
      taskId,
    ])
    this.changeBus.emitChange('task', Number(row.semester_id))
  }

  deleteCampusTask(taskId: number): void {
    const row = this.db.get<{ semester_id: number }>(
      'SELECT semester_id FROM campus_tasks WHERE id = ?',
      [taskId],
    )
    if (!row) return
    this.db.run('DELETE FROM campus_tasks WHERE id = ?', [taskId])
    this.changeBus.emitChange('task', Number(row.semester_id))
  }

  // ==================== JSON 备份导入导出（formatVersion=1 互通） ====================

  exportSemesterBackupJson(semesterId: number): string {
    const semester = this.getSemester(semesterId)
    if (!semester) throw new Error(`学期不存在: ${semesterId}`)
    const courses = this.listSemesterCourses(semesterId)
    return serializeSemesterBackup(semester, courses)
  }

  importSemesterBackupJson(rawJson: string, activate = true): { semester: Semester; importedCount: number } {
    const snapshot = parseSemesterBackup(rawJson)
    const sectionTimes =
      snapshot.semester.sectionTimes && snapshot.semester.sectionTimes.length > 0
        ? snapshot.semester.sectionTimes
        : [...FJNU_DEFAULT_SECTION_TIMES]
    const totalSections = snapshot.semester.totalSections ?? FJNU_DEFAULT_TOTAL_SECTIONS
    const totalWeeks = snapshot.semester.totalWeeks ?? FJNU_DEFAULT_TOTAL_WEEKS
    const firstWeekMonday = snapshot.semester.firstWeekMonday ?? '2026-09-07'

    const configDraft: SemesterConfigDraft = {
      displayName: snapshot.semester.displayName,
      firstWeekMonday,
      totalWeeks,
      totalSections,
      sectionTimes: sectionTimes.slice(0, totalSections),
    }

    const validationConfig: SemesterConfig = {
      ...configDraft,
      revision: 1,
    }
    const issues: string[] = []
    snapshot.arrangements.forEach((item, index) => {
      const found = validateArrangement(validationConfig, item)
      if (found.length > 0) {
        issues.push(
          `第 ${index + 1} 条（${item.name?.trim() || '未命名'}）：${found.map((i) => i.code).join(', ')}`,
        )
      }
    })
    if (issues.length > 0) {
      throw new Error(`备份文件校验未通过：${issues.join('；')}`)
    }

    const result = this.db.transaction(() => {
      const insert = this.db.run('INSERT INTO semesters (display_name) VALUES (?)', [
        configDraft.displayName.trim(),
      ])
      const semesterId = insert.lastInsertRowid

      this.db.run(
        `
        INSERT INTO semester_configs (semester_id, first_week_monday, total_weeks, total_sections, revision)
        VALUES (?, ?, ?, ?, 1)
        `,
        [semesterId, configDraft.firstWeekMonday, configDraft.totalWeeks, configDraft.totalSections],
      )
      this.replaceSectionTimes(semesterId, configDraft.sectionTimes)

      let importedCount = 0
      for (const item of snapshot.arrangements) {
        const courseInsert = this.db.run(
          `
          INSERT INTO courses (
            name, teacher, location, day_of_week, start_section, end_section,
            semester_id, origin_type, source_entry_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            item.name.trim(),
            item.teacher?.trim() || null,
            item.location?.trim() || null,
            item.dayOfWeek,
            item.startSection,
            item.endSection,
            semesterId,
            item.origin.type,
            item.origin.type === 'SCHOOL_IMPORT' ? (item.origin.sourceEntryId ?? null) : null,
          ],
        )
        const courseId = courseInsert.lastInsertRowid
        const uniqueWeeks = Array.from(new Set(item.weeks)).sort((a, b) => a - b)
        for (const week of uniqueWeeks) {
          this.db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, week])
        }
        importedCount += 1
      }

      if (activate || this.getActiveSemesterId() === null) {
        this.db.run('UPDATE app_settings SET active_semester_id = ? WHERE id = 0', [semesterId])
      }

      const semester = this.getSemester(semesterId)
      if (!semester) throw new Error('导入备份后回读学期失败')
      return { semester, importedCount }
    })

    this.changeBus.emitChange('import', result.semester.id)
    return result
  }

  // ==================== 内部辅助方法 ====================

  /**
   * 批量读取多个学期的作息时间，避免逐学期查询造成的 N+1。
   * 返回的 Map 只包含确实有作息记录的学期。
   */
  private loadSectionTimes(semesterIds: number[]): Map<number, SectionTime[]> {
    const result = new Map<number, SectionTime[]>()
    if (semesterIds.length === 0) return result
    const placeholders = semesterIds.map(() => '?').join(', ')
    const rows = this.db.all<SectionTimeRow & { semester_id: number }>(
      `
      SELECT semester_id, section, start_minute, end_minute
      FROM section_times
      WHERE semester_id IN (${placeholders})
      ORDER BY semester_id ASC, section ASC
      `,
      semesterIds,
    )
    for (const row of rows) {
      const semesterId = Number(row.semester_id)
      const list = result.get(semesterId)
      const time: SectionTime = {
        section: Number(row.section),
        start: formatMinutesToTimeHm(Number(row.start_minute)),
        end: formatMinutesToTimeHm(Number(row.end_minute)),
      }
      if (list) {
        list.push(time)
      } else {
        result.set(semesterId, [time])
      }
    }
    return result
  }

  private hydrateSemester(row: SemesterRow, preloadedTimes?: SectionTime[]): Semester {
    const id = Number(row.id)
    if (
      row.first_week_monday === null ||
      row.total_weeks === null ||
      row.total_sections === null
    ) {
      return {
        id,
        displayName: row.display_name,
        config: null,
      }
    }

    const sectionTimes = preloadedTimes ?? this.loadSectionTimes([id]).get(id) ?? []

    const config: SemesterConfig = {
      firstWeekMonday: row.first_week_monday,
      totalWeeks: Number(row.total_weeks),
      totalSections: Number(row.total_sections),
      sectionTimes,
      revision: Number(row.revision ?? 1),
    }

    return {
      id,
      displayName: row.display_name,
      config,
    }
  }

  private replaceSectionTimes(semesterId: number, sectionTimes: readonly SectionTime[]): void {
    this.db.run('DELETE FROM section_times WHERE semester_id = ?', [semesterId])
    for (const item of sectionTimes) {
      const startMin = parseTimeHmToMinutes(item.start)
      const endMin = parseTimeHmToMinutes(item.end)
      if (startMin === null || endMin === null) {
        throw new Error(`非法节次时间格式: 第 ${item.section} 节`)
      }
      this.db.run(
        'INSERT INTO section_times (semester_id, section, start_minute, end_minute) VALUES (?, ?, ?, ?)',
        [semesterId, item.section, startMin, endMin],
      )
    }
  }

  private mapCourseRow(row: CourseRow, weeks: number[]): CourseArrangement {
    return {
      id: Number(row.id),
      semesterId: Number(row.semester_id),
      name: row.name,
      teacher: row.teacher,
      location: row.location,
      dayOfWeek: Number(row.day_of_week),
      startSection: Number(row.start_section),
      endSection: Number(row.end_section),
      weeks,
      originType: (row.origin_type as CourseOriginType) || 'MANUAL',
      importBatchId: row.import_batch_id,
      sourceEntryId: row.source_entry_id,
    }
  }

  private mapCourseTaskRow(row: CourseTaskRow): CourseTask {
    return {
      id: Number(row.id),
      courseId: Number(row.course_id),
      title: row.title,
      content: row.content,
      deadlineEpochMillis: Number(row.deadline_epoch_millis),
      type: row.type as CourseTaskType,
      isCompleted: Number(row.is_completed) === 1,
      createdAt: Number(row.created_at),
    }
  }
}
