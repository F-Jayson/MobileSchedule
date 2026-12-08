import type {
  CourseArrangement,
  ScheduleOverride,
  SemesterConfig,
  WeekSchedule,
} from '../models/schedule.js'
import { addDaysIso, calculateWeekPosition, isoWeekday } from './weekRules.js'
import { buildBaseWeekSchedule, compareArrangements } from './scheduleRules.js'

/**
 * 非破坏性调休覆盖引擎：在不可变导入/手动课表上叠加
 * 全天放假 (HOLIDAY_OFF)、调休补课 (MAKEUP_DAY)、单周停课 (CANCEL_COURSE) 与临时换教室/节次 (RESCHEDULE_COURSE)。
 */
export function applyOverridesToDay(
  semesterId: number,
  config: SemesterConfig,
  dateIso: string,
  allArrangements: readonly CourseArrangement[],
  overrides: readonly ScheduleOverride[],
): CourseArrangement[] {
  const semesterOverrides = overrides.filter((item) => item.semesterId === semesterId)
  const position = calculateWeekPosition(config, dateIso)
  if (position.kind !== 'in_semester') {
    return []
  }
  const weekNum = position.week

  // 1. 全天放假规则
  if (semesterOverrides.some((o) => o.type === 'HOLIDAY_OFF' && o.sourceDate === dateIso)) {
    return []
  }

  // 2. 调休补课规则：sourceDate 按 mappedDate 当天的课表上课
  const makeupRule = semesterOverrides.find(
    (o) => o.type === 'MAKEUP_DAY' && o.sourceDate === dateIso && o.mappedDate !== null,
  )
  const effectiveDate = makeupRule?.mappedDate ?? dateIso
  const effectivePosition = calculateWeekPosition(config, effectiveDate)
  const effectiveWeek = effectivePosition.kind === 'in_semester' ? effectivePosition.week : weekNum
  const effectiveDayOfWeek = isoWeekday(effectiveDate)
  const targetDayOfWeek = isoWeekday(dateIso)

  const rawDayCourses = allArrangements
    .filter(
      (course) =>
        course.semesterId === semesterId &&
        course.weeks.includes(effectiveWeek) &&
        course.dayOfWeek === effectiveDayOfWeek,
    )
    .map((course) => (makeupRule ? { ...course, dayOfWeek: targetDayOfWeek } : course))

  // 3. 单周课程级覆盖（单次停课 / 临时换教室与节次）
  // 调休补课日的课程内容来自 mappedDate 所在周（effectiveWeek），而用户在日期视图上创建的
  // 停课/换教室规则记录的是当天所在的周（weekNum）。两个周次都算命中，避免用户在任一侧
  // 创建规则后出现「该停的课照上、不该停的被吞」。
  const matchesTargetWeek = (targetWeek: number | null): boolean =>
    targetWeek !== null && (targetWeek === weekNum || targetWeek === effectiveWeek)

  const result: CourseArrangement[] = []
  for (const course of rawDayCourses) {
    const isCancelled = semesterOverrides.some(
      (o) =>
        o.type === 'CANCEL_COURSE' &&
        o.targetCourseId === course.id &&
        matchesTargetWeek(o.targetWeek),
    )
    if (isCancelled) {
      continue
    }

    const rescheduled = semesterOverrides.find(
      (o) =>
        o.type === 'RESCHEDULE_COURSE' &&
        o.targetCourseId === course.id &&
        matchesTargetWeek(o.targetWeek),
    )
    if (rescheduled) {
      const nextStart =
        rescheduled.overrideStartSection !== null
          ? Math.max(1, Math.min(config.totalSections, rescheduled.overrideStartSection))
          : course.startSection
      const nextEnd =
        rescheduled.overrideEndSection !== null
          ? Math.max(nextStart, Math.min(config.totalSections, rescheduled.overrideEndSection))
          : Math.max(nextStart, course.endSection)
      const nextLocation =
        rescheduled.overrideLocation && rescheduled.overrideLocation.trim().length > 0
          ? rescheduled.overrideLocation.trim()
          : course.location
      result.push({
        ...course,
        location: nextLocation,
        startSection: nextStart,
        endSection: nextEnd,
      })
    } else {
      result.push(course)
    }
  }

  return result.sort(compareArrangements)
}

export function applyOverridesToWeek(
  semesterId: number,
  config: SemesterConfig,
  week: number,
  allArrangements: readonly CourseArrangement[],
  overrides: readonly ScheduleOverride[],
): WeekSchedule {
  const base = buildBaseWeekSchedule(semesterId, config, week, allArrangements)
  const semesterOverrides = overrides.filter((item) => item.semesterId === semesterId)
  if (semesterOverrides.length === 0) {
    return base
  }

  const adjusted: CourseArrangement[] = []
  for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
    const dateIso = addDaysIso(base.monday, dayOffset)
    const dayCourses = applyOverridesToDay(
      semesterId,
      config,
      dateIso,
      allArrangements,
      semesterOverrides,
    )
    adjusted.push(...dayCourses)
  }

  adjusted.sort(compareArrangements)
  return {
    ...base,
    arrangements: adjusted,
  }
}
