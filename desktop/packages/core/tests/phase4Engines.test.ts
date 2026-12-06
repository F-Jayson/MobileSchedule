import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  computeCommonFreeSlots,
  convertClassEntryToParsedSchedule,
  findFreeRooms,
  generateSemesterIcs,
  parseCampusSnapshot,
  parseClassTimetablesJsonl,
  type CourseArrangement,
  type ScheduleOverride,
  type Semester,
} from '../src/index.js'

describe('Phase 4 core engines: roomFinder, freeTimeCompare, and icsGenerator', () => {
  it('filters free classrooms across contiguous sections and filters by campus/building', () => {
    const snapshot = parseCampusSnapshot(
      JSON.stringify({
        formatVersion: 1,
        academicYear: '2026-2027',
        term: 1,
        verifiedWeeks: [1, 2, 3],
        verifiedSections: [1, 2, 3, 4],
        rooms: [
          { id: 'r1', name: '笃行1-101', campus: '旗山校区', building: '笃行楼', category: '多媒体', capacity: 80 },
          { id: 'r2', name: '笃行1-102', campus: '旗山校区', building: '笃行楼', category: '多媒体', capacity: 60 },
          { id: 'r3', name: '仓山综合201', campus: '仓山校区', building: '综合楼', category: '普通', capacity: 50 },
        ],
        occupancy: {
          r1: [{ week: 1, dayOfWeek: 2, section: 3 }],
          r2: [],
          r3: [],
        },
      }),
    )

    const result = findFreeRooms(snapshot, {
      week: 1,
      dayOfWeek: 2,
      sections: [3, 4],
      campus: '旗山校区',
    })
    expect(result.weekVerified).toBe(true)
    expect(result.sectionsVerified).toBe(true)
    expect(result.matchedRooms.map((r) => r.id)).toEqual(['r2'])
  })

  it('computes common free slots across multiple participants', () => {
    const p1Courses: CourseArrangement[] = [
      {
        id: 1,
        semesterId: 1,
        name: '高数',
        teacher: null,
        location: null,
        dayOfWeek: 1,
        startSection: 1,
        endSection: 2,
        weeks: [1],
        originType: 'MANUAL',
      },
    ]
    const p2Courses: CourseArrangement[] = [
      {
        id: 2,
        semesterId: 1,
        name: '英语',
        teacher: null,
        location: null,
        dayOfWeek: 1,
        startSection: 3,
        endSection: 4,
        weeks: [1],
        originType: 'MANUAL',
      },
    ]

    const res = computeCommonFreeSlots(
      [
        { id: 'me', name: '我', arrangements: p1Courses },
        { id: 'friend', name: '同学A', arrangements: p2Courses },
      ],
      1,
      6,
    )
    const monSpans = res.commonFreeSpans.filter((s) => s.dayOfWeek === 1)
    expect(monSpans).toEqual([{ dayOfWeek: 1, startSection: 5, endSection: 6 }])
  })

  it('generates RFC 5545 ICS honoring HOLIDAY_OFF overrides and VALARM', () => {
    const semester: Semester = {
      id: 1,
      displayName: '2026秋',
      config: {
        firstWeekMonday: '2026-09-07',
        totalWeeks: 2,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        revision: 1,
      },
    }
    const courses: CourseArrangement[] = [
      {
        id: 10,
        semesterId: 1,
        name: '操作系统',
        teacher: '李老师',
        location: '理工1-101',
        dayOfWeek: 1,
        startSection: 1,
        endSection: 2,
        weeks: [1, 2],
        originType: 'MANUAL',
      },
    ]
    const holiday: ScheduleOverride = {
      id: 1,
      semesterId: 1,
      type: 'HOLIDAY_OFF',
      targetCourseId: null,
      targetWeek: null,
      sourceDate: '2026-09-07', // Week 1 Monday skipped
      mappedDate: null,
      overrideLocation: null,
      overrideStartSection: null,
      overrideEndSection: null,
      reason: '放假',
      createdAt: 1,
    }

    const ics = generateSemesterIcs(semester, courses, [holiday], 15)
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).not.toContain('20260907T082000')
    expect(ics).toContain('20260914T082000')
    expect(ics).toContain('TRIGGER:-PT15M')
    expect(ics).toContain('SUMMARY:操作系统')
  })

  it('supports compact string occupancy in campus-snapshot and parses zfn_api class JSONL', () => {
    const compactSnap = parseCampusSnapshot(
      JSON.stringify({
        formatVersion: 1,
        academicYear: '2026-2027',
        term: 1,
        verifiedWeeks: [1, 2],
        verifiedSections: [1, 2, 3, 4],
        rooms: [
          { id: '101', name: '致广1-104', campus: '旗山校区', building: '致广楼', category: '多媒体', coverage: 'VERIFIED' },
          { id: '102', name: '校外场地', campus: '', building: '无楼号', category: '户外', coverage: 'NO_SCHEDULE_COVERAGE' },
        ],
        occupancy: {
          '101': '1:3:3,1:3:4,2:1:1',
        },
      }),
    )

    const busyCheck = findFreeRooms(compactSnap, {
      week: 1,
      dayOfWeek: 3,
      sections: [3, 4],
      onlyCoveredRooms: true,
    })
    expect(busyCheck.matchedRooms).toEqual([])

    const freeCheck = findFreeRooms(compactSnap, {
      week: 1,
      dayOfWeek: 3,
      sections: [1, 2],
      onlyCoveredRooms: true,
    })
    expect(freeCheck.matchedRooms.map((r) => r.id)).toEqual(['101'])

    const jsonl = [
      JSON.stringify({
        key: 'CLS-1',
        class_id: 'C1',
        class_name: '2023级软件工程1班',
        grade_id: '2023',
        college_name: '计算机与网络空间安全学院',
        major_name: '软件工程',
        campus: '旗山校区',
        count: 1,
        courses: [
          {
            title: '软件测试',
            teacher: '林老师',
            place: '笃行1-201',
            weekday: 2,
            list_sessions: [3, 4],
            list_weeks: [1, 2, 3, 4],
          },
        ],
      }),
    ].join('\n')

    const archive = parseClassTimetablesJsonl(jsonl)
    expect(archive.totalClasses).toBe(1)
    expect(archive.classesWithCourses).toBe(1)
    const parsed = convertClassEntryToParsedSchedule(archive.entries[0])
    expect(parsed.candidates).toHaveLength(1)
    expect(parsed.candidates[0].draft).toEqual({
      name: '软件测试',
      teacher: '林老师',
      location: '笃行1-201',
      dayOfWeek: 2,
      startSection: 3,
      endSection: 4,
      weeks: [1, 2, 3, 4],
    })
  })
})
