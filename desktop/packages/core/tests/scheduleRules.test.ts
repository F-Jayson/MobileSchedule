import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  buildTodaySchedule,
  buildWidgetSchedule,
  determineCourseSlotState,
  findConflicts,
  formatWeekInterval,
  validateArrangement,
  validateSemesterConfig,
  type CourseArrangement,
  type Semester,
  type SemesterConfig,
} from '../src/index.js'

const sampleConfig: SemesterConfig = {
  firstWeekMonday: '2026-09-07',
  totalWeeks: 20,
  totalSections: 12,
  sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
  revision: 1,
}

const sampleSemester: Semester = {
  id: 1,
  displayName: '2026-2027 学年第 1 学期',
  config: sampleConfig,
}

const sampleCourses: CourseArrangement[] = [
  {
    id: 101,
    semesterId: 1,
    name: '高等数学',
    teacher: '陈老师',
    location: '笃行1-201',
    dayOfWeek: 1,
    startSection: 1,
    endSection: 2,
    weeks: [1, 2, 3, 4, 5, 6, 7, 8],
    originType: 'MANUAL',
  },
  {
    id: 102,
    semesterId: 1,
    name: '数据结构',
    teacher: '林老师',
    location: '理工3-305',
    dayOfWeek: 1,
    startSection: 5,
    endSection: 6,
    weeks: [1, 3, 5, 7],
    originType: 'MANUAL',
  },
  {
    id: 103,
    semesterId: 1,
    name: '大学英语',
    teacher: '王老师',
    location: '知明2-104',
    dayOfWeek: 2,
    startSection: 3,
    endSection: 4,
    weeks: [1, 2, 3, 4],
    originType: 'MANUAL',
  },
]

describe('ScheduleRules black-box validation & formatting', () => {
  it('validates semester config boundaries accurately', () => {
    const valid = validateSemesterConfig({
      displayName: '2026秋',
      firstWeekMonday: '2026-09-07',
      totalWeeks: 20,
      totalSections: 12,
      sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
    })
    expect(valid).toEqual([])

    const invalid = validateSemesterConfig({
      displayName: '   ',
      firstWeekMonday: '2026-09-08', // Tuesday
      totalWeeks: 61,
      totalSections: 0,
      sectionTimes: [
        { section: 1, start: '09:00', end: '08:30' },
        { section: 2, start: '08:00', end: '09:30' },
      ],
    })
    const codes = invalid.map((i) => i.code)
    expect(codes).toContain('DISPLAY_NAME_REQUIRED')
    expect(codes).toContain('FIRST_DAY_NOT_MONDAY')
    expect(codes).toContain('TOTAL_WEEKS_OUT_OF_RANGE')
    expect(codes).toContain('TOTAL_SECTIONS_OUT_OF_RANGE')
    expect(codes).toContain('TIME_RANGE_INVALID')
    expect(codes).toContain('TIME_OVERLAP')
  })

  it('validates course arrangement boundaries and detects conflicts', () => {
    const issues = validateArrangement(sampleConfig, {
      name: '',
      dayOfWeek: 8,
      startSection: 5,
      endSection: 3,
      weeks: [0, 21],
    })
    expect(issues.map((i) => i.code)).toEqual([
      'ARRANGEMENT_NAME_REQUIRED',
      'DAY_OUT_OF_RANGE',
      'SECTION_RANGE_INVALID',
      'WEEK_OUT_OF_RANGE',
    ])

    // Overlaps with 高等数学 (day 1, section 1-2, weeks 1..8)
    const conflicts = findConflicts(
      { name: '线代', dayOfWeek: 1, startSection: 2, endSection: 3, weeks: [2, 4] },
      sampleCourses,
    )
    expect(conflicts.map((c) => c.id)).toEqual([101])

    // Excluding self when editing
    expect(
      findConflicts(
        { name: '高等数学', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1, 2] },
        sampleCourses,
        101,
      ),
    ).toEqual([])

    // Even weeks do not conflict with odd-week 数据结构
    expect(
      findConflicts(
        { name: '算法实验', dayOfWeek: 1, startSection: 5, endSection: 6, weeks: [2, 4, 6, 8] },
        sampleCourses,
      ),
    ).toEqual([])
  })

  it('formats continuous, odd, even, and segmented week intervals cleanly', () => {
    expect(formatWeekInterval([])).toBe('未知周次')
    expect(formatWeekInterval([5])).toBe('第5周')
    expect(formatWeekInterval([1, 2, 3, 4])).toBe('第1~4周')
    expect(formatWeekInterval([1, 3, 5, 7])).toBe('第1~7周(单)')
    expect(formatWeekInterval([2, 4, 6, 8])).toBe('第2~8周(双)')
    expect(formatWeekInterval([1, 2, 3, 5, 8, 9])).toBe('第1~3周、第5周、第8~9周')

    const inactive = determineCourseSlotState(2, [1, 3, 5])
    expect(inactive.kind).toBe('inactive')
    if (inactive.kind === 'inactive') {
      expect(inactive.notice).toBe('第1~5周(单)上课（非本周）')
    }
  })

  it('computes today schedule course statuses and marks single next upcoming course', () => {
    // 2026-09-07 is Week 1 Monday; 09:30 is during 高等数学 (08:20-10:00), before 数据结构 (14:00-15:40)
    const today = buildTodaySchedule(sampleSemester, sampleCourses, [], '2026-09-07', '09:30')
    expect(today.kind).toBe('ready')
    if (today.kind === 'ready') {
      expect(today.currentWeek).toBe(1)
      expect(today.courses).toHaveLength(2)
      expect(today.courses[0].status).toBe('CURRENT')
      expect(today.courses[0].isNext).toBe(false)
      expect(today.courses[1].status).toBe('UPCOMING')
      expect(today.courses[1].isNext).toBe(true)
    }

    const before = buildTodaySchedule(sampleSemester, sampleCourses, [], '2026-09-05', '09:00')
    expect(before).toEqual({
      kind: 'before_semester',
      semester: sampleSemester,
      date: '2026-09-05',
      daysUntilStart: 2,
    })
  })

  it('builds widget schedule for today ongoing and tomorrow preview after classes end', () => {
    const ongoing = buildWidgetSchedule(sampleSemester, sampleCourses, [], '2026-09-07', '08:40')
    expect(ongoing.kind).toBe('today_courses')
    if (ongoing.kind === 'today_courses') {
      expect(ongoing.subtitle).toBe('正在上课')
      expect(ongoing.courses[0].isOngoing).toBe(true)
    }

    // After all Monday classes finish -> previews Tuesday 大学英语
    const preview = buildWidgetSchedule(sampleSemester, sampleCourses, [], '2026-09-07', '20:00')
    expect(preview.kind).toBe('tomorrow_preview')
    if (preview.kind === 'tomorrow_preview') {
      expect(preview.statusNotice).toBe('今日课程已全部上完')
      expect(preview.tomorrowCourses).toHaveLength(1)
      expect(preview.tomorrowCourses[0].title).toBe('大学英语')
    }
  })
})
