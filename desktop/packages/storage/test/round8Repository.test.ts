import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SemesterConfigDraft } from '@fjnu-schedule/core'
import { DesktopDatabase } from '../src/db/database.js'
import { ScheduleChangeBus } from '../src/bus/scheduleChangeBus.js'
import { ScheduleRepository } from '../src/repo/scheduleRepository.js'

const createdDirs: string[] = []
const openDatabases: DesktopDatabase[] = []

afterEach(async () => {
  for (const db of openDatabases.splice(0)) {
    await db.close()
  }
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function createRepository(): Promise<{
  db: DesktopDatabase
  repository: ScheduleRepository
}> {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-round8-'))
  createdDirs.push(dir)
  const db = await DesktopDatabase.open(join(dir, 'schedule.sqlite'), { preferEngine: 'sql.js' })
  openDatabases.push(db)
  const bus = new ScheduleChangeBus()
  return { db, repository: new ScheduleRepository(db, bus) }
}

function buildConfig(displayName: string, weeks = 20): SemesterConfigDraft {
  return {
    displayName,
    firstWeekMonday: '2026-09-07',
    totalWeeks: weeks,
    totalSections: 12,
    sectionTimes: Array.from({ length: 12 }, (_, index) => ({
      section: index + 1,
      start: `${String(8 + index).padStart(2, '0')}:00`,
      end: `${String(8 + index).padStart(2, '0')}:45`,
    })),
  }
}

describe('第 8 轮：仓储查询与写入语义', () => {
  it('listSemesters 一次性取回各学期作息，配置完整', async () => {
    const { repository } = await createRepository()
    const first = repository.createSemester(buildConfig('2026-2027-1'))
    const second = repository.createSemester(buildConfig('2025-2026-2'))

    const semesters = repository.listSemesters()
    expect(semesters.map((s) => s.id)).toEqual([second.id, first.id])
    for (const semester of semesters) {
      expect(semester.config?.sectionTimes).toHaveLength(12)
      expect(semester.config?.sectionTimes[0]).toEqual({ section: 1, start: '08:00', end: '08:45' })
      expect(semester.config?.sectionTimes[11]).toEqual({ section: 12, start: '19:00', end: '19:45' })
    }
  })

  it('创建调休规则与校园待办后按主键单行回读', async () => {
    const { repository } = await createRepository()
    const semester = repository.createSemester(buildConfig('2026-2027-1'))

    const override = repository.createOverride({
      semesterId: semester.id,
      type: 'CANCEL_COURSE',
      targetWeek: 3,
      sourceDate: '2026-09-21',
      reason: '国庆调休',
    })
    expect(override.id).toBeGreaterThan(0)
    expect(repository.getOverride(override.id)?.reason).toBe('国庆调休')
    expect(repository.getOverride(999_999)).toBeNull()

    const task = repository.createCampusTask({
      semesterId: semester.id,
      title: '交实验报告',
      content: '第 8 周前',
      deadlineEpochMillis: Date.parse('2026-10-20T00:00:00+08:00'),
      type: 'HOMEWORK',
    })
    expect(task.id).toBeGreaterThan(0)
    expect(repository.getCampusTask(task.id)?.title).toBe('交实验报告')
    expect(repository.getCampusTask(999_999)).toBeNull()
  })

  it('重复保存同一课程笔记按 UPSERT 处理，不抛唯一约束错误', async () => {
    const { repository } = await createRepository()
    const semester = repository.createSemester(buildConfig('2026-2027-1'))

    const first = repository.saveCourseNote(semester.id, '高等数学', '带习题册', 3)
    const second = repository.saveCourseNote(semester.id, '高等数学', '带习题册和计算器')
    const third = repository.saveCourseNote(semester.id, '高等数学', '带习题册和计算器', 5)

    expect(first?.id).toBe(second?.id)
    expect(second?.noteText).toBe('带习题册和计算器')
    expect(second?.customColorIndex).toBe(3)
    expect(third?.customColorIndex).toBe(5)
    expect(repository.listCourseNotes(semester.id)).toHaveLength(1)
  })

  it('备份导入复用课程校验，越界周次在写库前被拒绝', async () => {
    const { repository } = await createRepository()
    const backup = JSON.stringify({
      formatVersion: 1,
      exportedAt: '2026-12-08T00:00:00.000Z',
      semester: {
        displayName: '2026-2027-1',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: buildConfig('x').sectionTimes,
      },
      arrangements: [
        {
          name: '操作系统',
          teacher: '王老师',
          location: '知明1-101',
          dayOfWeek: 1,
          startSection: 1,
          endSection: 2,
          weeks: [21],
          origin: { type: 'MANUAL' },
        },
      ],
    })

    expect(() => repository.importSemesterBackupJson(backup, false)).toThrow(/备份文件校验未通过/)
    expect(repository.listSemesters()).toHaveLength(0)
  })

  it('备份导入保留原始来源类型（SCHOOL_IMPORT 不再被改写成 MANUAL）', async () => {
    const { repository } = await createRepository()
    const backup = JSON.stringify({
      formatVersion: 1,
      exportedAt: '2026-12-08T00:00:00.000Z',
      semester: {
        displayName: '2026-2027-1',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: buildConfig('x').sectionTimes,
      },
      arrangements: [
        {
          name: '操作系统',
          teacher: '王老师',
          location: '知明1-101',
          dayOfWeek: 1,
          startSection: 1,
          endSection: 2,
          weeks: [1, 2, 3],
          origin: {
            type: 'SCHOOL_IMPORT',
            schoolId: 'fjnu',
            sourceId: 'zhengfang',
            sourceTermId: '2026-2027-1',
            sourceEntryId: 'entry-1',
          },
        },
      ],
    })

    const imported = repository.importSemesterBackupJson(backup, false)
    expect(imported.importedCount).toBe(1)
    const courses = repository.listSemesterCourses(imported.semester.id)
    expect(courses[0]?.originType).toBe('SCHOOL_IMPORT')
    expect(courses[0]?.sourceEntryId).toBe('entry-1')
  })
})
