import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Compass,
  FileJson,
  History,
  Layers,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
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
  ClassArchiveTermSummary,
} from '@fjnu-schedule/core'
import { webAdminApi } from '../api/webScheduleApi'

/** 与后端 MAX_UPLOAD_MB 默认值保持一致，超限时在浏览器侧直接拒绝。 */
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024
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

const TERM_ACCEPT = '.jsonl,.json,.txt'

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

/** 简短学期名（如 2026-2027 学年第 1 学期 => 2026-2027 第1学期） */
function shortTermLabel(label: string | null | undefined, fallback: string): string {
  if (!label) return fallback
  const compact = label
    .replace(/\s*学年\s*/g, ' ')
    .replace(/\s*第\s*(\d)\s*学期\s*/g, ' 第$1学期')
    .replace(/\s+/g, ' ')
    .trim()
  return compact || fallback
}

/** 学期相对偏移的人类可读描述 */
function offsetDescription(offset: number): string {
  if (offset <= 0) return '当前学期'
  if (offset === 1) return '下学期'
  if (offset === 2) return '一年后'
  return `${offset} 个学期后`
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
  const [partialWarning, setPartialWarning] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // ---- 多学期全校课表库：上传表单状态 ----
  const [termInputMode, setTermInputMode] = useState<'auto' | 'manual'>('auto')
  const [manualYearStart, setManualYearStart] = useState<string>('')
  const [manualTerm, setManualTerm] = useState<1 | 2>(1)
  const [setAsActiveOnUpload, setSetAsActiveOnUpload] = useState<boolean>(true)
  const [termDragOver, setTermDragOver] = useState<boolean>(false)
  const [termBusy, setTermBusy] = useState<boolean>(false)
  const [activatingTermKey, setActivatingTermKey] = useState<string | null>(null)
  const [confirmDeleteTermKey, setConfirmDeleteTermKey] = useState<string | null>(null)
  const [deletingTermKey, setDeletingTermKey] = useState<string | null>(null)
  const [legacyForecastOpen, setLegacyForecastOpen] = useState<boolean>(false)

  const inputRefs = useRef<Partial<Record<DatasetKey, HTMLInputElement | null>>>({})
  const termInputRef = useRef<HTMLInputElement | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [nextStatus, nextManifest, logs] = await Promise.all([
        webAdminApi.getCampusStatus(),
        // 档案清单与审计日志是附加信息：单独失败时保留上一份数据，并把原因显示出来，
        // 不能让一次次要接口异常看起来像「管理台完全不可用」。
        webAdminApi.getCampusManifest().catch((err: unknown) => {
          setPartialWarning(
            `档案清单加载失败：${err instanceof Error ? err.message : String(err)}`,
          )
          return null
        }),
        webAdminApi.listAuditLogs(50).catch((err: unknown) => {
          setPartialWarning(
            `审计日志加载失败：${err instanceof Error ? err.message : String(err)}`,
          )
          return null
        }),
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
        // 与服务端 MAX_UPLOAD_MB 默认值（40MB）对齐：先按字节数拦截，
        // 避免把超大文件整份读进内存后才被服务端 413 拒绝。
        if (file.size > MAX_UPLOAD_BYTES) {
          throw new Error(
            `文件过大（约 ${(file.size / (1024 * 1024)).toFixed(1)} MB），单文件上限 ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB，请拆分后再导入`,
          )
        }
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

  // ---- 多学期库：上传新学期（自动识别 / 手动指定学年学期） ----
  const handleTermUpload = useCallback(
    async (file: File) => {
      if (termBusy) return
      setTermBusy(true)
      setError(null)
      setNotice(null)
      try {
        const text = await file.text()
        if (!text.trim()) {
          throw new Error('文件内容为空，请检查后重新选择')
        }
        const manual = termInputMode === 'manual'
        let yearStart: number | undefined
        if (manual) {
          yearStart = Number(manualYearStart)
          if (!Number.isInteger(yearStart) || yearStart < 1900 || yearStart > 2098) {
            throw new Error('请填写有效的学年起始年（如 2025 / 2026）')
          }
        }
        const nextStatus = await webAdminApi.upsertCampusTerm({
          rawText: text,
          sourceName: file.name,
          ...(manual ? { yearStart, term: manualTerm } : {}),
          setAsActive: setAsActiveOnUpload,
        })
        setStatus(nextStatus)
        setAuditLogs(nextStatus.auditLogs)
        const terms = nextStatus.termsOverview?.terms ?? []
        const uploaded =
          terms.find((item) => item.sourceName === file.name) ??
          [...terms].sort((a, b) => b.savedAt - a.savedAt)[0] ??
          null
        setNotice(
          uploaded
            ? `已上传「${uploaded.termLabel}」（${uploaded.termKey}）：${uploaded.totalClasses} 个班级（${uploaded.classesWithCourses} 个有课），反建教室 ${uploaded.totalRooms} 间；当前共 ${terms.length} 个学期，已解锁 ${nextStatus.forecastTargets?.length ?? 0} 个前瞻目标学期。`
            : `全校课表档案上传成功（来源：${file.name}），用户端已同步生效。`,
        )
        void refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setTermBusy(false)
      }
    },
    [manualTerm, manualYearStart, refresh, setAsActiveOnUpload, termBusy, termInputMode],
  )

  // ---- 多学期库：切换当前默认学期 ----
  const handleActivateTerm = useCallback(
    async (term: ClassArchiveTermSummary) => {
      if (activatingTermKey) return
      setActivatingTermKey(term.termKey)
      setError(null)
      setNotice(null)
      try {
        const nextStatus = await webAdminApi.activateCampusTerm(term.termKey)
        setStatus(nextStatus)
        setAuditLogs(nextStatus.auditLogs)
        setNotice(
          `已将「${term.termLabel}」（${term.termKey}）设为当前默认学期，全校课表、教室课表与前瞻推算已同步切换。`,
        )
        void refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setActivatingTermKey(null)
      }
    },
    [activatingTermKey, refresh],
  )

  // ---- 多学期库：删除单学期 ----
  const handleDeleteTerm = useCallback(
    async (term: ClassArchiveTermSummary) => {
      if (deletingTermKey) return
      setDeletingTermKey(term.termKey)
      setError(null)
      setNotice(null)
      try {
        const nextStatus = await webAdminApi.deleteCampusTerm(term.termKey)
        setStatus(nextStatus)
        setAuditLogs(nextStatus.auditLogs)
        setConfirmDeleteTermKey(null)
        const remain = nextStatus.termsOverview?.terms.length ?? 0
        const active = nextStatus.termsOverview?.terms.find((item) => item.isActive)
        setNotice(
          `已删除「${term.termLabel}」（${term.termKey}）全校课表档案，剩余 ${remain} 个学期${
            active ? `，当前默认学期为「${active.termLabel}」` : '，当前已无任何学期档案'
          }。`,
        )
        void refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setDeletingTermKey(null)
      }
    },
    [deletingTermKey, refresh],
  )

  const handleLogout = () => {
    onLoggedOut()
  }

  const classArchive = status?.classArchive ?? null
  const roomIndex = status?.roomIndex ?? null
  const snapshot = status?.snapshot ?? null
  const forecast = status?.forecastReference ?? null

  const terms = useMemo<ClassArchiveTermSummary[]>(
    () => status?.termsOverview?.terms ?? [],
    [status],
  )
  const activeTerm = useMemo<ClassArchiveTermSummary | null>(
    () => terms.find((item) => item.isActive) ?? null,
    [terms],
  )
  const forecastTargets = useMemo(() => status?.forecastTargets ?? [], [status])

  const overviewCards = useMemo(
    () => [
      {
        key: 'term_library',
        icon: Layers,
        tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300',
        title: '多学期全校课表库',
        badge: terms.length > 0 ? `${terms.length} 个学期` : '未发布',
        badgeTone:
          terms.length > 0
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          { label: '已上传学期', value: String(terms.length) },
          {
            label: '当前默认学期',
            value: activeTerm ? shortTermLabel(activeTerm.termLabel, activeTerm.termKey) : '—',
          },
          {
            label: '活跃学期班级',
            value: activeTerm ? `${activeTerm.classesWithCourses}/${activeTerm.totalClasses}` : '—',
          },
        ],
        footer:
          terms.length > 0
            ? `对外发布：${manifest?.classArchive?.loaded ? '已同步' : '待同步'} · 教室课表随活跃学期自动反建`
            : '尚未上传任何学期全校课表档案',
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
        footer: '随「当前默认学期」的全校课表自动同步重建，切换学期即自动切换',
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
        key: 'forecast_targets',
        icon: Sparkles,
        tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300',
        title: '可推算的前瞻学期',
        badge: forecastTargets.length > 0 ? `${forecastTargets.length} 个` : '无目标',
        badgeTone:
          forecastTargets.length > 0
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
        stats: [
          { label: '目标学期数', value: String(forecastTargets.length) },
          {
            label: '最近目标',
            value: forecastTargets[0]
              ? shortTermLabel(forecastTargets[0].targetTermLabel, forecastTargets[0].targetTermKey)
              : '—',
          },
          {
            label: '独立参考档案',
            value: forecast?.isCustomReference ? '已启用' : '未启用',
          },
        ],
        footer:
          forecastTargets.length > 0
            ? '由已上传的多学期课表自动推算解锁，无需额外配置'
            : '至少上传两个同季节学期（或一个历史学期 + 一个当前学期）后自动解锁',
      },
    ],
    [activeTerm, forecast, forecastTargets, manifest, roomIndex, snapshot, terms.length],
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
              统一维护多学期全校课表库、空教室快照与前瞻数据源，发布后全站用户实时生效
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
          {partialWarning && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1">{partialWarning}</span>
              <button
                type="button"
                onClick={() => setPartialWarning(null)}
                className="rounded px-1 text-amber-600 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                aria-label="关闭部分数据加载失败提示"
              >
                ×
              </button>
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

          {/* ============ 多学期全校课表库（同步驱动教室课表与多学期前瞻） ============ */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
                  <Layers className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-xs font-semibold">多学期全校课表库</h2>
                    <span className="rounded-full bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                      同步驱动教室课表与多学期前瞻
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    每个学期独立存档（timetables-*.jsonl）；上传后自动反建该学期教室课表，并按历史同季节学期自动解锁未来学期的前瞻课表
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  共 {terms.length} 个学期
                </span>
                {activeTerm && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    当前默认：{shortTermLabel(activeTerm.termLabel, activeTerm.termKey)}
                  </span>
                )}
                <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                  前瞻目标：{forecastTargets.length} 个
                </span>
                {classArchive && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <BookOpen className="h-3 w-3" />
                    活跃档案：{classArchive.totalClasses} 班 · {classArchive.colleges.length} 学院
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3 p-4">
              {/* 上传新学期表单（支持拖拽 + 自动识别/手动指定学年学期） */}
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setTermDragOver(true)
                }}
                onDragLeave={() => setTermDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setTermDragOver(false)
                  const file = e.dataTransfer.files?.[0]
                  if (file) void handleTermUpload(file)
                }}
                className={`rounded-xl border-2 border-dashed p-3.5 transition ${
                  termDragOver
                    ? 'border-blue-400 bg-blue-50/70 dark:border-blue-700 dark:bg-blue-950/40'
                    : 'border-slate-200 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-800/30'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-blue-600 shadow-2xs dark:bg-slate-900 dark:text-blue-300">
                      {termBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-semibold">
                        {termBusy ? '正在解析并写入学期档案...' : '上传新学期全校课表（.jsonl）'}
                      </div>
                      <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                        点击右侧按钮选择文件，或直接把 <code>timetables-*.jsonl</code>{' '}
                        拖拽到本区域；已存在的同一学期将被覆盖更新。
                      </p>
                    </div>
                  </div>
                  <input
                    ref={termInputRef}
                    type="file"
                    accept={TERM_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void handleTermUpload(file)
                    }}
                  />
                  <button
                    type="button"
                    disabled={termBusy}
                    onClick={() => termInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:opacity-95 disabled:opacity-50"
                    style={{ backgroundColor: 'var(--brand-primary)' }}
                  >
                    <FileJson className="h-4 w-4" />
                    选择 .jsonl 文件
                  </button>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      学期识别方式
                    </span>
                    <select
                      value={termInputMode}
                      onChange={(e) => {
                        const mode = e.target.value === 'manual' ? 'manual' : 'auto'
                        setTermInputMode(mode)
                        if (mode === 'manual' && !manualYearStart) {
                          setManualYearStart(String(new Date().getFullYear()))
                        }
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="auto">自动识别（推荐，读文件名/内容）</option>
                      <option value="manual">手动指定学年与学期</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      学年起始年（如 2025 表示 2025-2026 学年）
                    </span>
                    <input
                      type="number"
                      min={1900}
                      max={2098}
                      step={1}
                      value={manualYearStart}
                      disabled={termInputMode === 'auto'}
                      onChange={(e) => setManualYearStart(e.target.value)}
                      placeholder="自动识别"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800/60"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      学期
                    </span>
                    <select
                      value={manualTerm}
                      disabled={termInputMode === 'auto'}
                      onChange={(e) => setManualTerm(Number(e.target.value) === 2 ? 2 : 1)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800/60"
                    >
                      <option value={1}>第 1 学期（秋季）</option>
                      <option value={2}>第 2 学期（春季）</option>
                    </select>
                  </label>
                </div>

                <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={setAsActiveOnUpload}
                    onChange={(e) => setSetAsActiveOnUpload(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    上传后设为<strong>当前默认学期</strong>
                    （教室课表与用户端「全校课表」将立即切换到该学期）
                  </span>
                </label>
              </div>

              {/* 已上传多学期列表 */}
              {terms.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-400 dark:border-slate-700">
                  {loading && !status
                    ? '正在加载学期档案...'
                    : '多学期课表库为空，请先上传至少一个学期的全校课表 .jsonl 档案'}
                </div>
              ) : (
                <div className="space-y-2">
                  {terms.map((term) => {
                    const confirmingDelete = confirmDeleteTermKey === term.termKey
                    const activating = activatingTermKey === term.termKey
                    const deleting = deletingTermKey === term.termKey
                    const rowBusy = activating || deleting
                    return (
                      <div
                        key={term.termKey}
                        className={`rounded-xl border px-3.5 py-3 transition ${
                          term.isActive
                            ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/25'
                            : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {term.termLabel}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {term.termKey}
                              </span>
                              {term.isActive && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  <Star className="h-2.5 w-2.5" />
                                  当前默认学期
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
                              <span className="max-w-64 truncate">
                                来源：{term.sourceName ?? '未记录'}
                              </span>
                              <span>
                                班级 {term.classesWithCourses}/{term.totalClasses} 有课
                              </span>
                              <span>
                                反建教室 {term.totalRooms} 间 · 教学楼 {term.totalBuildings} 栋
                              </span>
                              <span>学院 {term.colleges.length} 个</span>
                              <span className="inline-flex items-center gap-1">
                                <Clock3 className="h-3 w-3" />
                                {formatTimestamp(term.savedAt)}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {!term.isActive && !confirmingDelete && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleActivateTerm(term)}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                              >
                                {activating ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                )}
                                设为当前默认学期
                              </button>
                            )}
                            {!confirmingDelete ? (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => setConfirmDeleteTermKey(term.termKey)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                删除该学期
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 dark:border-rose-900 dark:bg-rose-950/40">
                                <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                  确认删除「{shortTermLabel(term.termLabel, term.termKey)}」？
                                </span>
                                <button
                                  type="button"
                                  disabled={deleting}
                                  onClick={() => void handleDeleteTerm(term)}
                                  className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                                  确认删除
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTermKey(null)}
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
                  })}
                </div>
              )}

              {/* 自动推算的前瞻学期预览条 */}
              <div
                className={`rounded-xl border px-3.5 py-3 ${
                  forecastTargets.length > 0
                    ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/25'
                    : 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/30'
                }`}
              >
                <div className="flex items-start gap-2">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] leading-relaxed font-medium text-amber-900 dark:text-amber-200">
                      {forecastTargets.length > 0
                        ? `基于当前已上传的多学期全校课表，系统已自动解锁以下 ${forecastTargets.length} 个未来学期的前瞻课表：`
                        : '基于当前已上传的多学期全校课表，暂未推算出自解锁的前瞻学期。'}
                    </p>
                    {forecastTargets.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {forecastTargets.map((target) => (
                          <span
                            key={target.targetTermKey}
                            className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-amber-200 bg-white px-2 py-1 text-[10px] text-amber-900 shadow-2xs dark:border-amber-900/70 dark:bg-slate-900 dark:text-amber-200"
                          >
                            <span className="font-semibold">{target.targetTermLabel}</span>
                            <span className="text-amber-600 dark:text-amber-400">
                              （复用 {target.defaultReferenceTermLabel}）
                            </span>
                            <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              {offsetDescription(target.offsetSemesters)} · 届次差{' '}
                              {target.defaultGradeDelta}
                              {target.availableReferenceTerms.length > 1
                                ? ` · 可选参考 ${target.availableReferenceTerms.length} 个`
                                : ''}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                        提示：前瞻目标需要「同一季节（同为秋季或同为春季）」的历史学期作为参考源。
                        例如同时上传 2025-2026 第 1 学期与 2026-2027 第 1 学期后，系统会自动解锁 2027-2028 第
                        1 学期的前瞻课表。
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* 旧版独立前瞻参考档案（兼容保留，可选） */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setLegacyForecastOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                >
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {legacyForecastOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                    旧版独立前瞻参考档案（可选，仅用于单档案模式）
                  </span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {forecast?.isCustomReference ? '已启用' : '未启用'}
                  </span>
                </button>
                {legacyForecastOpen && (
                  <div className="border-t border-slate-100 px-3 py-2.5 dark:border-slate-800">
                    <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                      多学期课表库已能自动推算前瞻目标，通常无需再单独上传。
                      仅在需要「指定一份与主档案无关的历史档案」时使用；当前状态：
                      {forecast?.loaded
                        ? `${SOURCE_MODE_LABELS[forecast.sourceMode ?? 'none']} · ${forecast.totalClasses} 个班级 · ${forecast.availableGrades.length} 个年级`
                        : '暂无数据源'}
                    </p>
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
                )}
              </div>
            </div>
          </section>

          {/* ============ 空教室离线快照（独立维护） ============ */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
                  <Compass className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold">空教室离线快照</h2>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    campus-snapshot-*.json · 供「空教室查询」离线检索
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  snapshot?.loaded
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {snapshot?.loaded ? '已发布' : '未发布'}
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              供「空教室查询」离线检索使用，上传后立即替换旧快照并全站生效；与多学期课表库相互独立维护。
            </p>
            <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              {snapshot?.loaded
                ? `当前：${snapshot.academicYear || '未知学年'} 第 ${snapshot.term ?? 1} 学期 · ${snapshot.roomCount} 间教室 · 摘要 ${shortDigest(snapshot.digest)}`
                : '当前未发布任何空教室快照'}
            </div>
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
