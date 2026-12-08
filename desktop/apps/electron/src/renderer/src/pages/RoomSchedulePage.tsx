import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Building2,
  CalendarDays,
  CalendarRange,
  FileJson,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react'
import type {
  ClassArchiveTermsOverview,
  IndexedRoomDetail,
  IndexedRoomSummary,
  RoomIndexOverview,
} from '@fjnu-schedule/core'
import {
  ReadOnlyWeekGrid,
  type ReadOnlyGridItem,
} from '../components/schedule/ReadOnlyWeekGrid'

export function RoomSchedulePage() {
  // 校园档案上传仅在 Electron 离线桌面端可用；Web 端由管理端统一维护
  const isWebRuntime = window.scheduleApi?.capabilities?.runtime === 'web'
  const allowLocalCampusImport =
    !isWebRuntime && (window.scheduleApi?.capabilities?.canManageCampusArchive ?? true)
  const [overview, setOverview] = useState<RoomIndexOverview | null>(null)
  const [termsOverview, setTermsOverview] = useState<ClassArchiveTermsOverview | null>(null)
  const [selectedTermKey, setSelectedTermKey] = useState<string | null>(null)
  const [campus, setCampus] = useState<string>('ALL')
  const [building, setBuilding] = useState<string>('ALL')
  const [keyword, setKeyword] = useState<string>('')
  const [rooms, setRooms] = useState<IndexedRoomSummary[]>([])
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null)
  const [detail, setDetail] = useState<IndexedRoomDetail | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const terms = useMemo(() => termsOverview?.terms ?? [], [termsOverview])
  const selectedTerm = useMemo(
    () => terms.find((item) => item.termKey === selectedTermKey) ?? null,
    [terms, selectedTermKey],
  )

  /** 拉取多学期课表库总览（教室课表随所选学期反建） */
  const refreshTerms = useCallback(async (preferTermKey?: string | null) => {
    const api = window.scheduleApi
    if (!api?.listCampusTerms) return null
    const next = await api.listCampusTerms()
    setTermsOverview(next)
    setSelectedTermKey((prev) => {
      const wanted = preferTermKey ?? prev
      if (wanted && next.terms.some((item) => item.termKey === wanted)) return wanted
      if (next.activeTermKey && next.terms.some((t) => t.termKey === next.activeTermKey)) {
        return next.activeTermKey
      }
      return next.terms[0]?.termKey ?? null
    })
    return next
  }, [])

  const refreshOverview = useCallback(async (termKey?: string | null) => {
    const api = window.scheduleApi
    if (!api) return
    const next = await api.getRoomIndexOverview(termKey ?? undefined)
    setOverview(next)
  }, [])

  // 启动：先取多学期总览，确定默认学期后再加载该学期的教室反建概览
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const next = await refreshTerms(null)
        if (cancelled) return
        const initialTermKey =
          next?.activeTermKey && next.terms.some((t) => t.termKey === next.activeTermKey)
            ? next.activeTermKey
            : next?.terms[0]?.termKey ?? null
        await refreshOverview(initialTermKey)
      } catch (err: unknown) {
        if (!cancelled) setErrorMessage(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refreshOverview, refreshTerms])

  // 切换学期：重新加载该学期的教室反建概览
  const handleSelectTerm = (termKey: string) => {
    if (termKey === selectedTermKey) return
    setSelectedTermKey(termKey)
    setCampus('ALL')
    setBuilding('ALL')
    setKeyword('')
    setSelectedRoom(null)
    setDetail(null)
    void refreshOverview(termKey).catch((err: unknown) => {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    })
  }

  useEffect(() => {
    const api = window.scheduleApi
    if (!api || !overview?.loaded) {
      setRooms([])
      setSelectedRoom(null)
      setDetail(null)
      return
    }
    const timer = window.setTimeout(() => {
      api
        .listIndexedRooms({
          campus,
          building,
          keyword,
          limit: 200,
          ...(selectedTermKey ? { termKey: selectedTermKey } : {}),
        })
        .then((list) => {
          setRooms(list)
          setSelectedRoom((prev) => {
            if (prev && list.some((r) => r.roomName === prev)) return prev
            return list[0]?.roomName ?? null
          })
        })
        .catch((err: unknown) => {
          setErrorMessage(err instanceof Error ? err.message : String(err))
        })
    }, 100)
    return () => window.clearTimeout(timer)
  }, [overview, campus, building, keyword, selectedTermKey])

  useEffect(() => {
    const api = window.scheduleApi
    if (!api || !selectedRoom) {
      setDetail(null)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .getRoomScheduleDetail(selectedRoom, selectedTermKey ?? undefined)
      .then((res) => {
        if (!cancelled) {
          setDetail(res)
          setErrorMessage(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedRoom, selectedTermKey])

  const handlePickFile = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setErrorMessage(null)
    try {
      const info = await api.pickClassJsonlFile()
      if (!info) return
      setCampus('ALL')
      setBuilding('ALL')
      setKeyword('')
      const next = await refreshTerms(null)
      const nextTermKey =
        next?.activeTermKey && next.terms.some((t) => t.termKey === next.activeTermKey)
          ? next.activeTermKey
          : next?.terms[0]?.termKey ?? null
      await refreshOverview(nextTermKey)
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const gridItems: ReadOnlyGridItem[] = useMemo(() => {
    if (!detail) return []
    return detail.slots.map((slot) => {
      const isJoint = slot.classNames.length > 1
      const classSummary = isJoint
        ? `${slot.classNames[0]} 等 ${slot.classNames.length} 班`
        : slot.classNames[0] ?? '未知班级'
      return {
        id: slot.id,
        title: slot.courseName,
        subtitle: classSummary,
        secondaryText: slot.teacher,
        dayOfWeek: slot.dayOfWeek,
        startSection: slot.startSection,
        endSection: slot.endSection,
        weeks: slot.weeks,
        badgeText: isJoint ? `${slot.classNames.length}班合班` : null,
        badgeTone: 'violet',
        detailLines: [
          { label: '教室与校区', value: `${detail.roomName}（${detail.campus} · ${detail.building}）` },
          {
            label: `上课班级（共 ${slot.classNames.length} 个）`,
            value: slot.classNames.join('、'),
          },
        ],
      }
    })
  }, [detail])

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden p-4">
      {/* 顶部栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300">
            <CalendarRange className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                教室课表视图
              </h2>
              {overview?.loaded && (
                <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                  已索引 {overview.totalRooms} 间教室 · {overview.buildings.length} 栋教学楼
                </span>
              )}
              {selectedTerm && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                  {selectedTerm.termLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isWebRuntime
                ? '由管理员在管理端发布的全校课表自动反建教室排课占用图，自动合并合班大课并保留全部上课班级名单'
                : '从全校课表自动反建教室排课占用图，自动合并合班大课并保留全部上课班级名单（点击卡片查看完整合班列表）'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 多学期下拉选择器 */}
          {terms.length > 0 ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/50">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">学期</span>
              <select
                aria-label="选择学期"
                value={selectedTermKey ?? ''}
                onChange={(e) => handleSelectTerm(e.target.value)}
                className="max-w-56 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-violet-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {terms.map((item) => (
                  <option key={item.termKey} value={item.termKey}>
                    {item.termLabel}
                    {item.isActive ? '（默认）' : ''}
                  </option>
                ))}
              </select>
              {terms.length > 1 && (
                <span className="shrink-0 rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  共 {terms.length} 学期
                </span>
              )}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
              <CalendarDays className="h-3.5 w-3.5" />
              暂未加载任何学期档案
            </span>
          )}

          {allowLocalCampusImport && (
            <button
              type="button"
              onClick={() => void handlePickFile()}
              className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:opacity-95"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <FileJson className="h-4 w-4" />
              <span>{overview?.loaded ? '更换全校课表 (.jsonl)' : '加载全校课表 (.jsonl)'}</span>
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300">
          {errorMessage}
        </div>
      )}

      {!overview?.loaded ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300">
            <CalendarRange className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            {isWebRuntime ? '管理员暂未发布全校课表档案' : '加载全校课表后自动生成教室排课表'}
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {isWebRuntime
              ? '教室课表反建索引随「全校课表档案」由管理员在管理端统一发布与自动重建，发布后本页面即可只读查看任意教室整周的排课占用、任课教师与上课班级。当前暂未发布，请稍后再来查看。'
              : '选择 timetables-*.jsonl 文件后，系统将在后台建立教室维度倒排索引，快速查看任意教室整周的排课占用、任课教师与上课班级。'}
          </p>
          {allowLocalCampusImport ? (
            <button
              type="button"
              onClick={() => void handlePickFile()}
              className="mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <FileJson className="h-4 w-4" />
              立即选择 timetables-*.jsonl
            </button>
          ) : (
            <p className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              <CalendarRange className="h-3.5 w-3.5" />
              本页为只读浏览，如需发布档案请联系管理员
            </p>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
          {/* 左侧教室筛选列表 */}
          <div className="flex w-76 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索教室名（如 致广1-104、笃行）..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="筛选校区"
                  value={campus}
                  onChange={(e) => setCampus(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="ALL">全部校区</option>
                  {overview.campuses.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="筛选教学楼"
                  value={building}
                  onChange={(e) => setBuilding(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="ALL">全部楼栋</option>
                  {overview.buildings.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>匹配 {rooms.length} 间教室</span>
                {(campus !== 'ALL' || building !== 'ALL' || keyword) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCampus('ALL')
                      setBuilding('ALL')
                      setKeyword('')
                    }}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    重置筛选
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {rooms.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  没有符合条件的教室
                </div>
              ) : (
                <div className="space-y-1">
                  {rooms.map((room) => {
                    const active = room.roomName === selectedRoom
                    return (
                      <button
                        key={room.roomName}
                        type="button"
                        onClick={() => setSelectedRoom(room.roomName)}
                        className={`w-full rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-violet-500 bg-violet-50/90 text-violet-950 shadow-2xs dark:border-violet-500 dark:bg-violet-950/50 dark:text-violet-100'
                            : 'border-transparent hover:border-slate-200 hover:bg-slate-50 dark:hover:border-slate-800 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold">{room.roomName}</span>
                          <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {room.slotCount} 节次
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          <Building2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {room.campus} · {room.building}
                          </span>
                          <span className="ml-auto shrink-0 text-[10px]">
                            {room.courseNamesCount} 门课
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 右侧教室周占用网格 */}
          <div className="min-w-0 flex-1">
            {loading ? (
              <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                正在加载教室排课详情...
              </div>
            ) : detail ? (
              <ReadOnlyWeekGrid
                key={detail.roomName}
                items={gridItems}
                defaultWeek={0}
                headerTitle={`教室：${detail.roomName}`}
                headerSubtitle={`${detail.campus} · ${detail.building} · 涉及 ${detail.courseNamesCount} 门不同课程`}
                toolbarRight={
                  <span className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                    <Users className="h-3 w-3" />
                    合班已自动合并
                  </span>
                }
              />
            ) : (
              <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                请从左侧选择一间教室以查看其整周排课占用情况
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
