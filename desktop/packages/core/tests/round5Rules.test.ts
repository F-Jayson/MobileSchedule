import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  MAX_CLASS_JSONL_LINES,
  applyOverridesToDay,
  buildForecastSchedule,
  generateSemesterIcs,
  parseClassTimetablesJsonl,
  validateSemesterConfig,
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
  id: 7,
  displayName: '2026-2027 学年第 1 学期',
  config,
}

function makeOverride(partial: Partial<ScheduleOverride>): ScheduleOverride {
  return {
    id: 1,
    semesterId: 7,
    type: 'CANCEL_COURSE',
    targetCourseId: null,
    targetWeek: null,
    sourceDate: null,
    mappedDate: null,
    overrideLocation: null,
    overrideStartSection: null,
    overrideEndSection: null,
    reason: null,
    createdAt: 1,
    ...partial,
  }
}

const mondayCourse: CourseArrangement = {
  id: 21,
  semesterId: 7,
  name: '软件工程',
  teacher: '张老师',
  location: '笃行2-301',
  dayOfWeek: 1,
  startSection: 1,
  endSection: 2,
  weeks: [5],
  originType: 'MANUAL',
}

describe('ICS 导出符合 RFC 5545', () => {
  it('emits DTSTAMP in UTC, SEQUENCE and a VTIMEZONE for Asia/Shanghai', () => {
    const ics = generateSemesterIcs(
      semester,
      [
        {
          ...mondayCourse,
          weeks: [1],
        },
      ],
      [],
      15,
      { now: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)) },
    )

    expect(ics).toContain('BEGIN:VTIMEZONE')
    expect(ics).toContain('TZID:Asia/Shanghai')
    expect(ics).toContain('TZOFFSETTO:+0800')
    expect(ics).toContain('DTSTAMP:20260102T030405Z')
    expect(ics).toContain('SEQUENCE:0')
    expect(ics).toContain('DTSTART;TZID=Asia/Shanghai:20260907T082000')
  })

  it('folds long lines at 75 octets without splitting multibyte characters', () => {
    const longName = '计算机科学与技术专业核心课程设计（含实验环节与课程答辩）'
    const ics = generateSemesterIcs(
      semester,
      [{ ...mondayCourse, name: longName, location: longName, weeks: [1] }],
      [],
      0,
      { now: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)) },
    )

    const physicalLines = ics.split('\r\n').filter((line) => line.length > 0)
    for (const line of physicalLines) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    const unfolded = ics.replace(/\r\n /g, '')
    expect(unfolded).toContain(`SUMMARY:${longName}`)
    expect(unfolded).toContain(`LOCATION:${longName}`)
  })

  it('refuses to export when the semester has no section times', () => {
    expect(() =>
      generateSemesterIcs(
        { ...semester, config: { ...config, sectionTimes: [] } },
        [mondayCourse],
      ),
    ).toThrow(/尚未配置作息时间/)
  })
})

describe('学期配置与调休周次规则', () => {
  it('rejects an empty sectionTimes draft instead of silently accepting it', () => {
    const issues = validateSemesterConfig({
      displayName: '2026 秋',
      firstWeekMonday: '2026-09-07',
      totalWeeks: 20,
      totalSections: 12,
      sectionTimes: [],
    })
    expect(issues.map((issue) => issue.code)).toContain('SECTION_TIMES_REQUIRED')
  })

  it('matches CANCEL_COURSE by both the target week and the makeup source week', () => {
    // 第 6 周周六（2026-10-17）调休，补第 5 周周一（2026-10-05）的课：跨周调休
    const makeup = makeOverride({
      id: 30,
      type: 'MAKEUP_DAY',
      sourceDate: '2026-10-17',
      mappedDate: '2026-10-05',
    })
    const cancelByTargetWeek = makeOverride({
      id: 31,
      targetCourseId: mondayCourse.id,
      targetWeek: 6,
    })
    const cancelBySourceWeek = makeOverride({
      id: 32,
      targetCourseId: mondayCourse.id,
      targetWeek: 5,
    })

    const byTargetWeek = applyOverridesToDay(
      7,
      config,
      '2026-10-17',
      [mondayCourse],
      [makeup, cancelByTargetWeek],
    )
    const bySourceWeek = applyOverridesToDay(
      7,
      config,
      '2026-10-17',
      [mondayCourse],
      [makeup, cancelBySourceWeek],
    )
    const withoutCancel = applyOverridesToDay(7, config, '2026-10-17', [mondayCourse], [makeup])

    expect(withoutCancel).toHaveLength(1)
    expect(byTargetWeek).toHaveLength(0)
    expect(bySourceWeek).toHaveLength(0)
  })
})

describe('前瞻与档案解析的边界', () => {
  it('gives forecast arrangements negative synthetic ids so they can never collide', () => {
    const archive = parseClassTimetablesJsonl(
      JSON.stringify({
        key: 'CLS-1',
        class_id: 'C1',
        class_name: '2023级软件工程1班',
        grade_id: '2023',
        college_name: '计算机与网络空间安全学院',
        major_name: '软件工程',
        campus: '旗山校区',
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
    )

    const forecast = buildForecastSchedule(archive, {
      majorName: '软件工程',
      targetGrade: 2024,
      gradeDelta: -1,
    })

    expect(forecast.courses.length).toBeGreaterThan(0)
    for (const item of forecast.courses) {
      expect(item.arrangement.id).toBeLessThan(0)
      expect(item.arrangement.semesterId).toBe(0)
    }
  })

  it('rejects JSONL archives beyond the line limit', () => {
    const line = JSON.stringify({ key: 'K', class_name: 'X' })
    const tooMany = Array.from({ length: MAX_CLASS_JSONL_LINES + 1 }, () => line).join('\n')
    expect(() => parseClassTimetablesJsonl(tooMany)).toThrow(/行数过多/)
  })
})
