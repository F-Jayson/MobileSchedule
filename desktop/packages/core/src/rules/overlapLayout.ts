/**
 * 重叠课程纵向分栏布局算法（纯函数，供个人周课表与只读周课表共用）。
 *
 * 输入同一星期（同一天）内的若干节次区间，输出每张卡片应处的竖向列（lane）
 * 与所在连通块的总列数（laneCount）：
 *  - 同一时间段互无交集的卡片各自独占整块（laneCount = 1，100% 满宽）；
 *  - 存在时间交集（含首尾相接同一节次）的卡片按连通块统一分列（laneCount >= 2）；
 *  - 分列算法保证同一 lane 内的卡片区间互不交叠，因此渲染时不会互相遮挡。
 */

export interface OverlapLayoutInput {
  /** 起始节次（含） */
  startSection: number
  /** 结束节次（含） */
  endSection: number
  /** 是否为本周生效课程（true 优先排在左侧列，视觉上更强调） */
  isActive?: boolean
}

export interface OverlapLanePlacement<T extends OverlapLayoutInput> {
  item: T
  /** 竖向列索引，从 0 开始 */
  lane: number
  /** 该卡片所在连通块的总列数，用于计算宽度：width = 100 / laneCount */
  laneCount: number
}

interface NormalizedEntry<T extends OverlapLayoutInput> {
  item: T
  start: number
  end: number
  isActive: boolean
}

/**
 * 对一天内的课程区间做连通块分列，返回带 lane / laneCount 的定位结果。
 *
 * 排序规则：本周课程优先 -> 起始节次升序 -> 结束节次降序（稳定排序保留其余相对顺序），
 * 这样同一连通块内较早、较长的课程会被优先分配到靠左的列。
 */
export function layoutOverlappingIntervals<T extends OverlapLayoutInput>(
  items: readonly T[],
): Array<OverlapLanePlacement<T>> {
  if (items.length === 0) return []

  const normalized: Array<NormalizedEntry<T>> = items.map((item) => ({
    item,
    start: Math.min(item.startSection, item.endSection),
    end: Math.max(item.startSection, item.endSection),
    isActive: item.isActive !== false,
  }))

  normalized.sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) || a.start - b.start || b.end - a.end,
  )

  const placements: Array<OverlapLanePlacement<T>> = []

  // 按节次区间划分互不重叠的连通块，每块独立分列以最大化卡片宽度
  let cluster: Array<NormalizedEntry<T>> = []
  let clusterEnd = Number.NEGATIVE_INFINITY

  const flushCluster = () => {
    if (cluster.length === 0) return
    const laneEnds: number[] = []
    const assigned: Array<{ entry: NormalizedEntry<T>; lane: number }> = []

    for (const entry of cluster) {
      let lane = laneEnds.findIndex((endSection) => endSection < entry.start)
      if (lane === -1) {
        lane = laneEnds.length
        laneEnds.push(entry.end)
      } else {
        laneEnds[lane] = entry.end
      }
      assigned.push({ entry, lane })
    }

    const laneCount = Math.max(1, laneEnds.length)
    for (const { entry, lane } of assigned) {
      placements.push({ item: entry.item, lane, laneCount })
    }
    cluster = []
    clusterEnd = Number.NEGATIVE_INFINITY
  }

  for (const entry of normalized) {
    if (cluster.length === 0) {
      cluster = [entry]
      clusterEnd = entry.end
    } else if (entry.start <= clusterEnd) {
      cluster.push(entry)
      clusterEnd = Math.max(clusterEnd, entry.end)
    } else {
      flushCluster()
      cluster = [entry]
      clusterEnd = entry.end
    }
  }
  flushCluster()

  return placements
}

/** 计算分栏卡片的水平定位样式（left / width 百分比），laneCount = 1 时等价于左右各留 2px 内缩 */
export function laneHorizontalStyle(
  lane: number,
  laneCount: number,
): { left: string; width: string } {
  const safeLaneCount = Math.max(1, Math.floor(laneCount))
  const safeLane = Math.min(Math.max(0, Math.floor(lane)), safeLaneCount - 1)
  return {
    left: `calc(${(safeLane / safeLaneCount) * 100}% + 2px)`,
    width: `calc(${100 / safeLaneCount}% - 4px)`,
  }
}
