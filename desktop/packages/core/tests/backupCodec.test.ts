import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  parseSemesterBackup,
  serializeSemesterBackup,
  type CourseArrangement,
  type Semester,
} from '../src/index.js'

describe('backupCodec formatVersion=1 compatibility', () => {
  it('round-trips semester and arrangements cleanly', () => {
    const semester: Semester = {
      id: 1,
      displayName: '2026-2027 学年第 1 学期',
      config: {
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        revision: 3,
      },
    }
    const arrangements: CourseArrangement[] = [
      {
        id: 1,
        semesterId: 1,
        name: '计算机网络',
        teacher: '周老师',
        location: '理工2-203',
        dayOfWeek: 4,
        startSection: 1,
        endSection: 2,
        weeks: [3, 1, 2, 2],
        originType: 'MANUAL',
      },
    ]

    const json = serializeSemesterBackup(semester, arrangements)
    const parsed = parseSemesterBackup(json)

    expect(parsed.formatVersion).toBe(1)
    expect(parsed.semester.displayName).toBe('2026-2027 学年第 1 学期')
    expect(parsed.semester.sectionTimes).toHaveLength(12)
    expect(parsed.arrangements[0].weeks).toEqual([1, 2, 3])
    expect(parsed.arrangements[0].origin).toEqual({ type: 'MANUAL' })
  })

  it('rejects invalid JSON or unsupported format versions', () => {
    expect(() => parseSemesterBackup('{bad json')).toThrow('不是有效的 JSON')
    expect(() => parseSemesterBackup(JSON.stringify({ formatVersion: 2 }))).toThrow('备份格式校验失败')
  })
})
