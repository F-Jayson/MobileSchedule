import { useEffect, useMemo, useState } from 'react'
import { findFreeRooms, type CampusSnapshot } from '@fjnu-schedule/core'
import { Building2, FolderOpen, Search, Trash2 } from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'

const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
]

export function RoomFinderPage() {
  const { activeWeek } = useScheduleStore()
  // 空教室快照上传/清除仅在 Electron 离线桌面端可用；Web 端由管理端统一维护
  const isWebRuntime = window.scheduleApi?.capabilities?.runtime === 'web'
  const allowLocalCampusImport =
    !isWebRuntime && (window.scheduleApi?.capabilities?.canManageCampusArchive ?? true)
  const [snapshot, setSnapshot] = useState<CampusSnapshot | null>(null)
  const [week, setWeek] = useState(activeWeek?.schedule.week ?? 1)
  const [dayOfWeek, setDayOfWeek] = useState(1)
  const [sections, setSections] = useState<number[]>([1, 2])
  const [campus, setCampus] = useState('ALL')
  const [building, setBuilding] = useState('ALL')
  const [keyword, setKeyword] = useState('')
  const [onlyCoveredRooms, setOnlyCoveredRooms] = useState(true)
  const [displayLimit, setDisplayLimit] = useState(120)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.scheduleApi
      ?.getCampusSnapshot()
      .then((loaded) => setSnapshot(loaded))
      .catch(() => setSnapshot(null))
  }, [])

  const campuses = useMemo(() => {
    if (!snapshot) return []
    return Array.from(new Set(snapshot.rooms.map((r) => r.campus))).sort()
  }, [snapshot])

  const buildings = useMemo(() => {
    if (!snapshot) return []
    return Array.from(
      new Set(
        snapshot.rooms
          .filter((r) => campus === 'ALL' || r.campus === campus)
          .map((r) => r.building),
      ),
    ).sort()
  }, [campus, snapshot])

  const queryResult = useMemo(() => {
    if (!snapshot) return null
    return findFreeRooms(snapshot, {
      week,
      dayOfWeek,
      sections,
      campus,
      building,
      keyword,
      onlyCoveredRooms,
    })
  }, [building, campus, dayOfWeek, keyword, onlyCoveredRooms, sections, snapshot, week])

  const handlePickSnapshot = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setBusy(true)
    setError(null)
    try {
      const saved = await api.pickAndImportCampusSnapshot()
      if (saved) {
        setSnapshot(saved)
        setCampus('ALL')
        setBuilding('ALL')
        setDisplayLimit(120)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const toggleSection = (sec: number) => {
    setSections((prev) =>
      prev.includes(sec) ? prev.filter((s) => s !== sec) : [...prev, sec].sort((a, b) => a - b),
    )
  }

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <Building2 className="h-5 w-5 text-blue-600" />
          <div>
            <div className="text-sm font-semibold">空教室离线快照查询</div>
            <div className="text-xs text-slate-500">
              {snapshot
                ? `已载入快照：${snapshot.academicYear || '当前学年'} 第 ${snapshot.term} 学期 · 共索引 ${snapshot.rooms.length} 间教室`
                : isWebRuntime
                  ? '空教室快照由管理员在管理端统一发布，当前暂未发布'
                  : '支持直接导入 zfn_api 生成的 campus-snapshot-*.json 文件'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {allowLocalCampusImport && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePickSnapshot()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {busy ? '导入中...' : '选择快照 JSON'}
              </button>
              {snapshot && (
                <button
                  type="button"
                  onClick={async () => {
                    await window.scheduleApi?.clearCampusSnapshot()
                    setSnapshot(null)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清除
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {!snapshot && isWebRuntime && (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
            <Building2 className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            管理员暂未发布空教室快照
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            空教室离线快照（campus-snapshot-*.json）由管理员在管理端统一维护与发布，发布后本页面即可免登录按周次、节次、校区与教学楼检索空闲教室。当前暂未发布，请稍后再来查看。
          </p>
          <p className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
            <Building2 className="h-3.5 w-3.5" />
            本页为只读查询，如需发布快照请联系管理员
          </p>
        </div>
      )}

      {snapshot && queryResult && (
        <>
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="grid gap-3 md:grid-cols-5">
              <div>
                <label className="mb-1 block text-xs text-slate-500">周次</label>
                <input
                  type="number"
                  min={1}
                  max={25}
                  value={week}
                  onChange={(e) => setWeek(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">星期</label>
                <select
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  {WEEKDAYS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">校区</label>
                <select
                  value={campus}
                  onChange={(e) => {
                    setCampus(e.target.value)
                    setBuilding('ALL')
                    setDisplayLimit(120)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="ALL">全部校区</option>
                  {campuses.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">教学楼</label>
                <select
                  value={building}
                  onChange={(e) => {
                    setBuilding(e.target.value)
                    setDisplayLimit(120)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="ALL">全部楼栋</option>
                  {buildings.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">关键词</label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => {
                      setKeyword(e.target.value)
                      setDisplayLimit(120)
                    }}
                    placeholder="教室号/楼名"
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-2.5 pl-8 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((sec) => {
                  const active = sections.includes(sec)
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => toggleSection(sec)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      第 {sec} 节
                    </button>
                  )
                })}
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={onlyCoveredRooms}
                  onChange={(e) => setOnlyCoveredRooms(e.target.checked)}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                仅显示有排课覆盖的教室
              </label>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>
              筛选出 <strong>{queryResult.matchedRooms.length}</strong> / {queryResult.totalRooms}{' '}
              间空闲教室
            </span>
            {(!queryResult.weekVerified || !queryResult.sectionsVerified) && (
              <span className="text-amber-600">提示：所选周次或节次超出快照已验证范围</span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {queryResult.matchedRooms.slice(0, displayLimit).map((room) => (
              <div
                key={room.id}
                className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{room.name}</span>
                  {room.coverage === 'NO_SCHEDULE_COVERAGE' && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800">
                      无排课覆盖
                    </span>
                  )}
                </div>
                <div className="mt-1 text-slate-500">
                  {room.campus} · {room.building}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{room.category}</span>
                  <span>{room.capacity ? `容量 ${room.capacity} 人` : '容量未知'}</span>
                </div>
              </div>
            ))}
          </div>

          {queryResult.matchedRooms.length > displayLimit && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => setDisplayLimit((prev) => prev + 180)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                加载更多（当前已展示 {displayLimit} / {queryResult.matchedRooms.length}）
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
