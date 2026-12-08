import {
  addDaysIso,
  determineCourseSlotState,
  findSectionTime,
  laneHorizontalStyle,
  layoutOverlappingIntervals,
  type ActiveWeekBundle,
  type CourseArrangement,
} from '@fjnu-schedule/core'
import { MapPin, User } from 'lucide-react'
import { resolveCourseColor } from '../../constants/courseColors'

interface WeekGridProps {
  bundle: ActiveWeekBundle
  showWeekend: boolean
  showNonCurrentWeek: boolean
  /**
   * 用户自定义隐藏的课程排课 ID 集合。被隐藏的课程不参与渲染、也不占用分栏槽位，
   * 因此隐藏重叠课程中的任意一门后，剩余课程会自动恢复 100% 满宽。
   */
  hiddenCourseIds?: ReadonlySet<number>
  onSelectCourse: (course: CourseArrangement) => void
  onCreateAtCell: (dayOfWeek: number, startSection: number) => void
}

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
const ROW_HEIGHT = 62

interface DayGridEntry {
  course: CourseArrangement
  isActive: boolean
}

export function WeekGrid({
  bundle,
  showWeekend,
  showNonCurrentWeek,
  hiddenCourseIds,
  onSelectCourse,
  onCreateAtCell,
}: WeekGridProps) {
  const config = bundle.semester.config
  if (!config) return null

  const days = showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]
  const sections = Array.from({ length: config.totalSections }, (_, i) => i + 1)
  const isHidden = (course: CourseArrangement): boolean =>
    hiddenCourseIds?.has(course.id) ?? false

  const activeIds = new Set(bundle.schedule.arrangements.map((c) => c.id))
  const nonCurrentCourses = showNonCurrentWeek
    ? bundle.schedule.allArrangements.filter((c) => !activeIds.has(c.id))
    : []

  const totalHeight = sections.length * ROW_HEIGHT

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      {/* 列头：星期与日期 */}
      <div className="flex shrink-0 border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex w-16 shrink-0 flex-col items-center justify-center border-r border-slate-200 py-2 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>节次</span>
          <span className="text-[10px]">时间</span>
        </div>
        <div
          className="grid flex-1"
          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        >
          {days.map((day) => {
            const dateIso = addDaysIso(bundle.schedule.monday, day - 1)
            const isToday = dateIso === bundle.today
            const shortDate = dateIso.slice(5)
            const hasHoliday = bundle.overrides.some(
              (o) => o.type === 'HOLIDAY_OFF' && o.sourceDate === dateIso,
            )
            const hasMakeup = bundle.overrides.some(
              (o) => o.type === 'MAKEUP_DAY' && o.sourceDate === dateIso,
            )
            return (
              <div
                key={day}
                className={`flex flex-col items-center justify-center border-r border-slate-100 py-2 last:border-r-0 dark:border-slate-800/80 ${
                  isToday ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''
                }`}
              >
                <div className="flex items-center gap-1">
                  <span
                    className={`text-xs font-semibold ${
                      isToday ? 'text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {WEEKDAY_NAMES[day]}
                  </span>
                  {hasHoliday && (
                    <span className="rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                      休
                    </span>
                  )}
                  {hasMakeup && (
                    <span className="rounded bg-emerald-100 px-1 text-[10px] font-medium text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                      补
                    </span>
                  )}
                </div>
                <span
                  className={`mt-0.5 font-mono text-[11px] ${
                    isToday ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-slate-400'
                  }`}
                >
                  {shortDate}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* 课表主体滚动区 */}
      <div className="flex flex-1 overflow-y-auto">
        {/* 左侧节次时间轴 */}
        <div className="w-16 shrink-0 border-r border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50">
          {sections.map((section) => {
            const time = findSectionTime(config, section)
            return (
              <div
                key={section}
                style={{ height: ROW_HEIGHT }}
                className="flex flex-col items-center justify-center border-b border-slate-100 text-center last:border-b-0 dark:border-slate-800/70"
              >
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {section}
                </span>
                {time && (
                  <span className="mt-0.5 font-mono text-[10px] leading-tight text-slate-400">
                    {time.start}
                    <br />
                    {time.end}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        {/* 右侧 5/7 列课程定位区 */}
        <div
          className="relative grid flex-1"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
            height: totalHeight,
          }}
        >
          {days.map((day) => {
            const dateIso = addDaysIso(bundle.schedule.monday, day - 1)
            const isToday = dateIso === bundle.today

            // 隐藏的课程先被剔除，避免占用分栏槽位
            const entries: DayGridEntry[] = [
              ...bundle.schedule.arrangements
                .filter((c) => c.dayOfWeek === day && !isHidden(c))
                .map((course) => ({ course, isActive: true })),
              ...nonCurrentCourses
                .filter((c) => c.dayOfWeek === day && !isHidden(c))
                .map((course) => ({ course, isActive: false })),
            ]

            // 与 ReadOnlyWeekGrid 一致的连通块分列算法：同时间段重叠课程并排展示
            const positioned = layoutOverlappingIntervals(
              entries.map((entry) => ({
                entry,
                startSection: entry.course.startSection,
                endSection: entry.course.endSection,
                isActive: entry.isActive,
              })),
            )

            return (
              <div
                key={day}
                className={`relative border-r border-slate-100 last:border-r-0 dark:border-slate-800/70 ${
                  isToday ? 'bg-blue-50/25 dark:bg-blue-950/15' : ''
                }`}
              >
                {/* 网格背景与双击新建热区 */}
                {sections.map((section) => (
                  <div
                    key={section}
                    style={{ height: ROW_HEIGHT }}
                    onDoubleClick={() => onCreateAtCell(day, section)}
                    title="双击此处快速添加课程"
                    className="border-b border-slate-100 transition-colors hover:bg-slate-50/80 dark:border-slate-800/60 dark:hover:bg-slate-800/30"
                  />
                ))}

                {positioned.map(({ item, lane, laneCount }) => {
                  const { course } = item.entry
                  const isActive = item.entry.isActive
                  const top = (course.startSection - 1) * ROW_HEIGHT + 2
                  const height = (course.endSection - course.startSection + 1) * ROW_HEIGHT - 4
                  const horizontal = laneHorizontalStyle(lane, laneCount)
                  const stacked = laneCount >= 2

                  if (!isActive) {
                    const slot = determineCourseSlotState(bundle.schedule.week, course.weeks)
                    return (
                      <button
                        key={`inactive-${course.id}`}
                        type="button"
                        onClick={() => onSelectCourse(course)}
                        style={{ top, height, ...horizontal }}
                        title={`[非本周] ${course.name}`}
                        className={`absolute z-10 flex flex-col overflow-hidden rounded-lg border border-dashed border-slate-300 bg-slate-100/70 text-left text-slate-500 opacity-70 transition hover:opacity-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400 ${
                          stacked ? 'p-1' : 'p-1.5'
                        }`}
                      >
                        <span
                          className={`line-clamp-2 font-medium leading-tight ${
                            stacked ? 'text-[10px]' : 'text-[11px]'
                          }`}
                        >
                          [非本周] {course.name}
                        </span>
                        {slot.kind === 'inactive' && (
                          <span className="mt-0.5 truncate text-[10px]">{slot.weekDescription}</span>
                        )}
                      </button>
                    )
                  }

                  const color = resolveCourseColor(course.name, bundle.courseNotes)
                  const taskCount = bundle.unfinishedTaskCounts[course.id] ?? 0

                  return (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => onSelectCourse(course)}
                      style={{ top, height, ...horizontal }}
                      title={`${course.name}${course.location ? ` · ${course.location}` : ''}`}
                      className={`group absolute z-20 flex flex-col justify-between overflow-hidden border text-left shadow-2xs transition-all hover:z-30 hover:shadow-md ${color.cardClass} ${
                        stacked
                          ? 'rounded-lg p-1.5'
                          : 'rounded-xl p-2'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-start justify-between gap-1">
                          <span
                            className={`line-clamp-2 font-semibold leading-snug ${
                              stacked ? 'text-[11px]' : 'text-xs'
                            }`}
                          >
                            {course.name}
                          </span>
                          {taskCount > 0 && (
                            <span
                              className={`shrink-0 rounded-full bg-rose-500 font-bold text-white ${
                                stacked ? 'px-1 py-0 text-[9px]' : 'px-1.5 py-0.2 text-[10px]'
                              }`}
                            >
                              {taskCount}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-0.5 space-y-0.5 text-[10px] opacity-85">
                        {course.location && (
                          <div className="flex items-center gap-0.5 truncate">
                            <MapPin className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{course.location}</span>
                          </div>
                        )}
                        {course.teacher && (
                          <div className="flex items-center gap-0.5 truncate">
                            <User className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{course.teacher}</span>
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
