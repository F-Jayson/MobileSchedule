import { describe, expect, it } from 'vitest'
import {
  mergeForecastCourseSegments,
  type ForecastCourseItem,
} from '../src/index.js'

function course(params: {
  name: string
  day: number
  start: number
  end: number
  weeks: number[]
  teacher?: string | null
  location?: string | null
  id?: number
  matched?: number
  total?: number
  common?: boolean
  sources?: string[]
}): ForecastCourseItem {
  return {
    arrangement: {
      id: params.id ?? 1,
      semesterId: 0,
      name: params.name,
      teacher: params.teacher ?? null,
      location: params.location ?? null,
      dayOfWeek: params.day,
      startSection: params.start,
      endSection: params.end,
      weeks: params.weeks,
      originType: 'SCHOOL_IMPORT',
    },
    sourceClassNames: params.sources ?? ['2023级软件工程4班'],
    matchedClassCount: params.matched ?? 1,
    totalSiblingClasses: params.total ?? 1,
    isCommonRequired: params.common ?? true,
  }
}

describe('mergeForecastCourseSegments', () => {
  it('同一课程同一时段的不同周次分段合并为一条', () => {
    const merged = mergeForecastCourseSegments([
      course({
        name: '软件项目研发实践（3）',
        day: 6,
        start: 5,
        end: 6,
        weeks: [1, 2, 3, 4],
        teacher: '林坚',
        location: '理工楼1-105',
        id: 11,
      }),
      course({
        name: '软件项目研发实践（3）',
        day: 6,
        start: 5,
        end: 6,
        weeks: [5, 6, 7, 8],
        teacher: '顾西山',
        location: '理工楼1-411',
        id: 12,
      }),
      course({
        name: '软件项目研发实践（3）',
        day: 6,
        start: 5,
        end: 6,
        weeks: [9, 10],
        teacher: '林坚',
        location: '理工楼1-105',
        id: 13,
      }),
    ])

    expect(merged).toHaveLength(1)
    const item = merged[0]
    expect(item.segments).toHaveLength(3)
    expect(item.weeks).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(item.teachers).toEqual(['林坚', '顾西山'])
    expect(item.locations).toEqual(['理工楼1-105', '理工楼1-411'])
  })

  it('不同节次的同名课程保持独立', () => {
    const merged = mergeForecastCourseSegments([
      course({ name: '数据挖掘与大数据', day: 1, start: 1, end: 2, weeks: [1, 2], id: 1 }),
      course({ name: '数据挖掘与大数据', day: 1, start: 3, end: 4, weeks: [1, 2], id: 2 }),
    ])

    expect(merged).toHaveLength(2)
    expect(merged.map((item) => item.startSection)).toEqual([1, 3])
  })

  it('不同课程名称不会合并', () => {
    const merged = mergeForecastCourseSegments([
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [1, 2], id: 1 }),
      course({ name: '软件项目研发实践（3）', day: 5, start: 5, end: 6, weeks: [1, 2], id: 2 }),
    ])

    expect(merged).toHaveLength(2)
  })

  it('教师与地点去重且按最早周次排序', () => {
    const merged = mergeForecastCourseSegments([
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [3, 4], teacher: '张永平', location: '笃行1-308', id: 1 }),
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [1, 2], teacher: '张永平', location: '笃行1-311', id: 2 }),
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [5, 6], teacher: '林坚', location: '笃行1-308', id: 3 }),
    ])

    const item = merged[0]
    expect(item.teachers).toEqual(['张永平', '林坚'])
    expect(item.locations).toEqual(['笃行1-311', '笃行1-308'])
    // 分段按最早周次排序，详情弹层可直接顺序阅读
    expect(item.segments.map((segment) => segment.arrangement.id)).toEqual([2, 1, 3])
  })

  it('共修标记取全部分段的交集，覆盖率取最大值', () => {
    const merged = mergeForecastCourseSegments([
      course({ name: '高等数学', day: 2, start: 1, end: 2, weeks: [1], matched: 4, total: 4, common: true, id: 1 }),
      course({ name: '高等数学', day: 2, start: 1, end: 2, weeks: [2], matched: 2, total: 4, common: false, id: 2 }),
    ])

    const item = merged[0]
    expect(item.isCommonRequired).toBe(false)
    expect(item.matchedClassCount).toBe(4)
    expect(item.totalSiblingClasses).toBe(4)
  })

  it('周次重叠的同名同时段记录视为并行分班，保持独立', () => {
    const merged = mergeForecastCourseSegments([
      course({
        name: '软件项目研发实践（3）',
        day: 3,
        start: 1,
        end: 4,
        weeks: [8, 9, 10, 11, 12, 13, 14, 15, 16],
        teacher: '彭厚颀',
        location: '理工楼1-413',
        id: 1,
      }),
      course({
        name: '软件项目研发实践（3）',
        day: 3,
        start: 1,
        end: 4,
        weeks: [8, 9, 10, 11, 12, 13, 14, 15, 16],
        teacher: '林立',
        location: '计网楼202',
        id: 2,
      }),
    ])

    expect(merged).toHaveLength(2)
    expect(merged[0].key).not.toBe(merged[1].key)
  })

  it('合并键稳定且只包含课程与时段信息', () => {
    const merged = mergeForecastCourseSegments([
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [1], id: 1 }),
      course({ name: '软件项目管理', day: 5, start: 5, end: 6, weeks: [2], id: 2 }),
    ])

    expect(merged[0].key).toBe('forecast-merged:软件项目管理|5|5|6')
  })
})
