import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  applyOverridesToDay,
  applyOverridesToWeek,
  buildTodaySchedule,
  buildWidgetSchedule,
  type CourseArrangement,
  type ScheduleOverride,
  type Semester,
  type SemesterConfig,
} from '../src/index.js'

const config: SemesterConfig = {
  firstWeekMonday: '2026-09-07',
  totalWeeks: 20,
  totalSections: 12,
  sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
  revision: 1,
}

const semester: Semester = {
  id: 1,
  displayName: '2026秋',
  config,
}

const courses: CourseArrangement[] = [
  {
    id: 1,
    semesterId: 1,
    name: '软件工程',
    teacher: '张老师',
    location: '笃行2-301',
    dayOfWeek: 1, // Monday
    startSection: 1,
    endSection: 2,
    weeks: [1, 2, 3, 4],
    originType: 'MANUAL',
  },
  {
    id: 2,
    semesterId: 1,
    name: '操作系统',
    teacher: '李老师',
    location: '理工1-101',
    dayOfWeek: 3, // Wednesday
    startSection: 3,
    endSection: 4,
    weeks: [1, 2, 3, 4],
    originType: 'MANUAL',
  },
]

describe('ScheduleOverrideRules consistency across week, today, and widget', () => {
  it('applies HOLIDAY_OFF consistently to week, today, and widget (including tomorrow preview)', () => {
    const holiday: ScheduleOverride = {
      id: 10,
      semesterId: 1,
      type: 'HOLIDAY_OFF',
      targetCourseId: null,
      targetWeek: null,
      sourceDate: '2026-09-07', // Week 1 Monday
      mappedDate: null,
      overrideLocation: null,
      overrideStartSection: null,
      overrideEndSection: null,
      reason: '校庆放假',
      createdAt: 1,
    }

    const week = applyOverridesToWeek(1, config, 1, courses, [holiday])
    expect(week.arrangements.map((c) => c.name)).toEqual(['操作系统'])

    const today = buildTodaySchedule(semester, courses, [holiday], '2026-09-07', '08:30')
    expect(today.kind).toBe('ready')
    if (today.kind === 'ready') {
      expect(today.courses).toEqual([])
    }

    const widget = buildWidgetSchedule(semester, courses, [holiday], '2026-09-07', '08:30')
    expect(widget.kind).toBe('all_completed')
  })

  it('applies MAKEUP_DAY so Saturday follows Wednesday courses on all surfaces', () => {
    const makeup: ScheduleOverride = {
      id: 11,
      semesterId: 1,
      type: 'MAKEUP_DAY',
      targetCourseId: null,
      targetWeek: null,
      sourceDate: '2026-09-12', // Week 1 Saturday
      mappedDate: '2026-09-09', // Week 1 Wednesday
      overrideLocation: null,
      overrideStartSection: null,
      overrideEndSection: null,
      reason: '周六补周三课',
      createdAt: 1,
    }

    const dayCourses = applyOverridesToDay(1, config, '2026-09-12', courses, [makeup])
    expect(dayCourses).toHaveLength(1)
    expect(dayCourses[0].name).toBe('操作系统')
    expect(dayCourses[0].dayOfWeek).toBe(6)

    // Friday evening widget previews Saturday makeup course
    const fridayPreview = buildWidgetSchedule(semester, courses, [makeup], '2026-09-11', '20:00')
    expect(fridayPreview.kind).toBe('tomorrow_preview')
    if (fridayPreview.kind === 'tomorrow_preview') {
      expect(fridayPreview.tomorrowCourses[0].title).toBe('操作系统')
    }
  })

  it('applies single-week CANCEL_COURSE and RESCHEDULE_COURSE without mutating other weeks', () => {
    const overrides: ScheduleOverride[] = [
      {
        id: 12,
        semesterId: 1,
        type: 'CANCEL_COURSE',
        targetCourseId: 1,
        targetWeek: 2,
        sourceDate: null,
        mappedDate: null,
        overrideLocation: null,
        overrideStartSection: null,
        overrideEndSection: null,
        reason: '第2周停课',
        createdAt: 1,
      },
      {
        id: 13,
        semesterId: 1,
        type: 'RESCHEDULE_COURSE',
        targetCourseId: 2,
        targetWeek: 2,
        sourceDate: null,
        mappedDate: null,
        overrideLocation: '明德楼402',
        overrideStartSection: 5,
        overrideEndSection: 6,
        reason: '临时换教室与节次',
        createdAt: 1,
      },
    ]

    const week1 = applyOverridesToWeek(1, config, 1, courses, overrides)
    expect(week1.arrangements).toHaveLength(2)
    expect(week1.arrangements[1].location).toBe('理工1-101')

    const week2 = applyOverridesToWeek(1, config, 2, courses, overrides)
    expect(week2.arrangements).toHaveLength(1)
    expect(week2.arrangements[0].name).toBe('操作系统')
    expect(week2.arrangements[0].location).toBe('明德楼402')
    expect(week2.arrangements[0].startSection).toBe(5)
    expect(week2.arrangements[0].endSection).toBe(6)
  })
})
