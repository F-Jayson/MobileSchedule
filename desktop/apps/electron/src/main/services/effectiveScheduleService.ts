import {
  applyOverridesToWeek,
  buildTodaySchedule,
  buildWidgetSchedule,
  calculateWeekPosition,
  formatLocalIsoDate,
  formatLocalTimeHm,
  type ActiveWeekBundle,
  type TodaySchedule,
  type WidgetScheduleData,
} from '@fjnu-schedule/core'
import type { ScheduleRepository } from '../repo/scheduleRepository.js'

/**
 * 统一有效课表计算服务：周视图、今日视图、桌面挂件与定时提醒均通过本服务读取，
 * 确保放假、调休补课、单周停课与临时换教室在全部端上保持单一事实来源。
 */
export class EffectiveScheduleService {
  constructor(private readonly repository: ScheduleRepository) {}

  getActiveWeek(
    requestedWeek?: number | null,
    todayIso: string = formatLocalIsoDate(),
  ): ActiveWeekBundle | null {
    const semester = this.repository.getActiveSemester()
    if (!semester || !semester.config) {
      return null
    }

    const config = semester.config
    const currentPosition = calculateWeekPosition(config, todayIso)
    const defaultWeek =
      currentPosition.kind === 'in_semester'
        ? currentPosition.week
        : currentPosition.kind === 'before_semester'
          ? 1
          : config.totalWeeks

    const targetWeek =
      requestedWeek != null
        ? Math.max(1, Math.min(config.totalWeeks, Math.trunc(requestedWeek)))
        : defaultWeek

    const allCourses = this.repository.listSemesterCourses(semester.id)
    const overrides = this.repository.listOverrides(semester.id)
    const schedule = applyOverridesToWeek(semester.id, config, targetWeek, allCourses, overrides)
    const unfinishedTasks = this.repository.listCourseTasksForSemester(semester.id, true)
    const unfinishedTaskCounts: Record<number, number> = {}
    for (const task of unfinishedTasks) {
      unfinishedTaskCounts[task.courseId] = (unfinishedTaskCounts[task.courseId] ?? 0) + 1
    }
    const courseNotes = this.repository.listCourseNotes(semester.id)

    return {
      semester,
      schedule,
      currentPosition,
      today: todayIso,
      unfinishedTaskCounts,
      overrides,
      courseNotes,
    }
  }

  getTodaySchedule(
    todayIso: string = formatLocalIsoDate(),
    nowHm: string = formatLocalTimeHm(),
  ): TodaySchedule {
    const semester = this.repository.getActiveSemester()
    if (!semester) {
      return { kind: 'no_active_semester' }
    }
    const allCourses = this.repository.listSemesterCourses(semester.id)
    const overrides = this.repository.listOverrides(semester.id)
    return buildTodaySchedule(semester, allCourses, overrides, todayIso, nowHm)
  }

  getWidgetSchedule(
    todayIso: string = formatLocalIsoDate(),
    nowHm: string = formatLocalTimeHm(),
    showAllCourses = false,
  ): WidgetScheduleData {
    const semester = this.repository.getActiveSemester()
    const allCourses = semester ? this.repository.listSemesterCourses(semester.id) : []
    const overrides = semester ? this.repository.listOverrides(semester.id) : []
    return buildWidgetSchedule(semester, allCourses, overrides, todayIso, nowHm, showAllCourses)
  }
}
