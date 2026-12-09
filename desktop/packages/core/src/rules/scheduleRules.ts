import type {
  ArrangementDraft,
  CourseArrangement,
  CourseSlotItem,
  CourseSlotState,
  CourseStatus,
  RuleIssue,
  ScheduleOverride,
  SectionTime,
  Semester,
  SemesterConfig,
  SemesterConfigDraft,
  TodayCourseItem,
  TodaySchedule,
  WeekSchedule,
  WidgetCourseItem,
  WidgetScheduleData,
} from '../models/schedule.js'
import { FJNU_DEFAULT_SECTION_TIMES } from '../presets/fjnu.js'
import {
  addDaysIso,
  calculateWeekPosition,
  diffDaysIso,
  formatLocalIsoDate,
  formatLocalTimeHm,
  isoWeekday,
  parseIsoDateToUtcDay,
  parseTimeHmToMinutes,
} from './weekRules.js'
import { applyOverridesToDay } from './scheduleOverrideRules.js'

const WEEKDAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

export function compareArrangements(a: CourseArrangement, b: CourseArrangement): number {
  return (
    a.dayOfWeek - b.dayOfWeek ||
    a.startSection - b.startSection ||
    a.endSection - b.endSection ||
    a.id - b.id
  )
}

export function validateSemesterConfig(draft: SemesterConfigDraft): RuleIssue[] {
  const issues: RuleIssue[] = []
  if (draft.displayName.trim().length === 0) {
    issues.push({ field: 'DISPLAY_NAME', code: 'DISPLAY_NAME_REQUIRED' })
  }
  try {
    if (isoWeekday(draft.firstWeekMonday) !== 1) {
      issues.push({ field: 'FIRST_WEEK_MONDAY', code: 'FIRST_DAY_NOT_MONDAY' })
    }
  } catch {
    issues.push({ field: 'FIRST_WEEK_MONDAY', code: 'FIRST_DAY_NOT_MONDAY' })
  }

  if (!Number.isInteger(draft.totalWeeks) || draft.totalWeeks < 1 || draft.totalWeeks > 60) {
    issues.push({ field: 'TOTAL_WEEKS', code: 'TOTAL_WEEKS_OUT_OF_RANGE' })
  }
  if (
    !Number.isInteger(draft.totalSections) ||
    draft.totalSections < 1 ||
    draft.totalSections > 99
  ) {
    issues.push({ field: 'TOTAL_SECTIONS', code: 'TOTAL_SECTIONS_OUT_OF_RANGE' })
  }

  const times = draft.sectionTimes
  if (times.length === 0) {
    // 空作息时间会让 sectionStartTime() 全部返回 null，导致日历导出与今日页静默失效，
    // 因此在保存学期配置时就拒绝，而不是让用户面对「看起来正常但没有时间」的课表。
    issues.push({ field: 'SECTION_TIMES', code: 'SECTION_TIMES_REQUIRED' })
  } else {
    if (times.length !== draft.totalSections) {
      issues.push({ field: 'SECTION_TIMES', code: 'TIMES_INCOMPLETE' })
    }
    let previousEnd: number | null = null
    for (let index = 0; index < times.length; index += 1) {
      const item = times[index]
      if (item.section !== index + 1 || item.section < 1 || item.section > draft.totalSections) {
        issues.push({
          field: 'SECTION_TIMES',
          code: 'SECTION_ORDER_INVALID',
          section: item.section,
        })
      }
      const startMin = parseTimeHmToMinutes(item.start)
      const endMin = parseTimeHmToMinutes(item.end)
      if (startMin === null || endMin === null) {
        issues.push({
          field: 'SECTION_TIMES',
          code: 'TIME_FORMAT_INVALID',
          section: item.section,
        })
        continue
      }
      if (startMin >= endMin) {
        issues.push({
          field: 'SECTION_TIMES',
          code: 'TIME_RANGE_INVALID',
          section: item.section,
        })
      }
      if (previousEnd !== null && startMin < previousEnd) {
        issues.push({
          field: 'SECTION_TIMES',
          code: 'TIME_OVERLAP',
          section: item.section,
        })
      }
      previousEnd = endMin
    }
  }

  return issues
}

/** 课程名上限：与接口层 zod 校验（`ArrangementDraftSchema.name` ≤ 120）保持一致并留余量。 */
export const MAX_ARRANGEMENT_NAME_LENGTH = 120
/** 教师与地点上限，避免超长文本把周视图单元格撑坏或写爆本地库。 */
export const MAX_ARRANGEMENT_TEXT_LENGTH = 80

export function validateArrangement(config: SemesterConfig, draft: ArrangementDraft): RuleIssue[] {
  const issues: RuleIssue[] = []
  const name = draft.name.trim()
  if (name.length === 0) {
    issues.push({ field: 'NAME', code: 'ARRANGEMENT_NAME_REQUIRED' })
  } else if (name.length > MAX_ARRANGEMENT_NAME_LENGTH) {
    issues.push({ field: 'NAME', code: 'ARRANGEMENT_NAME_TOO_LONG' })
  }
  const teacher = (draft.teacher ?? '').trim()
  if (teacher.length > MAX_ARRANGEMENT_TEXT_LENGTH) {
    issues.push({ field: 'TEACHER', code: 'TEACHER_TOO_LONG' })
  }
  const location = (draft.location ?? '').trim()
  if (location.length > MAX_ARRANGEMENT_TEXT_LENGTH) {
    issues.push({ field: 'LOCATION', code: 'LOCATION_TOO_LONG' })
  }
  if (!Number.isInteger(draft.dayOfWeek) || draft.dayOfWeek < 1 || draft.dayOfWeek > 7) {
    issues.push({ field: 'DAY_OF_WEEK', code: 'DAY_OUT_OF_RANGE' })
  }
  if (
    !Number.isInteger(draft.startSection) ||
    !Number.isInteger(draft.endSection) ||
    draft.startSection < 1 ||
    draft.endSection < draft.startSection ||
    draft.endSection > config.totalSections
  ) {
    issues.push({ field: 'SECTION_RANGE', code: 'SECTION_RANGE_INVALID' })
  }
  if (draft.weeks.length === 0) {
    issues.push({ field: 'WEEKS', code: 'WEEKS_REQUIRED' })
  }
  if (draft.weeks.some((w) => !Number.isInteger(w) || w < 1 || w > config.totalWeeks)) {
    issues.push({ field: 'WEEKS', code: 'WEEK_OUT_OF_RANGE' })
  }
  if (new Set(draft.weeks).size !== draft.weeks.length) {
    issues.push({ field: 'WEEKS', code: 'WEEKS_DUPLICATED' })
  }
  return issues
}

export function findConflicts(
  target: ArrangementDraft,
  existing: readonly CourseArrangement[],
  excludingArrangementId?: number | null,
): CourseArrangement[] {
  const targetWeeks = new Set(target.weeks)
  return existing.filter((item) => {
    if (excludingArrangementId != null && item.id === excludingArrangementId) {
      return false
    }
    if (item.dayOfWeek !== target.dayOfWeek) {
      return false
    }
    if (Math.max(item.startSection, target.startSection) > Math.min(item.endSection, target.endSection)) {
      return false
    }
    return item.weeks.some((w) => targetWeeks.has(w))
  })
}

export function formatWeekInterval(weeks: readonly number[]): string {
  const sorted = Array.from(new Set(weeks)).sort((a, b) => a - b)
  if (sorted.length === 0) return '未知周次'
  if (sorted.length === 1) return `第${sorted[0]}周`

  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  // 连续周
  if (sorted.length === last - first + 1) {
    return `第${first}~${last}周`
  }

  // 连续单周 / 连续双周
  const isStepTwo = sorted.every((value, idx) => value === first + idx * 2)
  if (isStepTwo) {
    if (sorted.every((w) => w % 2 === 1)) {
      return `第${first}~${last}周(单)`
    }
    if (sorted.every((w) => w % 2 === 0)) {
      return `第${first}~${last}周(双)`
    }
  }

  // 离散分段
  const segments: Array<[number, number]> = []
  let segStart = first
  let segEnd = first
  for (let i = 1; i < sorted.length; i += 1) {
    const w = sorted[i]
    if (w === segEnd + 1) {
      segEnd = w
    } else {
      segments.push([segStart, segEnd])
      segStart = w
      segEnd = w
    }
  }
  segments.push([segStart, segEnd])

  return segments.map(([s, e]) => (s === e ? `第${s}周` : `第${s}~${e}周`)).join('、')
}

export function determineCourseSlotState(
  week: number,
  courseWeeks: readonly number[],
): CourseSlotState {
  const uniqueWeeks = Array.from(new Set(courseWeeks)).sort((a, b) => a - b)
  if (uniqueWeeks.includes(week)) {
    return { kind: 'active', isActive: true }
  }
  const weekDescription = formatWeekInterval(uniqueWeeks)
  return {
    kind: 'inactive',
    isActive: false,
    weekDescription,
    weeks: uniqueWeeks,
    notice: `${weekDescription}上课（非本周）`,
  }
}

export function dayCourses(
  semesterId: number,
  dayOfWeek: number,
  week: number,
  arrangements: readonly CourseArrangement[],
): CourseSlotItem[] {
  return arrangements
    .filter((item) => item.semesterId === semesterId && item.dayOfWeek === dayOfWeek)
    .sort(compareArrangements)
    .map((arrangement) => {
      const state = determineCourseSlotState(week, arrangement.weeks)
      return {
        arrangement,
        state,
        isActive: state.isActive,
        isNonCurrentWeek: !state.isActive,
      }
    })
}

export function weekCourses(
  semesterId: number,
  week: number,
  arrangements: readonly CourseArrangement[],
  includeNonCurrentWeek = false,
): CourseSlotItem[] {
  return arrangements
    .filter((item) => item.semesterId === semesterId)
    .map((arrangement) => {
      const state = determineCourseSlotState(week, arrangement.weeks)
      return {
        arrangement,
        state,
        isActive: state.isActive,
        isNonCurrentWeek: !state.isActive,
      }
    })
    .filter((slot) => includeNonCurrentWeek || slot.isActive)
    .sort((a, b) => compareArrangements(a.arrangement, b.arrangement))
}

export function buildBaseWeekSchedule(
  semesterId: number,
  config: SemesterConfig,
  week: number,
  arrangements: readonly CourseArrangement[],
): WeekSchedule {
  if (week < 1 || week > config.totalWeeks) {
    throw new RangeError(`Week ${week} is outside semester range 1..${config.totalWeeks}`)
  }
  const monday = addDaysIso(config.firstWeekMonday, (week - 1) * 7)
  const sunday = addDaysIso(monday, 6)
  const semesterArrangements = arrangements
    .filter((item) => item.semesterId === semesterId)
    .sort(compareArrangements)

  return {
    semesterId,
    week,
    monday,
    sunday,
    arrangements: semesterArrangements.filter((item) => item.weeks.includes(week)),
    allArrangements: semesterArrangements,
  }
}

export function findSectionTime(config: SemesterConfig, section: number): SectionTime | null {
  return (
    config.sectionTimes.find((t) => t.section === section) ??
    FJNU_DEFAULT_SECTION_TIMES[section - 1] ??
    null
  )
}

export function sectionStartTime(config: SemesterConfig, startSection: number): string | null {
  return findSectionTime(config, startSection)?.start ?? null
}

export function sectionEndTime(config: SemesterConfig, endSection: number): string | null {
  return findSectionTime(config, endSection)?.end ?? null
}

function formatChineseMonthDay(isoDate: string): string {
  const utcDay = parseIsoDateToUtcDay(isoDate)
  const date = new Date(utcDay * 24 * 60 * 60 * 1000)
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const weekdayLabel = WEEKDAY_LABELS[isoWeekday(isoDate)] ?? '周一'
  return `${month}月${day}日 ${weekdayLabel}`
}

/**
 * 统一计算今日课表（原生应用 ScheduleOverrideRules，保证放假、调休补课、停课与临时换教室一致生效）。
 */
export function buildTodaySchedule(
  semester: Semester | null,
  arrangements: readonly CourseArrangement[],
  overrides: readonly ScheduleOverride[] = [],
  todayIso: string = formatLocalIsoDate(),
  nowHm: string = formatLocalTimeHm(),
): TodaySchedule {
  if (!semester) {
    return { kind: 'no_active_semester' }
  }
  const config = semester.config
  if (!config) {
    return { kind: 'config_required', semester }
  }

  const position = calculateWeekPosition(config, todayIso)
  if (position.kind === 'before_semester') {
    const days = Math.max(1, diffDaysIso(todayIso, config.firstWeekMonday))
    return { kind: 'before_semester', semester, date: todayIso, daysUntilStart: days }
  }
  if (position.kind === 'after_semester') {
    return { kind: 'after_semester', semester, date: todayIso }
  }

  const effectiveCourses = applyOverridesToDay(
    semester.id,
    config,
    todayIso,
    arrangements,
    overrides,
  )
  const nowMin = parseTimeHmToMinutes(nowHm) ?? 0

  const rawItems: TodayCourseItem[] = effectiveCourses.map((arrangement) => {
    const startTime = sectionStartTime(config, arrangement.startSection)
    const endTime = sectionEndTime(config, arrangement.endSection)
    const startMin = startTime ? parseTimeHmToMinutes(startTime) : null
    const endMin = endTime ? parseTimeHmToMinutes(endTime) : null

    let status: CourseStatus = 'UPCOMING'
    if (startMin !== null && endMin !== null) {
      if (nowMin < startMin) {
        status = 'UPCOMING'
      } else if (nowMin <= endMin) {
        status = 'CURRENT'
      } else {
        status = 'PAST'
      }
    }

    return {
      arrangement,
      startTime,
      endTime,
      status,
      isNext: false,
    }
  })

  const firstUpcomingIdx = rawItems.findIndex((item) => item.status === 'UPCOMING')
  const finalized = rawItems.map((item, idx) =>
    idx === firstUpcomingIdx ? { ...item, isNext: true } : item,
  )

  return {
    kind: 'ready',
    semester,
    currentWeek: position.week,
    date: todayIso,
    dayOfWeek: isoWeekday(todayIso),
    courses: finalized,
  }
}

/**
 * 统一计算桌面挂件展示状态（同样原生应用今日与明日的 ScheduleOverrideRules）。
 */
export function buildWidgetSchedule(
  semester: Semester | null,
  arrangements: readonly CourseArrangement[],
  overrides: readonly ScheduleOverride[] = [],
  todayIso: string = formatLocalIsoDate(),
  nowHm: string = formatLocalTimeHm(),
  showAllCourses = false,
): WidgetScheduleData {
  const dateText = formatChineseMonthDay(todayIso)
  if (!semester || !semester.config) {
    return {
      kind: 'no_semester',
      dateText,
      weekText: '未配置学期',
      message: '点击进入应用配置学期与课表',
    }
  }

  const config = semester.config
  const position = calculateWeekPosition(config, todayIso)
  if (position.kind === 'before_semester') {
    const days = Math.max(1, diffDaysIso(todayIso, config.firstWeekMonday))
    return {
      kind: 'before_semester',
      dateText,
      weekText: '尚未开学',
      daysUntilStart: days,
      message: `学期尚未开始 · 距开学还有 ${days} 天`,
    }
  }
  if (position.kind === 'after_semester') {
    return {
      kind: 'after_semester',
      dateText,
      weekText: '已结课',
      message: '本学期已结课，假期愉快！',
    }
  }

  const weekText = `第 ${position.week} 周`
  const nowMin = parseTimeHmToMinutes(nowHm) ?? 0
  const todayArrangements = applyOverridesToDay(
    semester.id,
    config,
    todayIso,
    arrangements,
    overrides,
  )

  const toWidgetItem = (arrangement: CourseArrangement, isTomorrow: boolean): WidgetCourseItem => {
    const startTime = sectionStartTime(config, arrangement.startSection)
    const endTime = sectionEndTime(config, arrangement.endSection)
    const startMin = startTime ? parseTimeHmToMinutes(startTime) : null
    const endMin = endTime ? parseTimeHmToMinutes(endTime) : null

    const isOngoing =
      !isTomorrow && startMin !== null && endMin !== null && nowMin >= startMin && nowMin <= endMin
    const isFinished = !isTomorrow && endMin !== null && nowMin > endMin

    const timeText =
      startTime && endTime
        ? `${startTime} - ${endTime}`
        : `第${arrangement.startSection}-${arrangement.endSection}节`

    return {
      id: arrangement.id,
      title: arrangement.name,
      sectionText: `第${arrangement.startSection}-${arrangement.endSection}节`,
      timeText,
      location: arrangement.location?.trim() || '未指定地点',
      teacher: arrangement.teacher,
      isOngoing,
      isTomorrow,
      isFinished,
    }
  }

  const allTodayItems = todayArrangements.map((item) => toWidgetItem(item, false))
  const remainingItems = allTodayItems.filter((item) => !item.isFinished)

  if (remainingItems.length > 0) {
    const courses = showAllCourses ? allTodayItems : remainingItems
    const hasOngoing = courses.some((item) => item.isOngoing)
    const subtitle = hasOngoing ? '正在上课' : showAllCourses ? '当日全部课程' : '今日剩余课程'
    return {
      kind: 'today_courses',
      dateText,
      weekText,
      subtitle,
      courses,
      totalRemainingCount: courses.length,
    }
  }

  const statusNotice = todayArrangements.length === 0 ? '今日全天无课' : '今日课程已全部上完'
  const tomorrowIso = addDaysIso(todayIso, 1)
  const tomorrowPos = calculateWeekPosition(config, tomorrowIso)
  if (tomorrowPos.kind === 'in_semester') {
    const tomorrowCourses = applyOverridesToDay(
      semester.id,
      config,
      tomorrowIso,
      arrangements,
      overrides,
    ).map((item) => toWidgetItem(item, true))

    if (tomorrowCourses.length > 0) {
      return {
        kind: 'tomorrow_preview',
        dateText,
        weekText,
        statusNotice,
        subtitle: '明日课程预告',
        tomorrowCourses,
      }
    }
    return {
      kind: 'all_completed',
      dateText,
      weekText,
      message: statusNotice,
      hint: '明日亦无课，好好休息吧~',
    }
  }

  return {
    kind: 'all_completed',
    dateText,
    weekText,
    message: statusNotice,
    hint: '明日本学期均无课，好好休息吧~',
  }
}
