import type { FirstDayOfWeek, SemesterConfig, WeekPosition } from '../models/schedule.js'

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** 将 YYYY-MM-DD 解析为 UTC 零点天数，避免本地夏令时与时区偏移 */
export function parseIsoDateToUtcDay(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!match) {
    throw new Error(`Invalid ISO date: ${isoDate}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utcMs = Date.UTC(year, month - 1, day)
  const verify = new Date(utcMs)
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() !== month - 1 ||
    verify.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: ${isoDate}`)
  }
  return Math.floor(utcMs / MS_PER_DAY)
}

/** 将 UTC 天数格式化回 YYYY-MM-DD */
export function formatUtcDayToIsoDate(utcDay: number): string {
  const date = new Date(utcDay * MS_PER_DAY)
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  return formatUtcDayToIsoDate(parseIsoDateToUtcDay(isoDate) + deltaDays)
}

export function diffDaysIso(fromIsoDate: string, toIsoDate: string): number {
  return parseIsoDateToUtcDay(toIsoDate) - parseIsoDateToUtcDay(fromIsoDate)
}

/** 将 HH:mm 转为当天分钟数（0..1439），格式非法返回 null */
export function parseTimeHmToMinutes(timeHm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeHm.trim())
  if (!match) {
    return null
  }
  return Number(match[1]) * 60 + Number(match[2])
}

/** 将当天分钟数格式化为 HH:mm */
export function formatMinutesToTimeHm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.trunc(totalMinutes)))
  const hours = String(Math.floor(clamped / 60)).padStart(2, '0')
  const minutes = String(clamped % 60).padStart(2, '0')
  return `${hours}:${minutes}`
}

/** 计算给定日期相对于学期配置的周次位置（支持周一或周日作为每周起始日） */
export function calculateWeekPosition(
  config: Pick<SemesterConfig, 'firstWeekMonday' | 'totalWeeks'>,
  targetIsoDate: string,
  firstDayOfWeek: FirstDayOfWeek = 'MONDAY',
): WeekPosition {
  const startDay =
    parseIsoDateToUtcDay(config.firstWeekMonday) - (firstDayOfWeek === 'SUNDAY' ? 1 : 0)
  const targetDay = parseIsoDateToUtcDay(targetIsoDate)
  const diffDays = targetDay - startDay
  if (diffDays < 0) {
    return { kind: 'before_semester' }
  }
  const week = Math.floor(diffDays / 7) + 1
  if (week > config.totalWeeks) {
    return { kind: 'after_semester' }
  }
  return { kind: 'in_semester', week }
}

/** 返回 1(周一) .. 7(周日) */
export function isoWeekday(isoDate: string): number {
  const dayIndex = parseIsoDateToUtcDay(isoDate)
  const jsDay = new Date(dayIndex * MS_PER_DAY).getUTCDay()
  return jsDay === 0 ? 7 : jsDay
}

/** 获取指定日期所在本地时区的 YYYY-MM-DD 字符串 */
export function formatLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 获取指定日期所在本地时区的 HH:mm 字符串 */
export function formatLocalTimeHm(date: Date = new Date()): string {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}
