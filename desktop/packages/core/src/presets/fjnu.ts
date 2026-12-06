import type { SectionTime } from '../models/schedule.js'

/** 福建师范大学标准 12 节作息时间预设 */
export const FJNU_DEFAULT_SECTION_TIMES: readonly SectionTime[] = [
  { section: 1, start: '08:20', end: '09:05' },
  { section: 2, start: '09:15', end: '10:00' },
  { section: 3, start: '10:20', end: '11:05' },
  { section: 4, start: '11:15', end: '12:00' },
  { section: 5, start: '14:00', end: '14:45' },
  { section: 6, start: '14:55', end: '15:40' },
  { section: 7, start: '15:50', end: '16:35' },
  { section: 8, start: '16:45', end: '17:30' },
  { section: 9, start: '18:30', end: '19:15' },
  { section: 10, start: '19:25', end: '20:10' },
  { section: 11, start: '20:20', end: '21:05' },
  { section: 12, start: '21:15', end: '22:00' },
] as const

export const FJNU_DEFAULT_TOTAL_WEEKS = 20
export const FJNU_DEFAULT_TOTAL_SECTIONS = 12
