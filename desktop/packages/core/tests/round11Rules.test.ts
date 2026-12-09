import { describe, expect, it } from 'vitest'
import {
  MAX_ARRANGEMENT_NAME_LENGTH,
  MAX_BACKUP_ARRANGEMENTS,
  MAX_CAMPUS_ROOMS,
  buildForecastSchedule,
  buildRoomScheduleIndex,
  parseCampusSnapshot,
  parseClassTimetablesJsonl,
  parseSemesterBackup,
  validateArrangement,
} from '../src/index.js'
import type { ArrangementDraft, SemesterConfig } from '../src/index.js'

function config(weeks = 20, sections = 12): SemesterConfig {
  return {
    firstWeekMonday: '2026-09-07',
    totalWeeks: weeks,
    totalSections: sections,
    sectionTimes: [],
    revision: 1,
  }
}

function draft(overrides: Partial<ArrangementDraft> = {}): ArrangementDraft {
  return {
    name: '操作系统',
    teacher: '王老师',
    location: '笃行1-101',
    dayOfWeek: 1,
    startSection: 1,
    endSection: 2,
    weeks: [1, 2, 3],
    ...overrides,
  }
}

function jsonlEntry(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    key: 'K-2023-SE-1',
    class_id: 'C1',
    class_name: '2023级软件工程1班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '软件工程',
    campus: '旗山校区',
    count: 1,
    courses: [
      {
        title: '软件工程导论',
        teacher: '张教授',
        place: '笃行1-201',
        weekday: 1,
        list_sessions: [1, 2],
        list_weeks: [1, 2],
      },
    ],
    ...overrides,
  })
}

describe('validateArrangement 长度与周次重复', () => {
  it('拒绝超长课程名并保留合法课程通过', () => {
    expect(validateArrangement(config(), draft())).toEqual([])
    const issues = validateArrangement(
      config(),
      draft({ name: '课'.repeat(MAX_ARRANGEMENT_NAME_LENGTH + 1) }),
    )
    expect(issues.map((issue) => issue.code)).toContain('ARRANGEMENT_NAME_TOO_LONG')
  })

  it('拒绝超长教师与地点', () => {
    const teacherIssues = validateArrangement(config(), draft({ teacher: '师'.repeat(81) }))
    expect(teacherIssues).toContainEqual({ field: 'TEACHER', code: 'TEACHER_TOO_LONG' })
    const locationIssues = validateArrangement(config(), draft({ location: '室'.repeat(81) }))
    expect(locationIssues).toContainEqual({ field: 'LOCATION', code: 'LOCATION_TOO_LONG' })
  })

  it('拒绝重复周次', () => {
    const issues = validateArrangement(config(), draft({ weeks: [1, 2, 2] }))
    expect(issues).toContainEqual({ field: 'WEEKS', code: 'WEEKS_DUPLICATED' })
  })
})

describe('备份快照规模与周次约束', () => {
  it('拒绝重复周次的备份', () => {
    const raw = JSON.stringify({
      formatVersion: 1,
      semester: { displayName: '2026-2027 第 1 学期' },
      arrangements: [
        {
          name: '操作系统',
          dayOfWeek: 1,
          startSection: 1,
          endSection: 2,
          weeks: [1, 1],
        },
      ],
    })
    expect(() => parseSemesterBackup(raw)).toThrow(/周次不能重复/)
  })

  it('拒绝超过上限的课程条数', () => {
    const arrangements = Array.from({ length: MAX_BACKUP_ARRANGEMENTS + 1 }, (_, index) => ({
      name: `课程${index}`,
      dayOfWeek: 1,
      startSection: 1,
      endSection: 2,
      weeks: [1],
    }))
    const raw = JSON.stringify({
      formatVersion: 1,
      semester: { displayName: '2026-2027 第 1 学期' },
      arrangements,
    })
    expect(() => parseSemesterBackup(raw)).toThrow(/arrangements/)
  })
})

describe('空教室索引与前瞻合并键', () => {
  it('同名教室分属不同校区时各自成条', () => {
    const archive = parseClassTimetablesJsonl(
      [jsonlEntry({ campus: '旗山校区' }), jsonlEntry({ key: 'K-2', class_id: 'C2', campus: '仓山校区' })].join(
        '\n',
      ),
    )
    const index = buildRoomScheduleIndex(archive)
    expect(index.totalRooms).toBe(2)
    expect(index.rooms.map((room) => room.campus).sort()).toEqual(['仓山校区', '旗山校区'])
    for (const room of index.rooms) {
      expect(room.slotCount).toBe(1)
    }
  })

  it('同名同时段不同教师的前瞻课程不被合并', () => {
    const archive = parseClassTimetablesJsonl(
      [
        jsonlEntry({
          key: 'K-A',
          class_id: 'CA',
          courses: [
            {
              title: '专业英语',
              teacher: '李老师',
              place: '文科1-101',
              weekday: 2,
              list_sessions: [3, 4],
              list_weeks: [1, 2],
            },
          ],
        }),
        jsonlEntry({
          key: 'K-B',
          class_id: 'CB',
          class_name: '2023级软件工程2班',
          courses: [
            {
              title: '专业英语',
              teacher: '陈老师',
              place: '文科1-102',
              weekday: 2,
              list_sessions: [3, 4],
              list_weeks: [1, 2],
            },
          ],
        }),
      ].join('\n'),
    )
    const forecast = buildForecastSchedule(archive, { majorName: '软件工程', targetGrade: 2024 })
    expect(forecast.matchMode).toBe('EXACT_MAJOR')
    expect(forecast.courses).toHaveLength(2)
    expect(forecast.courses.map((item) => item.arrangement.teacher).sort()).toEqual([
      '李老师',
      '陈老师',
    ])
  })

  it('空专业名直接返回未找到', () => {
    const archive = parseClassTimetablesJsonl(jsonlEntry())
    const forecast = buildForecastSchedule(archive, { majorName: '   ', targetGrade: 2024 })
    expect(forecast.matchMode).toBe('NOT_FOUND')
    expect(forecast.courses).toEqual([])
    expect(forecast.notice).toContain('请先填写专业名称')
  })
})

describe('空教室快照规模约束', () => {
  it('拒绝超过上限的教室条数', () => {
    const rooms = Array.from({ length: MAX_CAMPUS_ROOMS + 1 }, (_, index) => ({
      id: `r${index}`,
      name: `教室${index}`,
    }))
    expect(() => parseCampusSnapshot(JSON.stringify({ rooms, occupancy: {} }))).toThrow(
      /空教室快照格式校验失败/,
    )
  })

  it('保留 Android 端写入的未知字段', () => {
    const snapshot = parseCampusSnapshot(
      JSON.stringify({
        rooms: [{ id: 'r1', name: '笃行1-101' }],
        occupancy: { r1: '1:2:3' },
        sourceDigest: 'A1B2C3D4',
      }),
    ) as { sourceDigest?: string }
    expect(snapshot.sourceDigest).toBe('A1B2C3D4')
  })
})
