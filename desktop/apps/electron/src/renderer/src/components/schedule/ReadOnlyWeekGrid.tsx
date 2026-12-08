import { useMemo, useState } from 'react'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  formatWeekInterval,
} from '@fjnu-schedule/core'
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  EyeOff,
  MapPin,
  User,
  X,
} from 'lucide-react'
import { resolveCourseColor } from '../../constants/courseColors'

export type ReadOnlyBadgeTone = 'blue' | 'emerald' | 'amber' | 'violet' | 'slate'

export interface ReadOnlyGridItem {
  id: string
  title: string
  subtitle?: string | null
  secondaryText?: string | null
  dayOfWeek: number // 1..7
  startSection: number // 1..12
  endSection: number // 1..12
  weeks: number[]
  badgeText?: string | null
  badgeTone?: ReadOnlyBadgeTone
  dimmed?: boolean
  detailLines?: Array<{ label: string; value: string }>
}

interface ReadOnlyWeekGridProps {
  items: ReadOnlyGridItem[]
  maxWeek?: number
  defaultWeek?: number // 0 = 全部周次
  headerTitle?: string
  headerSubtitle?: string
  emptyMessage?: string
  toolbarRight?: React.ReactNode
}

interface PositionedGridItem {
  item: ReadOnlyGridItem
  isActive: boolean
  lane: number
  laneCount: number
}

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
const ROW_HEIGHT = 60
const TOTAL_SECTIONS = 12

const BADGE_CLASSES: Record<ReadOnlyBadgeTone, string> = {
  blue: 'bg-blue-600/90 text-white dark:bg-blue-500',
  emerald: 'bg-emerald-600/90 text-white dark:bg-emerald-500',
  amber: 'bg-amber-500/95 text-white dark:bg-amber-600',
  violet: 'bg-violet-600/90 text-white dark:bg-violet-500',
  slate: 'bg-slate-600/85 text-white dark:bg-slate-500',
}

/** 对同一天内时间段重叠的卡片做并排分列，避免合班/前瞻多班课程互相遮挡 */
function layoutDayItems(
  items: Array<{ item: ReadOnlyGridItem; isActive: boolean }>,
): PositionedGridItem[] {
  if (items.length === 0) return []
  const sorted = [...items].sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      a.item.startSection - b.item.startSection ||
      b.item.endSection - a.item.endSection ||
      a.item.title.localeCompare(b.item.title),
  )

  // 按节次区间划分互不重叠的连通块，每块独立分列以最大化卡片宽度
  const clusters: Array<Array<{ item: ReadOnlyGridItem; isActive: boolean }>> = []
  let currentCluster: Array<{ item: ReadOnlyGridItem; isActive: boolean }> = []
  let clusterEnd = -1

  for (const entry of sorted) {
    if (currentCluster.length === 0) {
      currentCluster = [entry]
      clusterEnd = entry.item.endSection
    } else if (entry.item.startSection <= clusterEnd) {
      currentCluster.push(entry)
      clusterEnd = Math.max(clusterEnd, entry.item.endSection)
    } else {
      clusters.push(currentCluster)
      currentCluster = [entry]
      clusterEnd = entry.item.endSection
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster)

  const positioned: PositionedGridItem[] = []
  for (const cluster of clusters) {
    const laneEnds: number[] = []
    const assigned: Array<{ entry: { item: ReadOnlyGridItem; isActive: boolean }; lane: number }> =
      []

    for (const entry of cluster) {
      let lane = laneEnds.findIndex((endSec) => endSec < entry.item.startSection)
      if (lane === -1) {
        lane = laneEnds.length
        laneEnds.push(entry.item.endSection)
      } else {
        laneEnds[lane] = entry.item.endSection
      }
      assigned.push({ entry, lane })
    }

    const laneCount = Math.max(1, laneEnds.length)
    for (const { entry, lane } of assigned) {
      positioned.push({
        item: entry.item,
        isActive: entry.isActive,
        lane,
        laneCount,
      })
    }
  }

  return positioned
}

function getSectionTimeRange(startSection: number, endSection: number): string {
  const s = FJNU_DEFAULT_SECTION_TIMES.find((t) => t.section === startSection)
  const e = FJNU_DEFAULT_SECTION_TIMES.find((t) => t.section === endSection)
  if (s && e) return `${s.start} - ${e.end}`
  return `第 ${startSection}-${endSection} 节`
}

export function ReadOnlyWeekGrid({
  items,
  maxWeek = 20,
  defaultWeek = 0,
  headerTitle,
  headerSubtitle,
  emptyMessage = '当前筛选周次暂无排课记录',
  toolbarRight,
}: ReadOnlyWeekGridProps) {
  const [selectedWeek, setSelectedWeek] = useState<number>(defaultWeek)
  const [showWeekend, setShowWeekend] = useState<boolean>(false)
  const [showNonCurrent, setShowNonCurrent] = useState<boolean>(false)
  const [inspectItem, setInspectItem] = useState<ReadOnlyGridItem | null>(null)

  const effectiveMaxWeek = useMemo(() => {
    let m = Math.max(18, maxWeek)
    for (const item of items) {
      for (const w of item.weeks) {
        if (w > m) m = w
      }
    }
    return Math.min(30, m)
  }, [items, maxWeek])

  const hasWeekendItems = useMemo(
    () => items.some((i) => i.dayOfWeek === 6 || i.dayOfWeek === 7),
    [items],
  )
  const days = showWeekend || hasWeekendItems ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]
  const sections = useMemo(() => Array.from({ length: TOTAL_SECTIONS }, (_, i) => i + 1), [])
  const totalHeight = sections.length * ROW_HEIGHT

  const visibleCount = useMemo(() => {
    if (selectedWeek === 0) return items.length
    return items.filter((item) => item.weeks.includes(selectedWeek)).length
  }, [items, selectedWeek])

  const dayColumns = useMemo(() => {
    const map = new Map<number, PositionedGridItem[]>()
    for (const day of days) {
      const dayItems = items
        .filter((i) => i.dayOfWeek === day)
        .map((item) => ({
          item,
          isActive: selectedWeek === 0 ? true : item.weeks.includes(selectedWeek),
        }))
        .filter((entry) => entry.isActive || showNonCurrent)
      map.set(day, layoutDayItems(dayItems))
    }
    return map
  }, [days, items, selectedWeek, showNonCurrent])

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      {/* 顶部工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="min-w-0">
          {headerTitle && (
            <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {headerTitle}
            </div>
          )}
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            {headerSubtitle && <span className="truncate">{headerSubtitle}</span>}
            <span>
              · 当前显示 <strong className="text-slate-700 dark:text-slate-200">{visibleCount}</strong> /{' '}
              {items.length} 条排课
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 周次选择器 */}
          <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setSelectedWeek(0)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                selectedWeek === 0
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              全部周
            </button>
            <button
              type="button"
              onClick={() =>
                setSelectedWeek((w) => (w <= 1 ? effectiveMaxWeek : w - 1))
              }
              title="上一周"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <select
              aria-label="选择查看周次"
              value={selectedWeek}
              onChange={(e) => setSelectedWeek(Number(e.target.value))}
              className="bg-transparent px-1 py-0.5 text-xs font-medium text-slate-700 outline-none dark:text-slate-200"
            >
              <option value={0}>整学期总览</option>
              {Array.from({ length: effectiveMaxWeek }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>
                  第 {w} 周
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                setSelectedWeek((w) => (w === 0 || w >= effectiveMaxWeek ? 1 : w + 1))
              }
              title="下一周"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {selectedWeek > 0 && (
            <button
              type="button"
              onClick={() => setShowNonCurrent((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                showNonCurrent
                  ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {showNonCurrent ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              非本周
            </button>
          )}

          {!hasWeekendItems && (
            <button
              type="button"
              onClick={() => setShowWeekend((v) => !v)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {showWeekend ? '隐藏周末' : '显示周末'}
            </button>
          )}

          {toolbarRight}
        </div>
      </div>

      {/* 列头：星期 */}
      <div className="flex shrink-0 border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/80">
        <div className="flex w-16 shrink-0 flex-col items-center justify-center border-r border-slate-200 py-2 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>节次</span>
          <span className="text-[10px]">时间</span>
        </div>
        <div
          className="grid flex-1"
          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        >
          {days.map((day) => (
            <div
              key={day}
              className="flex items-center justify-center border-r border-slate-100 py-2 text-xs font-semibold text-slate-700 last:border-r-0 dark:border-slate-800/80 dark:text-slate-200"
            >
              {WEEKDAY_NAMES[day]}
            </div>
          ))}
        </div>
      </div>

      {/* 课表主体滚动区 */}
      <div className="relative flex flex-1 overflow-y-auto">
        {/* 左侧节次时间轴 */}
        <div className="w-16 shrink-0 border-r border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/50">
          {sections.map((section) => {
            const time = FJNU_DEFAULT_SECTION_TIMES.find((t) => t.section === section)
            return (
              <div
                key={section}
                style={{ height: ROW_HEIGHT }}
                className="flex flex-col items-center justify-center border-b border-slate-100 text-center last:border-b-0 dark:border-slate-800/70"
              >
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {section}
                </span>
                {time && (
                  <span className="mt-0.5 font-mono text-[10px] leading-tight text-slate-400">
                    {time.start}
                    <br />
                    {time.end}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        {/* 右侧 5/7 列 */}
        <div
          className="relative grid flex-1"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
            height: totalHeight,
          }}
        >
          {days.map((day) => {
            const positioned = dayColumns.get(day) ?? []
            return (
              <div
                key={day}
                className="relative border-r border-slate-100 last:border-r-0 dark:border-slate-800/70"
              >
                {sections.map((section) => (
                  <div
                    key={section}
                    style={{ height: ROW_HEIGHT }}
                    className="border-b border-slate-100 dark:border-slate-800/60"
                  />
                ))}

                {positioned.map(({ item, isActive, lane, laneCount }) => {
                  const clampedStart = Math.max(1, Math.min(TOTAL_SECTIONS, item.startSection))
                  const clampedEnd = Math.max(
                    clampedStart,
                    Math.min(TOTAL_SECTIONS, item.endSection),
                  )
                  const top = (clampedStart - 1) * ROW_HEIGHT + 2
                  const height = (clampedEnd - clampedStart + 1) * ROW_HEIGHT - 4
                  const leftPct = (lane / laneCount) * 100
                  const widthPct = 100 / laneCount
                  const color = resolveCourseColor(item.title, [])
                  const toneClass = BADGE_CLASSES[item.badgeTone ?? 'blue']

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setInspectItem(item)}
                      style={{
                        top,
                        height,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                      }}
                      className={`group absolute flex flex-col justify-between overflow-hidden rounded-xl border p-1.5 text-left transition-all hover:z-30 hover:shadow-md ${
                        !isActive
                          ? 'z-10 border-dashed border-slate-300 bg-slate-100/75 text-slate-500 opacity-65 hover:opacity-100 dark:border-slate-700 dark:bg-slate-800/65 dark:text-slate-400'
                          : item.dimmed
                            ? `z-20 border-dashed ${color.cardClass} opacity-80 hover:opacity-100`
                            : `z-20 shadow-2xs ${color.cardClass}`
                      }`}
                    >
                      <div className="min-w-0">
                        {item.badgeText && laneCount <= 2 && (
                          <div className="mb-0.5 flex items-center">
                            <span
                              className={`inline-block max-w-full truncate rounded px-1.5 py-0.5 text-[9px] font-semibold leading-none ${toneClass}`}
                            >
                              {item.badgeText}
                            </span>
                          </div>
                        )}
                        <div className="line-clamp-2 text-[11px] font-semibold leading-snug">
                          {!isActive ? '[非本周] ' : ''}
                          {item.title}
                        </div>
                      </div>
                      <div className="mt-0.5 space-y-0.5 text-[10px] opacity-85">
                        {item.subtitle && (
                          <div className="flex items-center gap-0.5 truncate">
                            <MapPin className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{item.subtitle}</span>
                          </div>
                        )}
                        {item.secondaryText && (
                          <div className="flex items-center gap-0.5 truncate">
                            <User className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{item.secondaryText}</span>
                          </div>
                        )}
                        {selectedWeek === 0 && (
                          <div className="truncate text-[9px] opacity-75">
                            {formatWeekInterval(item.weeks)}
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )
          })}

          {visibleCount === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="rounded-xl border border-slate-200 bg-white/95 px-4 py-3 text-xs text-slate-500 shadow-xs dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-400">
                {emptyMessage}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 课程/教室排课详情弹窗 */}
      {inspectItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]"
          onClick={() => setInspectItem(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {inspectItem.title}
                </h3>
                {inspectItem.badgeText && (
                  <span
                    className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      BADGE_CLASSES[inspectItem.badgeTone ?? 'blue']
                    }`}
                  >
                    {inspectItem.badgeText}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectItem(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
              <div className="flex items-center gap-2">
                <Clock3 className="h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  {WEEKDAY_NAMES[inspectItem.dayOfWeek]} 第 {inspectItem.startSection}-
                  {inspectItem.endSection} 节（
                  {getSectionTimeRange(inspectItem.startSection, inspectItem.endSection)}）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 shrink-0 text-slate-400" />
                <span>{formatWeekInterval(inspectItem.weeks)}</span>
              </div>
              {inspectItem.subtitle && (
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <span className="break-words">{inspectItem.subtitle}</span>
                </div>
              )}
              {inspectItem.secondaryText && (
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 shrink-0 text-slate-400" />
                  <span>{inspectItem.secondaryText}</span>
                </div>
              )}

              {inspectItem.detailLines && inspectItem.detailLines.length > 0 && (
                <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                  {inspectItem.detailLines.map((line) => (
                    <div key={line.label} className="text-xs">
                      <div className="font-medium text-slate-500 dark:text-slate-400">
                        {line.label}
                      </div>
                      <div className="mt-0.5 break-words text-slate-800 dark:text-slate-200">
                        {line.value}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
