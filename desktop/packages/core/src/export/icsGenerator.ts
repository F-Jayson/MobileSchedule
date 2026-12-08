import type { CourseArrangement, ScheduleOverride, Semester } from '../models/schedule.js'
import { applyOverridesToDay } from '../rules/scheduleOverrideRules.js'
import { sectionEndTime, sectionStartTime } from '../rules/scheduleRules.js'
import { addDaysIso } from '../rules/weekRules.js'

/** RFC 5545 §3.1：内容行不超过 75 个八位组（UTF-8 字节），超出部分折到下一行并以单个空格开头。 */
const ICS_LINE_FOLD_LIMIT = 75

const encoder = new TextEncoder()

/**
 * Asia/Shanghai 固定 +08:00（1986 年后中国不再实行夏令时）。
 * 输出 VTIMEZONE 是为了让 Outlook / Exchange 等客户端正确处理带 TZID 的时间，
 * 否则它们会把 `DTSTART;TZID=Asia/Shanghai` 当作本地时间，产生 8 小时偏移。
 */
const ASIA_SHANGHAI_VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Shanghai',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0800',
  'TZOFFSETTO:+0800',
  'TZNAME:CST',
  'END:STANDARD',
  'END:VTIMEZONE',
] as const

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

/** 按 UTF-8 字节折行，且不切断多字节字符。 */
function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= ICS_LINE_FOLD_LIMIT) {
    return line
  }
  const chunks: string[] = []
  let current = ''
  let currentBytes = 0
  let limit = ICS_LINE_FOLD_LIMIT
  for (const char of line) {
    const charBytes = encoder.encode(char).length
    if (currentBytes + charBytes > limit) {
      chunks.push(current)
      current = ''
      currentBytes = 0
      // 续行以单个空格开头，占用 1 个字节
      limit = ICS_LINE_FOLD_LIMIT - 1
    }
    current += char
    currentBytes += charBytes
  }
  if (current.length > 0) {
    chunks.push(current)
  }
  return chunks.join('\r\n ')
}

/** RFC 5545 §3.3.5 DATE-TIME（UTC）：YYYYMMDDTHHMMSSZ */
function formatUtcStamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return [
    String(now.getUTCFullYear()).padStart(4, '0'),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    'T',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
    'Z',
  ].join('')
}

export interface IcsExportOptions {
  /** 注入固定时间便于测试 DTSTAMP；默认取当前时刻。 */
  now?: Date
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
  options: IcsExportOptions = {},
): string {
  const config = semester.config
  if (!config) {
    throw new Error('学期尚未完成基础配置，无法导出日历')
  }
  if (config.sectionTimes.length === 0) {
    throw new Error('学期尚未配置作息时间，无法导出日历，请先补全每节课的起止时间')
  }

  const dtstamp = formatUtcStamp(options.now ?? new Date())

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FJNU MobileSchedule Desktop//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(semester.displayName)}`,
    'X-WR-TIMEZONE:Asia/Shanghai',
    ...ASIA_SHANGHAI_VTIMEZONE,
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
      lines.push(`DTSTAMP:${dtstamp}`)
      lines.push('SEQUENCE:0')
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
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}
