import type { CourseArrangement, ScheduleOverride, Semester } from '../models/schedule.js'
import { applyOverridesToDay } from '../rules/scheduleOverrideRules.js'
import { sectionEndTime, sectionStartTime } from '../rules/scheduleRules.js'
import { addDaysIso } from '../rules/weekRules.js'

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

function formatIcsDateTime(isoDate: string, timeHm: string): string {
  return `${isoDate.replace(/-/g, '')}T${timeHm.replace(':', '')}00`
}

/**
 * 导出标准 RFC 5545 (.ics) iCalendar 日历文件。
 * 逐日展开整个学期并完整应用 ScheduleOverrideRules（放假跳过、调休映射、单周停课与换教室）。
 */
export function generateSemesterIcs(
  semester: Semester,
  arrangements: readonly CourseArrangement[],
  overrides: readonly ScheduleOverride[] = [],
  reminderMinutes = 15,
): string {
  const config = semester.config
  if (!config) {
    throw new Error('学期尚未完成基础配置，无法导出日历')
  }

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FJNU MobileSchedule Desktop//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(semester.displayName)}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
  ]

  const totalDays = config.totalWeeks * 7
  for (let offset = 0; offset < totalDays; offset += 1) {
    const dateIso = addDaysIso(config.firstWeekMonday, offset)
    const effectiveCourses = applyOverridesToDay(
      semester.id,
      config,
      dateIso,
      arrangements,
      overrides,
    )

    for (const course of effectiveCourses) {
      const startHm = sectionStartTime(config, course.startSection)
      const endHm = sectionEndTime(config, course.endSection)
      if (!startHm || !endHm) continue

      const uid = `fjnu-${semester.id}-${course.id}-${dateIso}-${course.startSection}@mobileschedule`
      const descriptionParts: string[] = [`第${course.startSection}-${course.endSection}节`]
      if (course.teacher) descriptionParts.push(`教师：${course.teacher}`)

      lines.push('BEGIN:VEVENT')
      lines.push(`UID:${uid}`)
      lines.push(`DTSTART;TZID=Asia/Shanghai:${formatIcsDateTime(dateIso, startHm)}`)
      lines.push(`DTEND;TZID=Asia/Shanghai:${formatIcsDateTime(dateIso, endHm)}`)
      lines.push(`SUMMARY:${escapeIcsText(course.name)}`)
      if (course.location) {
        lines.push(`LOCATION:${escapeIcsText(course.location)}`)
      }
      lines.push(`DESCRIPTION:${escapeIcsText(descriptionParts.join(' · '))}`)

      if (reminderMinutes > 0) {
        lines.push('BEGIN:VALARM')
        lines.push(`TRIGGER:-PT${reminderMinutes}M`)
        lines.push('ACTION:DISPLAY')
        lines.push(`DESCRIPTION:${escapeIcsText(`即将上课：${course.name}`)}`)
        lines.push('END:VALARM')
      }

      lines.push('END:VEVENT')
    }
  }

  lines.push('END:VCALENDAR')
  return `${lines.join('\r\n')}\r\n`
}
