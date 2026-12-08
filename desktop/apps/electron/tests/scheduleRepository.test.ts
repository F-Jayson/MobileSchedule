import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FJNU_DEFAULT_SECTION_TIMES } from '@fjnu-schedule/core'
import { DesktopDatabase, type SqliteEngine } from '../src/main/db/database.js'
import { ScheduleChangeBus } from '../src/main/bus/scheduleChangeBus.js'
import { ScheduleRepository } from '../src/main/repo/scheduleRepository.js'
import { EffectiveScheduleService } from '../src/main/services/effectiveScheduleService.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

const engines: SqliteEngine[] = ['better-sqlite3', 'sql.js']

describe.each(engines)('ScheduleRepository & EffectiveScheduleService (%s)', (engine) => {
  it('creates all 12 domain tables and runs full semester, course, override, note, task, and backup flows', async () => {
    const dir = mkdtempSync(join(tmpdir(), `fjnu-repo-${engine}-`))
    tempDirs.push(dir)
    const dbPath = join(dir, 'schedule.db')
    const db = await DesktopDatabase.open(dbPath, { preferEngine: engine })
    const bus = new ScheduleChangeBus()
    const events: string[] = []
    const unsub = bus.subscribe((ev) => events.push(ev.topic))
    const repo = new ScheduleRepository(db, bus)
    const effective = new EffectiveScheduleService(repo)

    try {
      // 1. 验证全部 12 张业务表均已创建
      const tables = db
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((r) => r.name)
      for (const expectedTable of [
        'semesters',
        'semester_configs',
        'section_times',
        'source_bindings',
        'import_batches',
        'app_settings',
        'courses',
        'course_weeks',
        'course_tasks',
        'course_notes',
        'schedule_overrides',
        'campus_tasks',
      ]) {
        expect(tables).toContain(expectedTable)
      }

      // 2. 创建学期并校验乐观锁 revision
      const sem1 = repo.createSemester({
        displayName: '2026-2027 学年第 1 学期',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
      })
      expect(repo.getActiveSemester()?.id).toBe(sem1.id)
      expect(sem1.config?.revision).toBe(1)

      const updatedSem1 = repo.saveSemesterConfig(sem1.id, 1, {
        displayName: '2026秋（已更新）',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 18,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
      })
      expect(updatedSem1.config?.revision).toBe(2)
      expect(() =>
        repo.saveSemesterConfig(sem1.id, 1, {
          displayName: '过期更新',
          firstWeekMonday: '2026-09-07',
          totalWeeks: 18,
          totalSections: 12,
          sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        }),
      ).toThrow('版本冲突')

      // 3. 课程 CRUD + 冲突检测
      const math = repo.createCourse(sem1.id, {
        name: '高等数学',
        teacher: '陈老师',
        location: '笃行1-101',
        dayOfWeek: 1,
        startSection: 1,
        endSection: 2,
        weeks: [1, 2, 3, 4],
      })
      const conflicts = repo.checkConflicts(sem1.id, {
        name: '冲突测试',
        dayOfWeek: 1,
        startSection: 2,
        endSection: 3,
        weeks: [2],
      })
      expect(conflicts.map((c) => c.id)).toEqual([math.id])

      // 4. 课程笔记与唯一自定义配色源
      const savedNote = repo.saveCourseNote(sem1.id, '高等数学', '记得带习题册', 3)
      expect(savedNote?.customColorIndex).toBe(3)
      expect(savedNote?.noteText).toBe('记得带习题册')

      // 5. 课程待办与校园待办
      const task = repo.createCourseTask({
        courseId: math.id,
        title: '第一章课后作业',
        deadlineEpochMillis: Date.now() + 86_400_000,
        type: 'HOMEWORK',
      })
      const campusTask = repo.createCampusTask({
        semesterId: sem1.id,
        title: '四六级报名',
        deadlineEpochMillis: Date.now() + 172_800_000,
        type: 'CUSTOM',
      })
      expect(repo.listCourseTasksForSemester(sem1.id, true)).toHaveLength(1)
      expect(repo.listCampusTasks(sem1.id)).toHaveLength(1)

      // 6. 调休覆盖在 EffectiveScheduleService（周/今日/挂件）三端一致生效
      const bundleBefore = effective.getActiveWeek(1, '2026-09-07')
      expect(bundleBefore?.schedule.arrangements).toHaveLength(1)
      expect(bundleBefore?.unfinishedTaskCounts[math.id]).toBe(1)
      expect(bundleBefore?.courseNotes[0]?.customColorIndex).toBe(3)

      const cancelOverride = repo.createOverride({
        semesterId: sem1.id,
        type: 'CANCEL_COURSE',
        targetCourseId: math.id,
        targetWeek: 1,
        reason: '第1周临时停课',
      })

      const bundleAfter = effective.getActiveWeek(1, '2026-09-07')
      expect(bundleAfter?.schedule.arrangements).toHaveLength(0)

      const todayAfter = effective.getTodaySchedule('2026-09-07', '08:30')
      expect(todayAfter.kind).toBe('ready')
      if (todayAfter.kind === 'ready') {
        expect(todayAfter.courses).toHaveLength(0)
      }

      const widgetAfter = effective.getWidgetSchedule('2026-09-07', '08:30')
      expect(widgetAfter.kind).toBe('all_completed')

      repo.deleteOverride(cancelOverride.id)
      repo.toggleCourseTask(task.id, true)
      repo.toggleCampusTask(campusTask.id, true)
      expect(repo.listCourseTasksForSemester(sem1.id, true)).toHaveLength(0)

      // 7. JSON 备份导出与重导入闭环
      const backupJson = repo.exportSemesterBackupJson(sem1.id)
      const imported = repo.importSemesterBackupJson(backupJson, false)
      expect(imported.importedCount).toBe(1)
      expect(repo.listSemesters()).toHaveLength(2)

      // 8. 事务回滚保护：异常不会残留脏数据
      expect(() => {
        db.transaction(() => {
          db.run('INSERT INTO semesters (display_name) VALUES (?)', ['不应提交的脏学期'])
          throw new Error('simulated rollback')
        })
      }).toThrow('simulated rollback')
      expect(repo.listSemesters()).toHaveLength(2)

      // 9. 事件总线核验
      expect(events).toContain('semester')
      expect(events).toContain('course')
      expect(events).toContain('note')
      expect(events).toContain('task')
      expect(events).toContain('override')
      expect(events).toContain('import')
    } finally {
      unsub()
      db.close()
    }
  })
})
