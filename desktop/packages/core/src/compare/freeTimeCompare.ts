import type { CourseArrangement } from '../models/schedule.js'

export interface CompareParticipant {
  id: string
  name: string
  arrangements: CourseArrangement[]
}

export interface CompareCellStatus {
  dayOfWeek: number
  section: number
  allFree: boolean
  busyParticipants: Array<{ participantName: string; courseName: string }>
}

export interface FreeSpanSummary {
  dayOfWeek: number
  startSection: number
  endSection: number
}

export interface FreeTimeCompareResult {
  week: number
  totalSections: number
  cells: CompareCellStatus[]
  commonFreeSpans: FreeSpanSummary[]
}

/** 计算多名参与者在指定周次的共同空闲时段网格与连续空闲区间 */
export function computeCommonFreeSlots(
  participants: readonly CompareParticipant[],
  week: number,
  totalSections = 12,
): FreeTimeCompareResult {
  const cells: CompareCellStatus[] = []
  const commonFreeSpans: FreeSpanSummary[] = []

  for (let day = 1; day <= 7; day += 1) {
    let spanStart: number | null = null

    for (let sec = 1; sec <= totalSections; sec += 1) {
      const busyParticipants: Array<{ participantName: string; courseName: string }> = []
      for (const participant of participants) {
        const hit = participant.arrangements.find(
          (c) =>
            c.dayOfWeek === day &&
            c.weeks.includes(week) &&
            sec >= c.startSection &&
            sec <= c.endSection,
        )
        if (hit) {
          busyParticipants.push({ participantName: participant.name, courseName: hit.name })
        }
      }

      const allFree = participants.length > 0 && busyParticipants.length === 0
      cells.push({ dayOfWeek: day, section: sec, allFree, busyParticipants })

      if (allFree) {
        if (spanStart === null) spanStart = sec
      } else if (spanStart !== null) {
        commonFreeSpans.push({ dayOfWeek: day, startSection: spanStart, endSection: sec - 1 })
        spanStart = null
      }
    }

    if (spanStart !== null) {
      commonFreeSpans.push({
        dayOfWeek: day,
        startSection: spanStart,
        endSection: totalSections,
      })
    }
  }

  return {
    week,
    totalSections,
    cells,
    commonFreeSpans,
  }
}
