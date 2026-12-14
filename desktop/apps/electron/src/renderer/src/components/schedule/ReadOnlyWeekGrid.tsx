import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  formatWeekInterval,
  laneHorizontalStyle,
  layoutOverlappingIntervals,
  type SectionTime,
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
  /** 合并同课程分段前的原始排课条数；大于 items.length 时在头部标注 */
  mergedFromCount?: number
  headerTitle?: string
  headerSubtitle?: string
  emptyMessage?: string
  toolbarRight?: React.ReactNode
  /**
   * 该视图对应的作息时间表。班级/教室/前瞻课表来自校园档案，不一定与当前学期配置一致，
   * 因此由调用方显式传入；不传时按福师大默认 12 节展示。
   */
  sectionTimes?: SectionTime[]
  /**
   * 可选的本地视图隐藏记忆键。传入时按场景（班级/教室/前瞻条件）持久化到 localStorage，
   * 不传则隐藏状态仅保存在当前页面内存中。
   */
  storageKey?: string
}

interface PositionedGridItem {
  item: ReadOnlyGridItem
  isActive: boolean
  lane: number
  laneCount: number
}

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
const ROW_HEIGHT = 60

/** 只读课表本地隐藏项存储前缀（与个人课表隐藏数据相互隔离） */
const READ_ONLY_HIDDEN_STORAGE_PREFIX = 'fjnu-schedule-ro-hidden-v1'

const BADGE_CLASSES: Record<ReadOnlyBadgeTone, string> = {
  blue: 'bg-blue-600/90 text-white dark:bg-blue-500',
  emerald: 'bg-emerald-600/90 text-white dark:bg-emerald-500',
  amber: 'bg-amber-500/95 text-white dark:bg-amber-600',
  violet: 'bg-violet-600/90 text-white dark:bg-violet-500',
  slate: 'bg-slate-600/85 text-white dark:bg-slate-500',
}

function readStoredHiddenIds(storageKey?: string): Set<string> {
  if (!storageKey) return new Set()
  try {
    const raw = window.localStorage.getItem(`${READ_ONLY_HIDDEN_STORAGE_PREFIX}:${storageKey}`)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}

function writeStoredHiddenIds(storageKey: string | undefined, ids: ReadonlySet<string>): void {
  if (!storageKey) return
  const key = `${READ_ONLY_HIDDEN_STORAGE_PREFIX}:${storageKey}`
  try {
    if (ids.size === 0) {
      window.localStorage.removeItem(key)
    } else {
      window.localStorage.setItem(key, JSON.stringify(Array.from(ids)))
    }
  } catch {
    // localStorage 不可用（隐私模式/配额已满）时静默降级为内存状态
  }
}

function getSectionTimeRange(
  sectionTimes: readonly SectionTime[],
  startSection: number,
  endSection: number,
): string {
  const s = sectionTimes.find((t) => t.section === startSection)
  const e = sectionTimes.find((t) => t.section === endSection)
  if (s && e) return `${s.start} - ${e.end}`
  return `第 ${startSection}-${endSection} 节`
}

export function ReadOnlyWeekGrid({
  items,
  maxWeek = 20,
  defaultWeek = 0,
  mergedFromCount,
  headerTitle,
  headerSubtitle,
  emptyMessage = '当前筛选周次暂无排课记录',
  toolbarRight,
  sectionTimes,
  storageKey,
}: ReadOnlyWeekGridProps) {
  const [selectedWeek, setSelectedWeek] = useState<number>(defaultWeek)
  const [showWeekend, setShowWeekend] = useState<boolean>(false)
  const [showNonCurrent, setShowNonCurrent] = useState<boolean>(false)
  const [inspectItem, setInspectItem] = useState<ReadOnlyGridItem | null>(null)
  const [showHiddenPanel, setShowHiddenPanel] = useState<boolean>(false)

  // 隐藏集合与所属存储键绑定，storageKey 变化（切换场景）时立即切换对应的隐藏集合
  const [hiddenState, setHiddenState] = useState<{ key?: string; ids: Set<string> }>(() => ({
    key: storageKey,
    ids: readStoredHiddenIds(storageKey),
  }))
  if (hiddenState.key !== storageKey) {
    setHiddenState({ key: storageKey, ids: readStoredHiddenIds(storageKey) })
  }
  const hiddenIds = hiddenState.ids

  const setHiddenIds = useCallback(
    (mutate: (prev: Set<string>) => Set<string>) => {
      setHiddenState((prev) => {
        const nextIds = mutate(prev.ids)
        return nextIds === prev.ids ? prev : { key: prev.key, ids: nextIds }
      })
    },
    [],
  )

  // items 切换（切换班级/教室/前瞻条件）时，丢弃不属于当前数据集的隐藏项，避免幽灵计数
  useEffect(() => {
    const validIds = new Set(items.map((item) => item.id))
    setHiddenIds((prev) => {
      if (prev.size === 0) return prev
      let removed = false
      const next = new Set<string>()
      for (const id of prev) {
        if (validIds.has(id)) next.add(id)
        else removed = true
      }
      return removed ? next : prev
    })
  }, [items, setHiddenIds])

  // 隐藏集合变化时按场景持久化（storageKey 未传入时仅保存在内存）
  useEffect(() => {
    writeStoredHiddenIds(hiddenState.key, hiddenState.ids)
  }, [hiddenState])

  const visibleItems = useMemo(
    () => (hiddenIds.size === 0 ? items : items.filter((item) => !hiddenIds.has(item.id))),
    [items, hiddenIds],
  )

  const hiddenItems = useMemo(
    () =>
      hiddenIds.size === 0 ? [] : items.filter((item) => hiddenIds.has(item.id)),
    [items, hiddenIds],
  )

  useEffect(() => {
    if (hiddenItems.length === 0) setShowHiddenPanel(false)
  }, [hiddenItems.length])

  const effectiveMaxWeek = useMemo(() => {
    let m = Math.max(18, maxWeek)
    for (const item of visibleItems) {
      for (const w of item.weeks) {
        if (w > m) m = w
      }
    }
    return Math.min(30, m)
  }, [visibleItems, maxWeek])

  const hasWeekendItems = useMemo(
    () => visibleItems.some((i) => i.dayOfWeek === 6 || i.dayOfWeek === 7),
    [visibleItems],
  )
  const days = showWeekend || hasWeekendItems ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]
  const effectiveSectionTimes = useMemo(
    () => (sectionTimes && sectionTimes.length > 0 ? sectionTimes : FJNU_DEFAULT_SECTION_TIMES),
    [sectionTimes],
  )
  // 节次数取「作息表长度」与「数据中最大节次」的较大值：档案数据可能超出默认 12 节，
  // 若按固定 12 节渲染，超出的课程会被静默裁切到最后一节而互相重叠。
  const totalSections = useMemo(() => {
    const maxFromItems = items.reduce((max, item) => Math.max(max, item.endSection), 0)
    return Math.max(1, effectiveSectionTimes.length, maxFromItems)
  }, [effectiveSectionTimes, items])
  const sections = useMemo(
    () => Array.from({ length: totalSections }, (_, i) => i + 1),
    [totalSections],
  )
  const totalHeight = sections.length * ROW_HEIGHT

  const visibleCount = useMemo(() => {
    if (selectedWeek === 0) return visibleItems.length
    return visibleItems.filter((item) => item.weeks.includes(selectedWeek)).length
  }, [visibleItems, selectedWeek])

  // 同日重叠课程做连通块分列：同时间段的课程并排展示且互不遮挡
  const dayColumns = useMemo(() => {
    const map = new Map<number, PositionedGridItem[]>()
    for (const day of days) {
      const entries = visibleItems
        .filter((i) => i.dayOfWeek === day)
        .map((item) => ({
          item,
          isActive: selectedWeek === 0 ? true : item.weeks.includes(selectedWeek),
        }))
        .filter((entry) => entry.isActive || showNonCurrent)

      const placements = layoutOverlappingIntervals(
        entries.map((entry) => ({
          entry,
          startSection: entry.item.startSection,
          endSection: entry.item.endSection,
          isActive: entry.isActive,
        })),
      )

      map.set(
        day,
        placements.map((placement) => ({
          item: placement.item.entry.item,
          isActive: placement.item.entry.isActive,
          lane: placement.lane,
          laneCount: placement.laneCount,
        })),
      )
    }
    return map
  }, [days, visibleItems, selectedWeek, showNonCurrent])

  const hideItem = useCallback(
    (item: ReadOnlyGridItem) => {
      setHiddenIds((prev) => {
        if (prev.has(item.id)) return prev
        const next = new Set(prev)
        next.add(item.id)
        return next
      })
      setInspectItem(null)
    },
    [setHiddenIds],
  )

  const unhideItem = useCallback(
    (id: string) => {
      setHiddenIds((prev) => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    },
    [setHiddenIds],
  )

  const unhideAll = useCallback(() => {
    setHiddenIds((prev) => (prev.size === 0 ? prev : new Set()))
    setShowHiddenPanel(false)
  }, [setHiddenIds])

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
              {mergedFromCount != null && mergedFromCount > items.length
                ? `（同课程分段合并前 ${mergedFromCount} 条）`
                : ''}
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

          {/* 已隐藏项恢复入口 */}
          {hiddenItems.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowHiddenPanel((v) => !v)}
                title="查看并恢复在当前视图中隐藏的排课"
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  showHiddenPanel
                    ? 'border-amber-400 bg-amber-100 text-amber-800 dark:border-amber-600 dark:bg-amber-900/60 dark:text-amber-200'
                    : 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                <EyeOff className="h-3.5 w-3.5" />
                已隐藏 {hiddenItems.length} 门
              </button>

              {showHiddenPanel && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowHiddenPanel(false)} />
                  <div className="fixed right-4 top-24 z-50 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        当前视图已隐藏（{hiddenItems.length}）
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowHiddenPanel(false)}
                        className="rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="max-h-72 space-y-1.5 overflow-y-auto p-2">
                      {hiddenItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-800/50"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {item.title}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {WEEKDAY_NAMES[item.dayOfWeek] ?? '未知'} 第{item.startSection}-
                              {item.endSection} 节
                              {item.subtitle ? ` · ${item.subtitle}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => unhideItem(item.id)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-1.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                          >
                            <Eye className="h-3 w-3" />
                            恢复显示
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="border-t border-slate-200 p-2 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={unhideAll}
                        className="w-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                      >
                        全部恢复
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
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
            const time = effectiveSectionTimes.find((t) => t.section === section)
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
                  const clampedStart = Math.max(1, Math.min(totalSections, item.startSection))
                  const clampedEnd = Math.max(
                    clampedStart,
                    Math.min(totalSections, item.endSection),
                  )
                  const top = (clampedStart - 1) * ROW_HEIGHT + 2
                  const height = (clampedEnd - clampedStart + 1) * ROW_HEIGHT - 4
                  const horizontal = laneHorizontalStyle(lane, laneCount)
                  const stacked = laneCount >= 2
                  const color = resolveCourseColor(item.title, [])
                  const toneClass = BADGE_CLASSES[item.badgeTone ?? 'blue']

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setInspectItem(item)}
                      title={`${item.title}${item.subtitle ? ` · ${item.subtitle}` : ''}`}
                      style={{ top, height, ...horizontal }}
                      className={`group absolute flex flex-col justify-between overflow-hidden border text-left transition-all hover:z-30 hover:shadow-md ${
                        stacked ? 'rounded-lg p-1' : 'rounded-xl p-1.5'
                      } ${
                        !isActive
                          ? 'z-10 border-dashed border-slate-300 bg-slate-100/75 text-slate-500 opacity-65 hover:opacity-100 dark:border-slate-700 dark:bg-slate-800/65 dark:text-slate-400'
                          : item.dimmed
                            ? `z-20 border-dashed ${color.cardClass} opacity-80 hover:opacity-100`
                            : `z-20 shadow-2xs ${color.cardClass}`
                      }`}
                    >
                      <div className="min-w-0">
                        {item.badgeText && (!stacked || laneCount <= 2) && (
                          <div className="mb-0.5 flex items-center">
                            <span
                              className={`inline-block max-w-full truncate rounded px-1 py-0.5 text-[9px] font-semibold leading-none ${toneClass}`}
                            >
                              {item.badgeText}
                            </span>
                          </div>
                        )}
                        <div
                          className={`line-clamp-2 font-semibold leading-snug ${
                            stacked ? 'text-[10px]' : 'text-[11px]'
                          }`}
                        >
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
                        {selectedWeek === 0 && !stacked && (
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
                  {getSectionTimeRange(effectiveSectionTimes, inspectItem.startSection, inspectItem.endSection)}）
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

            <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => hideItem(inspectItem)}
                title="仅隐藏当前视图中的这条排课，不修改任何数据"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <EyeOff className="h-3.5 w-3.5" />
                在当前视图隐藏
              </button>
              <button
                type="button"
                onClick={() => setInspectItem(null)}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
