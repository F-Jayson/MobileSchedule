import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  CalendarRange,
  CheckCircle2,
  Clock3,
  Compass,
  FileJson,
  History,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react'
import type {
  AdminCampusStatus,
  AuthUser,
  CampusAuditLogEntry,
  CampusDatasetType,
  CampusManifest,
} from '@fjnu-schedule/core'
import { webAdminApi } from '../api/webScheduleApi'
import { useAppStore } from '@renderer/stores/appStore'

type DatasetKey = CampusDatasetType

interface WebAdminConsoleProps {
  user: AuthUser
  onReturnToUser: () => void
  onLoggedOut: () => void
}

const DATASET_LABELS: Record<CampusDatasetType, string> = {
  class_archive: '全校课表档案',
  campus_snapshot: '空教室离线快照',
  forecast_reference: '前瞻课表参考档案',
}

const ACTION_LABELS: Record<CampusAuditLogEntry['action'], string> = {
  upload: '导入',
  clear: '清除',
}

const SOURCE_MODE_LABELS: Record<string, string> = {
  none: '暂无数据源',
  main_archive: '复用全校课表档案',
  custom_reference: '独立历史参考档案',
}

const DATASET_ACCEPT: Record<DatasetKey, string> = {
  class_archive: '.jsonl,.json,.txt',
  campus_snapshot: '.json,application/json',
  forecast_reference: '.jsonl,.json,.txt',
}

function formatTimestamp(ts: number): string {
  if (!ts) return '—'
  try {
    const d = new Date(ts)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return '—'
  }
}

function shortDigest(digest: string | null): string {
  if (!digest) return '—'
  return digest.length > 12 ? `${digest.slice(0, 12)}…` : digest
}

export function WebAdminConsole({ user, onReturnToUser, onLoggedOut }: WebAdminConsoleProps) {
  const { themeMode, toggleThemeMode } = useAppStore()

  const [status, setStatus] = useState<AdminCampusStatus | null>(null)
  const [manifest, setManifest] = useState<CampusManifest | null>(null)
  const [auditLogs, setAuditLogs] = useState<CampusAuditLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<DatasetKey | null>(null)
  const [confirmingClear, setConfirmingClear] = useState<DatasetKey | null>(null)
  const [dragOverKey, setDragOverKey] = useState<DatasetKey | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const inputRefs = useRef<Partial<Record<DatasetKey, HTMLInputElement | null>>>({})

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [nextStatus, nextManifest, logs] = await Promise.all([
        webAdminApi.getCampusStatus(),
        webAdminApi.getCampusManifest().catch(() => null),
        webAdminApi.listAuditLogs(50).catch(() => null),
      ])
      setStatus(nextStatus)
      setManifest(nextManifest)
      setAuditLogs(logs ?? nextStatus.auditLogs)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const applyResult = (
    dataset: DatasetKey,
    nextStatus: AdminCampusStatus,
    action: '导入' | '清除',
    sourceName?: string,
  ) => {
    setStatus(nextStatus)
    setAuditLogs(nextStatus.auditLogs)
    setNotice(
      `${DATASET_LABELS[dataset]}${action}成功${sourceName ? `（来源：${sourceName}）` : ''}，用户端已同步生效。`,
    )
    setError(null)
    void refresh()
  }

  const handleUpload = useCallback(
    async (dataset: DatasetKey, file: File) => {
      if (busyKey) return
      setBusyKey(dataset)
      setError(null)
      setNotice(null)
      setConfirmingClear(null)
      try {
        const text = await file.text()
        if (!text.trim()) {
          throw new Error('文件内容为空，请检查后重新选择')
        }
        let nextStatus: AdminCampusStatus
        if (dataset === 'class_archive') {
          nextStatus = await webAdminApi.uploadClassArchive(text, file.name)
        } else if (dataset === 'campus_snapshot') {
          nextStatus = await webAdminApi.uploadCampusSnapshot(text, file.name)
        } else {
          nextStatus = await webAdminApi.uploadForecastReference(text, file.name)
        }
        applyResult(dataset, nextStatus, '导入', file.name)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyKey(null)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyKey, refresh],
  )

  const handleClear = useCallback(
    async (dataset: DatasetKey) => {
      if (busyKey) return
      setBusyKey(dataset)
      setError(null)
      setNotice(null)
      setConfirmingClear(null)
      try {
        let nextStatus: AdminCampusStatus
        if (dataset === 'class_archive') {
          nextStatus = await webAdminApi.clearClassArchive()
        } else if (dataset === 'campus_snapshot') {
          nextStatus = await webAdminApi.clearCampusSnapshot()
        } else {
          nextStatus = await webAdminApi.clearForecastReference()
        }
        applyResult(dataset, nextStatus, '清除')
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyKey(null)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyKey, refresh],
  )

  const handleLogout = () => {
    onLoggedOut()
  }

  const classArchive = status?.classArchive ?? null
  const roomIndex = status?.roomIndex ?? null
  const snapshot = status?.snapshot ?? null
  const forecast = status?.forecastReference ?? null

  const overviewCards = useMemo(
    () => [
      {
        key: 'class_archive',
        icon: BookOpen,
        tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300',
        title: '全校课表档案',
        badge: classArchive
          ? manifest?.classArchive
            ? '已对外发布'
            : '仅内部可用'
          : '未发布',
        badgeTone: classArchive
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          { label: '班级总数', value: classArchive ? String(classArchive.totalClasses) : '—' },
          {
            label: '有课班级',
            value: classArchive ? String(classArchive.classesWithCourses) : '—',
          },
          {
            label: '学院数',
            value: classArchive ? String(classArchive.colleges.length) : '—',
          },
        ],
        footer: classArchive
          ? `来源文件：${classArchive.sourceName ?? classArchive.filePath ?? '未记录'}`
          : '尚未导入全校班级课表档案',
      },
      {
        key: 'room_index',
        icon: CalendarRange,
        tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300',
        title: '教室课表反建索引',
        badge: roomIndex?.loaded ? '已建立' : '未建立',
        badgeTone: roomIndex?.loaded
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          { label: '教室数', value: roomIndex?.loaded ? String(roomIndex.totalRooms) : '—' },
          {
            label: '教学楼数',
            value: roomIndex?.loaded ? String(roomIndex.buildings.length) : '—',
          },
          {
            label: '校区数',
            value: roomIndex?.loaded ? String(roomIndex.campuses.length) : '—',
          },
        ],
        footer: '随「全校课表档案」导入自动同步重建，无需单独维护',
      },
      {
        key: 'campus_snapshot',
        icon: Compass,
        tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300',
        title: '空教室离线快照',
        badge: snapshot?.loaded ? '已发布' : '未发布',
        badgeTone: snapshot?.loaded
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          {
            label: '学年学期',
            value: snapshot?.loaded
              ? `${snapshot.academicYear || '未知学年'} · 第 ${snapshot.term ?? 1} 学期`
              : '—',
          },
          {
            label: '教室数',
            value: snapshot?.loaded ? String(snapshot.roomCount) : '—',
          },
          {
            label: '摘要前缀',
            value: snapshot?.loaded ? shortDigest(snapshot.digest) : '—',
          },
        ],
        footer: snapshot?.loaded
          ? `来源文件：${snapshot.sourceName ?? '未记录'}`
          : '尚未导入 campus-snapshot-*.json 离线快照',
      },
      {
        key: 'forecast_reference',
        icon: ShieldCheck,
        tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300',
        title: '前瞻课表参考源',
        badge: forecast?.loaded ? '可用' : '无数据源',
        badgeTone: forecast?.loaded
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          {
            label: '数据源模式',
            value: SOURCE_MODE_LABELS[forecast?.sourceMode ?? 'none'] ?? '—',
          },
          {
            label: '可用年级数',
            value: forecast?.loaded ? String(forecast.availableGrades.length) : '—',
          },
          {
            label: '班级数',
            value: forecast?.loaded ? String(forecast.totalClasses) : '—',
          },
        ],
        footer: forecast?.loaded
          ? `来源文件：${forecast.sourceName ?? forecast.filePath ?? '未记录'}`
          : '未配置独立历史参考档案时将复用全校课表档案',
      },
    ],
    [classArchive, forecast, manifest, roomIndex, snapshot],
  )

  const renderCardChrome = (
    dataset: DatasetKey,
    options: {
      loaded: boolean
      onPickFile: () => void
      onDropFile: (file: File) => void
      clearLabel: string
      clearDisabled: boolean
    },
  ) => {
    const busy = busyKey === dataset
    const confirming = confirmingClear === dataset
    return (
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragOverKey(dataset)
        }}
        onDragLeave={() => setDragOverKey((prev) => (prev === dataset ? null : prev))}
        onDrop={(e) => {
          e.preventDefault()
          setDragOverKey(null)
          const file = e.dataTransfer.files?.[0]
          if (file) options.onDropFile(file)
        }}
        className={`mt-3 rounded-xl border border-dashed px-3 py-2.5 text-[11px] transition ${
          dragOverKey === dataset
            ? 'border-blue-400 bg-blue-50/70 text-blue-700 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
            : 'border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {busy ? '正在处理，请稍候...' : '点击选择文件，或直接拖拽文件到本区域'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={options.onPickFile}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <FileJson className="h-3.5 w-3.5" />
              {options.loaded ? '上传替换' : '上传文件'}
            </button>
            {options.loaded && !confirming && (
              <button
                type="button"
                disabled={busy || options.clearDisabled}
                onClick={() => setConfirmingClear(dataset)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {options.clearLabel}
              </button>
            )}
            {options.loaded && confirming && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 dark:border-rose-900 dark:bg-rose-950/40">
                <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  确认清除？
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleClear(dataset)}
                  className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(null)}
                  className="rounded px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-white dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  取消
                </button>
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* 顶栏 */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 md:px-6">
        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-2xl text-white shadow-sm"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-semibold">校园课表管理端</h1>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                管理员
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              统一维护全校课表、空教室快照与前瞻参考档案，发布后全站用户实时生效
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/50">
            <div
              className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {Array.from(user.nickname)[0]?.toUpperCase() || 'A'}
            </div>
            <span className="max-w-40 truncate text-xs font-medium">{user.nickname}</span>
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {user.role === 'admin' ? '管理员' : user.role}
            </span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          <button
            type="button"
            onClick={toggleThemeMode}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title={themeMode === 'light' ? '切换深色模式' : '切换浅色模式'}
          >
            {themeMode === 'light' ? (
              <Moon className="h-3.5 w-3.5" />
            ) : (
              <Sun className="h-3.5 w-3.5" />
            )}
            {themeMode === 'light' ? '深色' : '浅色'}
          </button>
          <button
            type="button"
            onClick={onReturnToUser}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Compass className="h-3.5 w-3.5" />
            返回用户端
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <LogOut className="h-3.5 w-3.5" />
            退出登录
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <div className="mx-auto max-w-6xl space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* 四张数据总览状态卡 */}
          <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {overviewCards.map((card) => {
              const Icon = card.icon
              return (
                <div
                  key={card.key}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div
                        className={`flex h-8 w-8 items-center justify-center rounded-xl ${card.tone}`}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className="text-xs font-semibold">{card.title}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${card.badgeTone}`}
                    >
                      {card.badge}
                    </span>
                  </div>
                  <div className="mt-3 space-y-1.5">
                    {card.stats.map((stat) => (
                      <div
                        key={stat.label}
                        className="flex items-baseline justify-between gap-2 text-[11px]"
                      >
                        <span className="text-slate-500 dark:text-slate-400">{stat.label}</span>
                        <span className="truncate text-right font-semibold text-slate-800 dark:text-slate-100">
                          {loading && !status ? '…' : stat.value}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 line-clamp-2 border-t border-slate-100 pt-2 text-[10px] leading-relaxed text-slate-400 dark:border-slate-800 dark:text-slate-500">
                    {card.footer}
                  </p>
                </div>
              )
            })}
          </section>

          {/* 三张数据维护卡 */}
          <section className="grid gap-3 lg:grid-cols-3">
            {/* 1. 全校课表 & 教室课表 */}
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold">全校课表 &amp; 教室课表</h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    timetables-*.jsonl
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                一次导入将<strong className="text-slate-700 dark:text-slate-200">同时更新</strong>
                全校班级课表档案与教室课表反建索引（教室数、教学楼数随档案自动重建），全站用户立即可查。
              </p>
              <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                {classArchive
                  ? `当前：${classArchive.totalClasses} 个班级（${classArchive.classesWithCourses} 个有课）· ${roomIndex?.totalRooms ?? 0} 间教室`
                  : '当前未导入任何全校课表档案'}
              </div>
              <div className="mt-auto">
                <input
                  ref={(el) => {
                    inputRefs.current.class_archive = el
                  }}
                  type="file"
                  accept={DATASET_ACCEPT.class_archive}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void handleUpload('class_archive', file)
                  }}
                />
                {renderCardChrome('class_archive', {
                  loaded: Boolean(classArchive),
                  onPickFile: () => inputRefs.current.class_archive?.click(),
                  onDropFile: (file) => void handleUpload('class_archive', file),
                  clearLabel: '清除档案',
                  clearDisabled: busyKey !== null,
                })}
              </div>
            </div>

            {/* 2. 空教室离线快照 */}
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
                  <Compass className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold">空教室离线快照</h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    campus-snapshot-*.json
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                供「空教室查询」离线检索使用，上传后立即替换旧快照并全站生效。
              </p>
              <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                {snapshot?.loaded
                  ? `当前：${snapshot.academicYear || '未知学年'} 第 ${snapshot.term ?? 1} 学期 · ${snapshot.roomCount} 间教室`
                  : '当前未发布任何空教室快照'}
              </div>
              <div className="mt-auto">
                <input
                  ref={(el) => {
                    inputRefs.current.campus_snapshot = el
                  }}
                  type="file"
                  accept={DATASET_ACCEPT.campus_snapshot}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void handleUpload('campus_snapshot', file)
                  }}
                />
                {renderCardChrome('campus_snapshot', {
                  loaded: Boolean(snapshot?.loaded),
                  onPickFile: () => inputRefs.current.campus_snapshot?.click(),
                  onDropFile: (file) => void handleUpload('campus_snapshot', file),
                  clearLabel: '清除快照',
                  clearDisabled: busyKey !== null,
                })}
              </div>
            </div>

            {/* 3. 前瞻课表历史参考档案 */}
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold">前瞻课表历史参考档案</h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    timetables-*.jsonl
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                独立存放往年学期档案，专供「前瞻课表」推算使用，不影响当前学期的主档案。
              </p>
              <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                {forecast?.loaded
                  ? `当前：${SOURCE_MODE_LABELS[forecast.sourceMode ?? 'none']} · ${forecast.totalClasses} 个班级 · ${forecast.availableGrades.length} 个年级`
                  : '当前未配置独立参考档案（复用全校课表档案）'}
              </div>
              <div className="mt-auto">
                <input
                  ref={(el) => {
                    inputRefs.current.forecast_reference = el
                  }}
                  type="file"
                  accept={DATASET_ACCEPT.forecast_reference}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void handleUpload('forecast_reference', file)
                  }}
                />
                {renderCardChrome('forecast_reference', {
                  loaded: Boolean(forecast?.isCustomReference),
                  onPickFile: () => inputRefs.current.forecast_reference?.click(),
                  onDropFile: (file) => void handleUpload('forecast_reference', file),
                  clearLabel: '切回主档案',
                  clearDisabled: busyKey !== null,
                })}
              </div>
            </div>
          </section>

          {/* 操作审计日志 */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <History className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold">操作审计日志</h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    最近 {auditLogs.length} 条管理员对校园共享数据集的操作记录
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void refresh()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                刷新日志
              </button>
            </div>

            {auditLogs.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400">
                {loading ? '正在加载审计日志...' : '暂无操作记录'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            log.action === 'upload'
                              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {ACTION_LABELS[log.action] ?? log.action}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {DATASET_LABELS[log.datasetType] ?? log.datasetType}
                        </span>
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                          {log.operatorNickname}
                        </span>
                        {log.sourceName && (
                          <span className="max-w-60 truncate rounded bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                            {log.sourceName}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                        {log.summary}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-slate-400 dark:text-slate-500">
                      <Clock3 className="h-3 w-3" />
                      {formatTimestamp(log.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
