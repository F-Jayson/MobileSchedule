import { z } from 'zod'

const CampusRoomSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  campus: z.string().default('未知校区'),
  building: z.string().default('未知楼栋'),
  category: z.string().default('普通教室'),
  capacity: z.number().int().nullable().optional(),
  coverage: z.string().optional().default('VERIFIED'),
})

const OccupancyCellSchema = z.object({
  week: z.number().int().min(1).max(60),
  dayOfWeek: z.number().int().min(1).max(7),
  section: z.number().int().min(1).max(99),
})

export const CampusSnapshotSchema = z.object({
  formatVersion: z.number().int().default(1),
  academicYear: z.string().optional().default(''),
  term: z.number().int().optional().default(1),
  verifiedWeeks: z.array(z.number().int()).optional().default([]),
  verifiedSections: z.array(z.number().int()).optional().default([]),
  rooms: z.array(CampusRoomSchema),
  occupancy: z.record(z.string(), z.array(OccupancyCellSchema)).default({}),
})

export type CampusRoom = z.infer<typeof CampusRoomSchema>
export type CampusSnapshot = z.infer<typeof CampusSnapshotSchema>

export interface RoomFinderQuery {
  week: number
  dayOfWeek: number
  sections: number[]
  campus?: string
  building?: string
  keyword?: string
}

export interface RoomFinderResult {
  matchedRooms: CampusRoom[]
  totalRooms: number
  weekVerified: boolean
  sectionsVerified: boolean
}

export function parseCampusSnapshot(rawJson: string): CampusSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('空教室快照不是有效的 JSON 格式')
  }
  const res = CampusSnapshotSchema.safeParse(parsed)
  if (!res.success) {
    throw new Error(`空教室快照格式校验失败：${res.error.issues[0]?.message ?? '结构不符'}`)
  }
  return res.data
}

/** 查询在指定周次、星期与全部目标节次均未见排课占用的教室列表 */
export function findFreeRooms(
  snapshot: CampusSnapshot,
  query: RoomFinderQuery,
): RoomFinderResult {
  const uniqueSections = Array.from(new Set(query.sections)).sort((a, b) => a - b)
  const keyword = query.keyword?.trim().toLowerCase() ?? ''

  const matchedRooms = snapshot.rooms.filter((room) => {
    if (query.campus && query.campus !== 'ALL' && room.campus !== query.campus) {
      return false
    }
    if (query.building && query.building !== 'ALL' && room.building !== query.building) {
      return false
    }
    if (keyword) {
      const hay = `${room.name} ${room.building} ${room.campus} ${room.category}`.toLowerCase()
      if (!hay.includes(keyword)) return false
    }
    if (uniqueSections.length === 0) return true

    const roomCells = snapshot.occupancy[room.id] ?? []
    const occupiedSections = new Set(
      roomCells
        .filter((c) => c.week === query.week && c.dayOfWeek === query.dayOfWeek)
        .map((c) => c.section),
    )
    return uniqueSections.every((sec) => !occupiedSections.has(sec))
  })

  matchedRooms.sort((a, b) => a.campus.localeCompare(b.campus) || a.building.localeCompare(b.building) || a.name.localeCompare(b.name))

  return {
    matchedRooms,
    totalRooms: snapshot.rooms.length,
    weekVerified:
      snapshot.verifiedWeeks.length === 0 || snapshot.verifiedWeeks.includes(query.week),
    sectionsVerified:
      snapshot.verifiedSections.length === 0 ||
      uniqueSections.every((s) => snapshot.verifiedSections.includes(s)),
  }
}
