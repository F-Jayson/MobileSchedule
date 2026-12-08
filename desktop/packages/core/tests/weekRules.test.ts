import { describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  FJNU_DEFAULT_TOTAL_SECTIONS,
  calculateWeekPosition,
  isoWeekday,
  parseIsoDateToUtcDay,
} from '../src/index.js'

describe('FJNU preset and weekRules', () => {
  it('provides 12 sequential FJNU section times starting at 08:20', () => {
    expect(FJNU_DEFAULT_SECTION_TIMES).toHaveLength(FJNU_DEFAULT_TOTAL_SECTIONS)
    expect(FJNU_DEFAULT_SECTION_TIMES[0]).toEqual({ section: 1, start: '08:20', end: '09:05' })
    expect(FJNU_DEFAULT_SECTION_TIMES[11]).toEqual({ section: 12, start: '21:15', end: '22:00' })
  })

  it('computes before, in, and after semester positions accurately', () => {
    const config = { firstWeekMonday: '2026-09-07', totalWeeks: 20 }

    expect(calculateWeekPosition(config, '2026-09-06')).toEqual({ kind: 'before_semester' })
    expect(calculateWeekPosition(config, '2026-09-07')).toEqual({ kind: 'in_semester', week: 1 })
    expect(calculateWeekPosition(config, '2026-09-13')).toEqual({ kind: 'in_semester', week: 1 })
    expect(calculateWeekPosition(config, '2026-09-14')).toEqual({ kind: 'in_semester', week: 2 })
    expect(calculateWeekPosition(config, '2027-01-24')).toEqual({ kind: 'in_semester', week: 20 })
    expect(calculateWeekPosition(config, '2027-01-25')).toEqual({ kind: 'after_semester' })
  })

  it('computes ISO weekday (1=Mon .. 7=Sun) and rejects invalid calendar dates', () => {
    expect(isoWeekday('2026-09-07')).toBe(1)
    expect(isoWeekday('2026-09-13')).toBe(7)
    expect(() => parseIsoDateToUtcDay('2026-02-30')).toThrow()
  })
})
