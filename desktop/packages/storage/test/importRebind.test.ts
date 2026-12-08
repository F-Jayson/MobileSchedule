import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ParsedZhengfangSchedule } from '@fjnu-schedule/core'
import { DesktopDatabase } from '../src/db/database.js'
import { ScheduleChangeBus } from '../src/bus/scheduleChangeBus.js'
import { ImportCoordinator } from '../src/repo/importCoordinator.js'
import { ScheduleRepository } from '../src/repo/scheduleRepository.js'

const createdDirs: string[] = []

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const SECTION_TIMES = Array.from({ length: 12 }, (_, index) => ({
  section: index + 1,
  start: `${String(8 + index).padStart(2, '0')}:00`,
  end: `${String(8 + index).padStart(2, '0')}:45`,
}))

function buildParsed(courseName: string): ParsedZhengfangSchedule {
  return {
    scope: { schoolId: 'fjnu', sourceId: 'zhengfang', sourceTermId: '2026-2027-1' },
    sourceTermLabel: '2026-2027 学年第 1 学期',
    reportedRowCount: 1,
    candidates: [
      {
        rowIndex: 0,
        sourceEntryId: `${courseName}-entry`,
        draft: {
          name: courseName,
          teacher: '王老师',
          location: '知明1-101',
          dayOfWeek: 1,
          startSection: 1,
          endSection: 2,
          weeks: [1, 2, 3],
        },
      },
    ],
    diagnostics: [],
  }
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-rebind-'))
  createdDirs.push(dir)
  const db = await DesktopDatabase.open(join(dir, 'schedule.sqlite'), { preferEngine: 'sql.js' })
  const changeBus = new ScheduleChangeBus()
  const repository = new ScheduleRepository(db, changeBus)
  const coordinator = new ImportCoordinator(db, repository, changeBus)
  return { db, repository, coordinator }
}

describe('ImportCoordinator · 换绑学期', () => {
  it('把同一教务学期改绑到新本地学期时按依赖顺序清理旧数据，不触发外键 RESTRICT', async () => {
    const { db, repository, coordinator } = await setup()

    const first = repository.createSemester({
      displayName: '2026-2027 学年第 1 学期',
      firstWeekMonday: '2026-09-07',
      totalWeeks: 20,
      totalSections: 12,
      sectionTimes: SECTION_TIMES,
    })
    const second = repository.createSemester(
      {
        displayName: '2026-2027 学年第 1 学期（重导）',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: SECTION_TIMES,
      },
      false,
    )

    const firstPreview = coordinator.preparePreview(first.id, buildParsed('数据结构'))
    const firstReceipt = coordinator.commitPreview(firstPreview.previewId)
    expect(firstReceipt.savedCount).toBe(1)
    expect(repository.listSemesterCourses(first.id)).toHaveLength(1)

    // 同一 scope 改绑到第二个学期：旧学期的批次以外键 RESTRICT 引用绑定行，
    // 若先删绑定会直接抛 FOREIGN KEY constraint failed。
    const secondPreview = coordinator.preparePreview(second.id, buildParsed('操作系统'))
    const secondReceipt = coordinator.commitPreview(secondPreview.previewId)

    expect(secondReceipt.reboundFromSemesterId).toBe(first.id)
    expect(secondReceipt.reboundClearedCourseCount).toBe(1)
    expect(secondReceipt.savedCount).toBe(1)

    // 旧学期的同源课程随旧批次清理，新学期的课程正常写入
    expect(repository.listSemesterCourses(first.id)).toHaveLength(0)
    expect(repository.listSemesterCourses(second.id).map((course) => course.name)).toEqual([
      '操作系统',
    ])

    // 绑定行只剩一条，且指向新学期
    const bindings = db.all<{ semester_id: number }>('SELECT semester_id FROM source_bindings')
    expect(bindings.map((row) => Number(row.semester_id))).toEqual([second.id])

    db.close()
  })

  it('改绑时保留旧学期的手动课程', async () => {
    const { db, repository, coordinator } = await setup()

    const first = repository.createSemester({
      displayName: '2026-2027 学年第 1 学期',
      firstWeekMonday: '2026-09-07',
      totalWeeks: 20,
      totalSections: 12,
      sectionTimes: SECTION_TIMES,
    })
    const second = repository.createSemester(
      {
        displayName: '2026-2027 学年第 1 学期（重导）',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: SECTION_TIMES,
      },
      false,
    )

    const preview = coordinator.preparePreview(first.id, buildParsed('数据结构'))
    coordinator.commitPreview(preview.previewId)

    repository.createCourse(first.id, {
      name: '手动自习',
      teacher: null,
      location: null,
      dayOfWeek: 3,
      startSection: 5,
      endSection: 6,
      weeks: [1, 2],
    })

    const rebindPreview = coordinator.preparePreview(second.id, buildParsed('操作系统'))
    coordinator.commitPreview(rebindPreview.previewId)

    // 只清理旧学期中属于该来源批次的课程，手动课程不受影响
    expect(repository.listSemesterCourses(first.id).map((course) => course.name)).toEqual([
      '手动自习',
    ])

    db.close()
  })
})
