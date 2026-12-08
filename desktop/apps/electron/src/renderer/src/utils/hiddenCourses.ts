import { useCallback, useMemo, useState } from 'react'

/** 用户自定义隐藏课程排课的 localStorage 键（按学期分桶存储） */
export const HIDDEN_COURSES_STORAGE_KEY = 'fjnu-schedule-hidden-courses-v1'

export type HiddenCourseMap = Record<string, number[]>

function isBrowserStorageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage)
  } catch {
    return false
  }
}

function sanitizeMap(raw: unknown): HiddenCourseMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: HiddenCourseMap = {}
  for (const [semesterKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const ids = value.filter(
      (id): id is number => typeof id === 'number' && Number.isFinite(id),
    )
    if (ids.length > 0) result[semesterKey] = Array.from(new Set(ids))
  }
  return result
}

/** 读取完整的「学期 -> 隐藏课程 ID 列表」映射（容错解析，损坏时回退为空对象） */
export function readHiddenCourseMap(): HiddenCourseMap {
  if (!isBrowserStorageAvailable()) return {}
  try {
    const raw = window.localStorage.getItem(HIDDEN_COURSES_STORAGE_KEY)
    if (!raw) return {}
    return sanitizeMap(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function writeHiddenCourseMap(map: HiddenCourseMap): void {
  if (!isBrowserStorageAvailable()) return
  try {
    window.localStorage.setItem(HIDDEN_COURSES_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // localStorage 写入失败（隐私模式/配额已满）时静默降级为内存状态
  }
}

export interface HiddenCoursesApi {
  hiddenCourseIds: number[]
  hiddenCourseIdSet: ReadonlySet<number>
  hideCourse: (courseId: number) => void
  unhideCourse: (courseId: number) => void
  unhideAll: () => void
  pruneCourses: (existingCourseIds: Iterable<number>) => void
}

/**
 * 按学期维护「用户隐藏的课程排课」集合，并持久化到 localStorage。
 * 切换学期时自动切换到对应学期的隐藏集合，并自动忽略已不存在的 courseId。
 */
export function useHiddenCourses(semesterId: number | null | undefined): HiddenCoursesApi {
  const [map, setMap] = useState<HiddenCourseMap>(() => readHiddenCourseMap())

  const semesterKey = semesterId == null ? null : String(semesterId)

  const update = useCallback((mutate: (current: HiddenCourseMap) => HiddenCourseMap) => {
    setMap((prev) => {
      const next = mutate(prev)
      if (next === prev) return prev
      writeHiddenCourseMap(next)
      return next
    })
  }, [])

  const hiddenCourseIds = useMemo(
    () => (semesterKey ? (map[semesterKey] ?? []) : []),
    [map, semesterKey],
  )

  const hiddenCourseIdSet = useMemo(
    () => new Set<number>(hiddenCourseIds),
    [hiddenCourseIds],
  )

  const hideCourse = useCallback(
    (courseId: number) => {
      if (!semesterKey) return
      update((current) => {
        const existing = current[semesterKey] ?? []
        if (existing.includes(courseId)) return current
        return { ...current, [semesterKey]: [...existing, courseId] }
      })
    },
    [semesterKey, update],
  )

  const unhideCourse = useCallback(
    (courseId: number) => {
      if (!semesterKey) return
      update((current) => {
        const existing = current[semesterKey] ?? []
        if (!existing.includes(courseId)) return current
        const remaining = existing.filter((id) => id !== courseId)
        const next = { ...current }
        if (remaining.length > 0) {
          next[semesterKey] = remaining
        } else {
          delete next[semesterKey]
        }
        return next
      })
    },
    [semesterKey, update],
  )

  const unhideAll = useCallback(() => {
    if (!semesterKey) return
    update((current) => {
      if (!current[semesterKey] || current[semesterKey].length === 0) return current
      const next = { ...current }
      delete next[semesterKey]
      return next
    })
  }, [semesterKey, update])

  const pruneCourses = useCallback(
    (existingCourseIds: Iterable<number>) => {
      if (!semesterKey) return
      const valid = new Set(existingCourseIds)
      update((current) => {
        const existing = current[semesterKey] ?? []
        if (existing.length === 0) return current
        const remaining = existing.filter((id) => valid.has(id))
        if (remaining.length === existing.length) return current
        const next = { ...current }
        if (remaining.length > 0) {
          next[semesterKey] = remaining
        } else {
          delete next[semesterKey]
        }
        return next
      })
    },
    [semesterKey, update],
  )

  return {
    hiddenCourseIds,
    hiddenCourseIdSet,
    hideCourse,
    unhideCourse,
    unhideAll,
    pruneCourses,
  }
}


