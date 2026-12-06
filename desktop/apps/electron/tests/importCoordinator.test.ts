import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FJNU_DEFAULT_SECTION_TIMES, parseZhengfangKbListResponse } from '@fjnu-schedule/core'
import { DesktopDatabase, type SqliteEngine } from '../src/main/db/database.js'
import { ScheduleChangeBus } from '../src/main/bus/scheduleChangeBus.js'
import { ScheduleRepository } from '../src/main/repo/scheduleRepository.js'
import { ImportCoordinator } from '../src/main/repo/importCoordinator.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe.each<SqliteEngine>(['better-sqlite3', 'sql.js'])('ImportCoordinator (%s)', (engine) => {
  it('commits school imports non-destructively while preserving manual courses', async () => {
    const dir = mkdtempSync(join(tmpdir(), `fjnu-import-${engine}-`))
    tempDirs.push(dir)
    const db = await DesktopDatabase.open(join(dir, 'import.db'), { preferEngine: engine })
    const bus = new ScheduleChangeBus()
    const repo = new ScheduleRepository(db, bus)
    const coordinator = new ImportCoordinator(db, repo, bus)

    try {
      const sem = repo.createSemester({
        displayName: '2026秋',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
      })

      // 预先添加 1 门手动课程
      repo.createCourse(sem.id, {
        name: '自习辅导课',
        dayOfWeek: 5,
        startSection: 9,
        endSection: 10,
        weeks: [1, 2, 3],
      })

      // 首次导入 2 门教务课程
      const firstParsed = parseZhengfangKbListResponse(
        JSON.stringify({
          xsxx: { XNM: '2026', XQM: '3', XNMC: '2026-2027', XQMMC: '1' },
          kbList: [
            { kcmc: '高等数学', xm: '陈老师', cdmc: '笃行101', xqj: '1', jc: '1-2节', zcd: '1-16周' },
            { kcmc: '大学物理', xm: '张老师', cdmc: '理工202', xqj: '3', jc: '3-4节', zcd: '1-16周' },
          ],
        }),
        { yearStart: 2026, term: 1 },
      )
      const preview1 = coordinator.preparePreview(sem.id, firstParsed)
      expect(preview1.preservedManualCount).toBe(1)
      expect(preview1.previousImportedCount).toBe(0)

      const receipt1 = coordinator.commitPreview(preview1.previewId)
      expect(receipt1.savedCount).toBe(2)
      expect(receipt1.removedCount).toBe(0)
      expect(repo.listSemesterCourses(sem.id)).toHaveLength(3)

      // 二次同源重导（仅 1 门）：替换之前 2 门导入课，但手动课仍完整保留
      const secondParsed = parseZhengfangKbListResponse(
        JSON.stringify({
          xsxx: { XNM: '2026', XQM: '3', XNMC: '2026-2027', XQMMC: '1' },
          kbList: [
            { kcmc: '高等数学（更新版）', xm: '陈老师', cdmc: '笃行102', xqj: '1', jc: '1-2节', zcd: '1-16周' },
          ],
        }),
        { yearStart: 2026, term: 1 },
      )
      const preview2 = coordinator.preparePreview(sem.id, secondParsed)
      expect(preview2.previousImportedCount).toBe(2)
      expect(preview2.preservedManualCount).toBe(1)

      const receipt2 = coordinator.commitPreview(preview2.previewId)
      expect(receipt2.savedCount).toBe(1)
      expect(receipt2.removedCount).toBe(2)

      const finalCourses = repo.listSemesterCourses(sem.id)
      expect(finalCourses).toHaveLength(2)
      expect(finalCourses.map((c) => c.name).sort()).toEqual(['自习辅导课', '高等数学（更新版）'])
    } finally {
      db.close()
    }
  })
})
