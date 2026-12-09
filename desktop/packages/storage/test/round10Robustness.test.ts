import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ParsedZhengfangSchedule } from '@fjnu-schedule/core'
import { LATEST_SCHEMA_VERSION } from '../src/db/schema.js'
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
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-round10-'))
  createdDirs.push(dir)
  const db = await DesktopDatabase.open(join(dir, 'schedule.sqlite'), { preferEngine: 'sql.js' })
  const changeBus = new ScheduleChangeBus()
  const repository = new ScheduleRepository(db, changeBus)
  const coordinator = new ImportCoordinator(db, repository, changeBus)
  const semester = repository.createSemester({
    displayName: '2026-2027 学年第 1 学期',
    firstWeekMonday: '2026-09-07',
    totalWeeks: 20,
    totalSections: 12,
    sectionTimes: SECTION_TIMES,
  })
  return { db, repository, coordinator, semester }
}

describe('运行期健壮性（第 10 轮）', () => {
  it('healthCheck 覆盖写探针、外键与结构版本', async () => {
    const { db } = await setup()
    const report = db.healthCheck()
    expect(report.ok).toBe(true)
    expect(report.engine).toBe('sql.js')
    expect(report.schemaVersion).toBe(LATEST_SCHEMA_VERSION)
    expect(report.latestSchemaVersion).toBe(LATEST_SCHEMA_VERSION)
    expect(report.foreignKeysEnabled).toBe(true)
    expect(report.writable).toBe(true)
    expect(report.error).toBeUndefined()
    await db.close()
  })

  it('close 幂等，关闭后继续查询给出明确错误', async () => {
    const { db } = await setup()
    await db.close()
    expect(() => db.close()).not.toThrow()
    expect(() => db.countSemesters()).toThrow(/数据库连接已关闭/)
  })

  it('预览会话按容量淘汰最早的会话', async () => {
    const { coordinator, semester } = await setup()
    const previewIds: string[] = []
    for (let index = 0; index < 9; index += 1) {
      previewIds.push(
        coordinator.preparePreview(semester.id, buildParsed(`课程${index}`)).previewId,
      )
    }
    // 上限 8 个：最早创建的那一个已被淘汰，其余仍可提交。
    expect(() => coordinator.commitPreview(previewIds[0]!)).toThrow(/导入预览已过期或不存在/)
    const receipt = coordinator.commitPreview(previewIds[1]!)
    expect(receipt.savedCount).toBe(1)
  })
})
