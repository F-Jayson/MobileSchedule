import { describe, expect, it } from 'vitest'
import { laneHorizontalStyle, layoutOverlappingIntervals } from '../src/index.js'

interface Interval {
  id: string
  startSection: number
  endSection: number
  isActive?: boolean
}

function byId<T extends { item: Interval }>(placements: Array<T>): Record<string, T> {
  const map: Record<string, T> = {}
  for (const placement of placements) map[placement.item.id] = placement
  return map
}

describe('layoutOverlappingIntervals', () => {
  it('两门完全同时间的课程被拆成 2 列', () => {
    const placements = layoutOverlappingIntervals<Interval>([
      { id: 'web', startSection: 1, endSection: 2 },
      { id: 'bigdata', startSection: 1, endSection: 2 },
    ])

    expect(placements).toHaveLength(2)
    expect(placements.map((p) => p.laneCount)).toEqual([2, 2])
    expect(placements.map((p) => p.lane).sort()).toEqual([0, 1])

    const indexed = byId(placements)
    expect(indexed.web.lane).not.toBe(indexed.bigdata.lane)
  })

  it('部分交叠的三门课按连通块正确分列', () => {
    // A:1-2, B:2-3, C:3-4 依次首尾相接，属于同一连通块
    const placements = layoutOverlappingIntervals<Interval>([
      { id: 'A', startSection: 1, endSection: 2 },
      { id: 'B', startSection: 2, endSection: 3 },
      { id: 'C', startSection: 3, endSection: 4 },
    ])

    const indexed = byId(placements)
    expect(placements).toHaveLength(3)
    // A(1-2) 与 B(2-3) 交叠；B(2-3) 与 C(3-4) 交叠；A 与 C 不交叠 -> 最少 2 列
    expect(placements.every((p) => p.laneCount === 2)).toBe(true)
    expect(indexed.A.lane).toBe(indexed.C.lane)
    expect(indexed.B.lane).not.toBe(indexed.A.lane)
  })

  it('完全不交叠的上下午课程各自满宽（laneCount = 1）', () => {
    const placements = layoutOverlappingIntervals<Interval>([
      { id: 'morning', startSection: 1, endSection: 2 },
      { id: 'afternoon', startSection: 5, endSection: 6 },
      { id: 'evening', startSection: 10, endSection: 11 },
    ])

    expect(placements).toHaveLength(3)
    expect(placements.every((p) => p.lane === 0 && p.laneCount === 1)).toBe(true)
  })

  it('三重叠课程全部拆成 3 列', () => {
    const placements = layoutOverlappingIntervals<Interval>([
      { id: 'x', startSection: 3, endSection: 5 },
      { id: 'y', startSection: 3, endSection: 4 },
      { id: 'z', startSection: 4, endSection: 5 },
    ])

    expect(placements.every((p) => p.laneCount === 3)).toBe(true)
    expect(new Set(placements.map((p) => p.lane)).size).toBe(3)
  })

  it('隐藏其中一门后剩余课程恢复满宽（laneCount = 1）', () => {
    const all: Interval[] = [
      { id: 'web', startSection: 1, endSection: 2 },
      { id: 'bigdata', startSection: 1, endSection: 2 },
    ]
    expect(layoutOverlappingIntervals(all).every((p) => p.laneCount === 2)).toBe(true)

    const hiddenIds = new Set(['bigdata'])
    const visible = all.filter((item) => !hiddenIds.has(item.id))
    const placements = layoutOverlappingIntervals(visible)

    expect(placements).toHaveLength(1)
    expect(placements[0].item.id).toBe('web')
    expect(placements[0].lane).toBe(0)
    expect(placements[0].laneCount).toBe(1)
  })

  it('本周课程优先分配到靠左的列，非本周课程排在右侧', () => {
    const placements = layoutOverlappingIntervals<Interval>([
      { id: 'other-week', startSection: 1, endSection: 2, isActive: false },
      { id: 'this-week', startSection: 1, endSection: 2, isActive: true },
    ])

    const indexed = byId(placements)
    expect(indexed['this-week'].lane).toBe(0)
    expect(indexed['other-week'].lane).toBe(1)
  })

  it('空输入返回空结果', () => {
    expect(layoutOverlappingIntervals([])).toEqual([])
  })
})

describe('laneHorizontalStyle', () => {
  it('单列时保留左右各 2px 内缩', () => {
    expect(laneHorizontalStyle(0, 1)).toEqual({
      left: 'calc(0% + 2px)',
      width: 'calc(100% - 4px)',
    })
  })

  it('两列时各占一半并留出中间间距', () => {
    expect(laneHorizontalStyle(1, 2)).toEqual({
      left: 'calc(50% + 2px)',
      width: 'calc(50% - 4px)',
    })
  })

  it('三列时按比例切分', () => {
    const style = laneHorizontalStyle(2, 3)
    const widthPct = Number(/calc\(([\d.]+)% - 4px\)/.exec(style.width)?.[1])
    const leftPct = Number(/calc\(([\d.]+)% \+ 2px\)/.exec(style.left)?.[1])
    expect(widthPct).toBeCloseTo(100 / 3, 6)
    expect(leftPct).toBeCloseTo((2 / 3) * 100, 6)
  })

  it('越界输入被收敛到合法区间', () => {
    expect(laneHorizontalStyle(-5, 0)).toEqual(laneHorizontalStyle(0, 1))
    expect(laneHorizontalStyle(9, 2)).toEqual(laneHorizontalStyle(1, 2))
  })
})
