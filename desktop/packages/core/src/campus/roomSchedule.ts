import type { ParsedClassTimetableArchive } from '../importer/classTimetableJsonlParser.js'
import { convertClassEntryToParsedSchedule } from '../importer/classTimetableJsonlParser.js'

export interface RoomScheduleSlot {
  id: string
  roomName: string
  campus: string
  courseName: string
  teacher: string | null
  dayOfWeek: number
  startSection: number
  endSection: number
  weeks: number[]
  classNames: string[]
}

export interface IndexedRoomSummary {
  roomName: string
  campus: string
  building: string
  slotCount: number
  courseNamesCount: number
}

export interface IndexedRoomDetail extends IndexedRoomSummary {
  slots: RoomScheduleSlot[]
}

export interface RoomScheduleIndex {
  totalRooms: number
  campuses: string[]
  rooms: IndexedRoomDetail[]
}

export interface RoomIndexOverview {
  loaded: boolean
  sourceFilePath: string | null
  totalRooms: number
  campuses: string[]
  buildings: string[]
}

/** 从教室名（如 致广1-104 / 笃行2-301 / 16#-203 / 旗山理工3-201）推断楼栋名 */
export function inferBuildingFromRoomName(roomName: string): string {
  const cleaned = roomName.trim()
  if (!cleaned) return '未分类楼栋'
  const prefixMatch = /^([\u4e00-\u9fa5A-Za-z]+(?:楼|馆|厅|场)?|\d+#)/.exec(cleaned)
  if (prefixMatch?.[1]) {
    return prefixMatch[1]
  }
  const dashIdx = cleaned.indexOf('-')
  if (dashIdx > 0) return cleaned.slice(0, dashIdx)
  return '其他场地'
}

/**
 * 从全校班级课表档案反建教室维度倒排索引，自动合并合班大课（合并同教室同时段同名同教师课程并保留全部班级名单）。
 */
export function buildRoomScheduleIndex(archive: ParsedClassTimetableArchive): RoomScheduleIndex {
  const roomMap = new Map<
    string,
    {
      roomName: string
      campus: string
      building: string
      slotMap: Map<string, RoomScheduleSlot>
    }
  >()
  const campusSet = new Set<string>()

  for (const entry of archive.entries) {
    if (entry.courses.length === 0) continue
    let parsed
    try {
      parsed = convertClassEntryToParsedSchedule(entry)
    } catch {
      continue
    }

    for (const candidate of parsed.candidates) {
      const roomName = candidate.draft.location?.trim()
      if (!roomName) continue
      const campus = entry.campus.trim() || '未分类校区'
      campusSet.add(campus)

      // 教室名在不同校区会重复（如两个校区都有「笃行1-101」），
      // 只按 roomName 建索引会把两个校区的排课混进同一条记录，因此用「校区 + 教室名」作键。
      const roomKey = `${campus}\u0000${roomName}`
      let roomBucket = roomMap.get(roomKey)
      if (!roomBucket) {
        roomBucket = {
          roomName,
          campus,
          building: inferBuildingFromRoomName(roomName),
          slotMap: new Map(),
        }
        roomMap.set(roomKey, roomBucket)
      }

      const weeksKey = candidate.draft.weeks.join(',')
      const dedupeKey = [
        candidate.draft.dayOfWeek,
        candidate.draft.startSection,
        candidate.draft.endSection,
        candidate.draft.name,
        candidate.draft.teacher ?? '',
        weeksKey,
      ].join('|')

      const existing = roomBucket.slotMap.get(dedupeKey)
      if (existing) {
        if (!existing.classNames.includes(entry.className)) {
          existing.classNames.push(entry.className)
        }
      } else {
        roomBucket.slotMap.set(dedupeKey, {
          id: `${campus}/${roomName}:${roomBucket.slotMap.size + 1}`,
          roomName,
          campus: roomBucket.campus,
          courseName: candidate.draft.name,
          teacher: candidate.draft.teacher ?? null,
          dayOfWeek: candidate.draft.dayOfWeek,
          startSection: candidate.draft.startSection,
          endSection: candidate.draft.endSection,
          weeks: [...candidate.draft.weeks],
          classNames: [entry.className],
        })
      }
    }
  }

  const rooms: IndexedRoomDetail[] = Array.from(roomMap.values())
    .map((bucket) => {
      const slots = Array.from(bucket.slotMap.values()).sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek ||
          a.startSection - b.startSection ||
          a.endSection - b.endSection ||
          a.courseName.localeCompare(b.courseName),
      )
      const uniqueCourseNames = new Set(slots.map((s) => s.courseName))
      return {
        roomName: bucket.roomName,
        campus: bucket.campus,
        building: bucket.building,
        slotCount: slots.length,
        courseNamesCount: uniqueCourseNames.size,
        slots,
      }
    })
    .sort((a, b) => b.slotCount - a.slotCount || a.roomName.localeCompare(b.roomName))

  return {
    totalRooms: rooms.length,
    campuses: Array.from(campusSet).sort(),
    rooms,
  }
}
