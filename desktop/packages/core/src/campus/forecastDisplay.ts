import type { ForecastCourseItem } from './forecastSchedule.js'

/**
 * 同一门课程在同一时段可能因为不同周次的授课教师或上课地点变化，被历史档案拆成多条安排。
 * 前瞻课表按「课程名 + 星期 + 起止节次」把**周次互不重叠**的分段合并成一条，避免同一张课表里
 * 并排出现多张同名卡片。
 *
 * 不同节次的同名课程（例如一周两次课）不会被合并；周次重叠的同名同时段记录视为并行分班，
 * 仍并排展示。
 */
export interface MergedForecastCourse {
  /** 稳定的内容键，用于课表隐藏项与 React key */
  key: string
  name: string
  dayOfWeek: number
  startSection: number
  endSection: number
  /** 所有分段的周次并集，升序去重 */
  weeks: number[]
  /** 所有分段出现过的教师，按首次出现顺序去重 */
  teachers: string[]
  /** 所有分段出现过的地点，按首次出现顺序去重 */
  locations: string[]
  sourceClassNames: string[]
  matchedClassCount: number
  totalSiblingClasses: number
  isCommonRequired: boolean
  /** 原始分段，按最早周次排序，供详情弹层逐段展示 */
  segments: ForecastCourseItem[]
}

function uniqueNonEmpty(values: Array<string | null | undefined>): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const trimmed = value?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function earliestWeek(item: ForecastCourseItem): number {
  return item.arrangement.weeks.length > 0 ? Math.min(...item.arrangement.weeks) : Number.MAX_SAFE_INTEGER
}

function weeksOverlap(a: readonly number[], b: readonly number[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  const set = new Set(a)
  return b.some((week) => set.has(week))
}

function mergeBucket(
  segments: ForecastCourseItem[],
  groupKey: string,
  bucketIndex: number,
  bucketCount: number,
): MergedForecastCourse {
  const sorted = [...segments].sort((a, b) => earliestWeek(a) - earliestWeek(b))
  const first = sorted[0].arrangement
  const weeks = Array.from(
    new Set(sorted.flatMap((item) => item.arrangement.weeks.filter((week) => week > 0))),
  ).sort((a, b) => a - b)
  const teachers = uniqueNonEmpty(sorted.map((item) => item.arrangement.teacher))
  const locations = uniqueNonEmpty(sorted.map((item) => item.arrangement.location))
  const sourceClassNames = uniqueNonEmpty(sorted.flatMap((item) => item.sourceClassNames))
  return {
    key:
      bucketCount > 1
        ? `forecast-merged:${groupKey}#${bucketIndex}`
        : `forecast-merged:${groupKey}`,
    name: first.name,
    dayOfWeek: first.dayOfWeek,
    startSection: first.startSection,
    endSection: first.endSection,
    weeks,
    teachers,
    locations,
    sourceClassNames,
    matchedClassCount: Math.max(...sorted.map((item) => item.matchedClassCount)),
    totalSiblingClasses: Math.max(...sorted.map((item) => item.totalSiblingClasses)),
    isCommonRequired: sorted.every((item) => item.isCommonRequired),
    segments: sorted,
  }
}

export function mergeForecastCourseSegments(
  courses: readonly ForecastCourseItem[],
): MergedForecastCourse[] {
  const groups = new Map<string, ForecastCourseItem[]>()
  for (const course of courses) {
    const { name, dayOfWeek, startSection, endSection } = course.arrangement
    const groupKey = [name, dayOfWeek, startSection, endSection].join('|')
    const existing = groups.get(groupKey)
    if (existing) existing.push(course)
    else groups.set(groupKey, [course])
  }

  const merged: MergedForecastCourse[] = []
  for (const [groupKey, items] of groups) {
    // 周次互不重叠的分段才是同一门课的先后安排；周次重叠说明是并行分班，
    // 继续并排展示，不能合并成一张卡片。
    const buckets: ForecastCourseItem[][] = []
    for (const item of [...items].sort((a, b) => earliestWeek(a) - earliestWeek(b))) {
      const bucket = buckets.find((candidate) =>
        candidate.every((existing) => !weeksOverlap(existing.arrangement.weeks, item.arrangement.weeks)),
      )
      if (bucket) bucket.push(item)
      else buckets.push([item])
    }
    buckets.forEach((bucket, index) => {
      merged.push(mergeBucket(bucket, groupKey, index, buckets.length))
    })
  }
  return merged
}
