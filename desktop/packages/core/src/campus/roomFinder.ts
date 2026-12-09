import { z } from 'zod'

const CampusRoomSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  campus: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : '未分类校区')),
  building: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : '未分类楼栋')),
  category: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : '普通教室')),
  capacity: z.number().int().nullable().optional(),
  coverage: z.string().optional().default('VERIFIED'),
}).passthrough()

const OccupancyCellSchema = z.object({
  week: z.number().int().min(1).max(60),
  dayOfWeek: z.number().int().min(1).max(7),
  section: z.number().int().min(1).max(99),
})

export type OccupancyCell = z.infer<typeof OccupancyCellSchema>

/** 兼容紧凑字符串（"1:3:3,1:3:4,..."）与对象数组两种 occupancy 表达 */
const OccupancyEntrySchema = z.union([z.string(), z.array(OccupancyCellSchema)])

/** 单份空教室快照允许的教室条数上限：防止异常档案把渲染与内存拖垮。 */
export const MAX_CAMPUS_ROOMS = 20_000
/** occupancy 键（按教室 id 索引）数量上限。 */
export const MAX_CAMPUS_OCCUPANCY_KEYS = 40_000

export const CampusSnapshotSchema = z
  .object({
    formatVersion: z.number().int().default(1),
    academicYear: z.string().optional().default(''),
    term: z.number().int().optional().default(1),
    verifiedWeeks: z.array(z.number().int()).max(200).optional().default([]),
    verifiedSections: z.array(z.number().int()).max(200).optional().default([]),
    rooms: z.array(CampusRoomSchema).max(MAX_CAMPUS_ROOMS),
    occupancy: z
      .record(z.string(), OccupancyEntrySchema)
      .refine((record) => Object.keys(record).length <= MAX_CAMPUS_OCCUPANCY_KEYS, {
        message: `occupancy 条目过多，单份快照上限 ${MAX_CAMPUS_OCCUPANCY_KEYS} 条`,
      })
      .default({}),
  })
  // 保留未知字段：Android 端 CampusSnapshotCodec 会写入 sourceDigest / sourceFingerprints 等，
  // 桌面端原样透传才能保证两端快照互通（见 campusViews.test.ts 的 lossless passthrough 用例）。
  .passthrough()

export type CampusRoom = z.infer<typeof CampusRoomSchema>
export type CampusSnapshot = z.infer<typeof CampusSnapshotSchema>

export interface RoomFinderQuery {
  week: number
  dayOfWeek: number
  sections: number[]
  campus?: string
  building?: string
  keyword?: string
  onlyCoveredRooms?: boolean
}

export interface RoomFinderResult {
  matchedRooms: CampusRoom[]
  totalRooms: number
  weekVerified: boolean
  sectionsVerified: boolean
}

/** 将紧凑字符串 "1:3:3,1:3:4" 或 OccupancyCell[] 统一提取为目标 (week, dayOfWeek) 的已占用节次集合 */
export function extractOccupiedSections(
  entry: string | readonly OccupancyCell[] | undefined,
  targetWeek: number,
  targetDayOfWeek: number,
): Set<number> {
  const occupied = new Set<number>()
  if (!entry) return occupied

  if (typeof entry === 'string') {
    const prefix = `${targetWeek}:${targetDayOfWeek}:`
    const tokens = entry.split(',')
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i].trim()
      if (!token.startsWith(prefix)) continue
      const sec = Number(token.slice(prefix.length))
      if (Number.isInteger(sec) && sec >= 1) {
        occupied.add(sec)
      }
    }
    return occupied
  }

  for (const cell of entry) {
    if (cell.week === targetWeek && cell.dayOfWeek === targetDayOfWeek) {
      occupied.add(cell.section)
    }
  }
  return occupied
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
    if (query.onlyCoveredRooms && room.coverage === 'NO_SCHEDULE_COVERAGE') {
      return false
    }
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

    const occupiedSections = extractOccupiedSections(
      snapshot.occupancy[room.id],
      query.week,
      query.dayOfWeek,
    )
    return uniqueSections.every((sec) => !occupiedSections.has(sec))
  })

  matchedRooms.sort(
    (a, b) =>
      a.campus.localeCompare(b.campus) ||
      a.building.localeCompare(b.building) ||
      a.name.localeCompare(b.name),
  )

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
