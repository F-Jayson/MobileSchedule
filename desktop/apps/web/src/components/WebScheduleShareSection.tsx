import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  formatWeekInterval,
  type RedeemedScheduleShare,
  type ScheduleShareCreated,
  type ScheduleShareSummary,
  type SharedScheduleCourseItem,
} from '@fjnu-schedule/core'
import {
  AlertCircle,
  Ban,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Copy,
  Download,
  Loader2,
  LogIn,
  RefreshCw,
  Share2,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react'
import { useAppStore } from '@renderer/stores/appStore'
import { useScheduleStore } from '@renderer/stores/scheduleStore'
import { webAccountApi } from '../api/webScheduleApi'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

const SHARE_TTL_OPTIONS = [
  { label: '15 分钟', minutes: 15 },
  { label: '1 小时', minutes: 60 },
  { label: '24 小时', minutes: 1440 },
  { label: '7 天', minutes: 10080 },
]

const SHARE_MAX_USE_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '仅 1 次', value: 1 },
  { label: '最多 5 次', value: 5 },
  { label: '最多 20 次', value: 20 },
  { label: '不限次数', value: null },
]

function formatDateTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatRemaining(expiresAt: number): string {
  const diffMs = expiresAt - Date.now()
  if (diffMs <= 0) return '已过期'
  const mins = Math.ceil(diffMs / 60_000)
  if (mins < 60) return `剩余 ${mins} 分钟`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `剩余 ${hours} 小时`
  return `剩余 ${Math.floor(hours / 24)} 天`
}

function shareStatus(item: ScheduleShareSummary): { label: string; tone: 'active' | 'muted' | 'danger' } {
  if (item.revoked) return { label: '已作废', tone: 'danger' }
  if (item.expiresAt <= Date.now()) return { label: '已过期', tone: 'muted' }
  if (item.maxUses !== null && item.usedCount >= item.maxUses) return { label: '已用完', tone: 'muted' }
  return { label: '可用', tone: 'active' }
}

/**
 * 把用户输入/粘贴的分享码规整为大写 `SC-XXXX-XXXX-XXXX` 形态。
 * 兼容带空格、小写、缺少连字符或漏写 `SC-` 前缀的粘贴内容。
 */
export function normalizeShareCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!cleaned) return ''
  let body = cleaned.startsWith('SC') ? cleaned.slice(2) : cleaned
  if (body.length > 12 && body.startsWith('SC')) body = body.slice(2)
  body = body.slice(0, 12)
  if (body.length === 0) return ''
  const groups = body.match(/.{1,4}/g) ?? []
  return `SC-${groups.join('-')}`
}

/** 输入框展示态：保留用户输入的大写文本，仅在失焦时规整分组 */
function displayShareCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9-]/g, '')
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function describeCourse(course: SharedScheduleCourseItem): string {
  const sections =
    course.startSection === course.endSection
      ? `第 ${course.startSection} 节`
      : `第 ${course.startSection}-${course.endSection} 节`
  const parts = [WEEKDAYS[course.dayOfWeek - 1] ?? `周${course.dayOfWeek}`, sections]
  if (course.teacher) parts.push(course.teacher)
  if (course.location) parts.push(course.location)
  return parts.join(' · ')
}

function sortCourses(courses: SharedScheduleCourseItem[]): SharedScheduleCourseItem[] {
  return [...courses].sort(
    (a, b) =>
      a.dayOfWeek - b.dayOfWeek ||
      a.startSection - b.startSection ||
      a.name.localeCompare(b.name, 'zh-CN'),
  )
}

// ==================== 分享码生成与管理 ====================

/**
 * 课表分享码生成与管理卡片（已登录用户）。
 * 生成 SC-XXXX-XXXX-XXXX 明文分享码（仅创建时展示一次），并管理已创建分享码的作废。
 */
export function WebScheduleShareManagerCard() {
  const { semesters, activeWeek } = useScheduleStore()
  const activeSemesterId = activeWeek?.semester.id ?? semesters[0]?.id ?? 0
  const [shares, setShares] = useState<ScheduleShareSummary[]>([])
  const [created, setCreated] = useState<ScheduleShareCreated | null>(null)
  const [semesterId, setSemesterId] = useState<number>(0)
  const [label, setLabel] = useState('')
  const [ttlMinutes, setTtlMinutes] = useState(1440)
  const [maxUses, setMaxUses] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const loadShares = useCallback(async () => {
    try {
      const list = await webAccountApi.listScheduleShares()
      setShares(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void loadShares()
  }, [loadShares])

  // 默认选中当前活跃学期
  useEffect(() => {
    if (semesterId === 0 && activeSemesterId > 0) {
      setSemesterId(activeSemesterId)
    }
  }, [activeSemesterId, semesterId])

  const handleCreate = async () => {
    setBusy(true)
    setError(null)
    setMessage(null)
    setCopied(false)
    try {
      const result = await webAccountApi.createScheduleShare({
        semesterId: semesterId > 0 ? semesterId : undefined,
        label: label.trim() ? label.trim() : undefined,
        ttlMinutes,
        maxUses,
      })
      setCreated(result)
      setLabel('')
      setShares((prev) => [result, ...prev.filter((item) => item.id !== result.id)])
      setMessage('课表分享码已生成，请立即复制发送给同学（明文仅本次展示）')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRevoke = async (shareId: number) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await webAccountApi.revokeScheduleShare(shareId)
      setShares((prev) =>
        prev.map((item) => (item.id === shareId ? { ...item, revoked: true } : item)),
      )
      if (created?.id === shareId) setCreated({ ...created, revoked: true })
      setMessage('已作废该课表分享码，同学将无法再使用它导入课表')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const activeCount = shares.filter((item) => shareStatus(item).tone === 'active').length

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Share2 className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <div>
            <h2 className="text-base font-semibold">课表分享码（SC-XXXX-XXXX-XXXX）</h2>
            <p className="text-xs text-slate-500">
              生成限时课表分享码发给同学，对方在网页版「课表导入」或安卓版输入后即可预览并一键导入你的课表（
              共 {shares.length} 条记录，{activeCount} 条可用）
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadShares()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          刷新列表
        </button>
      </div>

      {message && (
        <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* 生成表单 */}
      <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1 block text-[11px] text-slate-500" htmlFor="share-semester">
            分享学期
          </label>
          <select
            id="share-semester"
            value={semesterId}
            onChange={(e) => setSemesterId(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
          >
            {semesters.length === 0 && <option value={0}>（暂无学期，请先导入课表）</option>}
            {semesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {semester.displayName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500" htmlFor="share-label">
            备注（可选）
          </label>
          <input
            id="share-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="如：计本 2301 班课表"
            maxLength={40}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500" htmlFor="share-ttl">
            有效期
          </label>
          <select
            id="share-ttl"
            value={ttlMinutes}
            onChange={(e) => setTtlMinutes(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
          >
            {SHARE_TTL_OPTIONS.map((opt) => (
              <option key={opt.minutes} value={opt.minutes}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500" htmlFor="share-max-uses">
            使用次数上限
          </label>
          <select
            id="share-max-uses"
            value={maxUses === null ? 'UNLIMITED' : String(maxUses)}
            onChange={(e) => setMaxUses(e.target.value === 'UNLIMITED' ? null : Number(e.target.value))}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
          >
            {SHARE_MAX_USE_OPTIONS.map((opt) => (
              <option key={opt.label} value={opt.value === null ? 'UNLIMITED' : String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || semesters.length === 0}
          onClick={() => void handleCreate()}
          className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          <Ticket className="h-3.5 w-3.5" />
          {busy ? '生成中...' : '生成课表分享码'}
        </button>
        <span className="text-[11px] text-slate-400">
          分享码仅包含课名、教师、教室、节次与周次，不含待办、备注与任何账号信息
        </span>
      </div>

      {/* 本次生成的明文分享码 */}
      {created && (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-900/70 dark:bg-amber-950/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-mono text-lg font-bold tracking-[0.18em] text-amber-900 dark:text-amber-200">
              {created.code}
            </code>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(created.code)
                  setCopied(ok)
                  if (!ok) setError('复制失败，请手动选中分享码复制')
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copied ? '已复制' : '一键复制'}
              </button>
              <button
                type="button"
                onClick={() => setCreated(null)}
                className="rounded-lg px-2 py-1 text-[11px] text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
              >
                隐藏
              </button>
            </div>
          </div>
          <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
            分享码明文仅在此刻展示一次，请立即复制发送给同学 ·{' '}
            {created.revoked ? '已作废' : formatRemaining(created.expiresAt)} ·{' '}
            {created.semesterName} · {created.courseCount} 门课
          </div>
        </div>
      )}

      {/* 已创建的分享码列表 */}
      <div className="mt-4">
        {shares.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
            还没有生成过课表分享码，选择学期后点击「生成课表分享码」即可创建
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
            {shares.map((item) => {
              const status = shareStatus(item)
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] tracking-wider dark:bg-slate-800">
                      {item.codePreview}
                    </code>
                    <span className="font-medium">{item.label}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {item.semesterName}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {item.courseCount} 门课 · 已用 {item.usedCount}
                      {item.maxUses !== null ? `/${item.maxUses}` : ''} 次 · 过期时间{' '}
                      {formatDateTime(item.expiresAt)}（{formatRemaining(item.expiresAt)}）
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        status.tone === 'active'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : status.tone === 'danger'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {status.label}
                    </span>
                  </div>
                  {status.tone === 'active' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevoke(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Ban className="h-3 w-3" />
                      一键作废
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">{status.label}</span>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}

// ==================== 分享码兑换导入 ====================

interface WebScheduleShareImportCardProps {
  /** 当前是否已登录：已登录才展示「一键导入到我的课表」 */
  isAuthenticated: boolean
  /** 未登录时的登录引导（由宿主页面提供，如 OIDC 登录） */
  onRequireLogin?: () => void
  /** 导入成功后跳转到课表的回调（默认使用全局标签页切换） */
  onViewSchedule?: () => void
  className?: string
}

/**
 * 通过课表分享码预览 / 导入他人课表面板。
 * 未登录访客也可兑换并完整预览课程；已登录用户可一键写入自己的云端学期。
 */
export function WebScheduleShareImportCard({
  isAuthenticated,
  onRequireLogin,
  onViewSchedule,
  className,
}: WebScheduleShareImportCardProps) {
  const { semesters, refreshAll } = useScheduleStore()
  const { setActiveTab } = useAppStore()
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<RedeemedScheduleShare | null>(null)
  const [redeeming, setRedeeming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append')
  const [target, setTarget] = useState<'auto' | number>('auto')
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [success, setSuccess] = useState<{ count: number; semesterName: string } | null>(null)

  const sortedCourses = useMemo(
    () => (preview ? sortCourses(preview.courses) : []),
    [preview],
  )

  /** 规整后的分享码（用户输入过程与粘贴内容都能正确识别） */
  const normalizedCode = useMemo(() => normalizeShareCode(code), [code])
  const codeReady = normalizedCode.length === 17

  const applyTargetDefault = useCallback(
    (snapshot: RedeemedScheduleShare) => {
      const matched = semesters.find((semester) => semester.displayName === snapshot.semesterName)
      setTarget(matched ? matched.id : 'auto')
    },
    [semesters],
  )

  const handleRedeem = async (event?: React.FormEvent) => {
    event?.preventDefault()
    setError(null)
    setSuccess(null)
    setProgress(null)
    if (!codeReady) {
      setError('请输入完整的课表分享码（格式：SC-XXXX-XXXX-XXXX）')
      return
    }
    setRedeeming(true)
    try {
      const result = await webAccountApi.redeemScheduleShare(normalizedCode)
      setPreview(result)
      applyTargetDefault(result)
    } catch (err) {
      setPreview(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRedeeming(false)
    }
  }

  const handleImport = async () => {
    const api = window.scheduleApi
    if (!api || !preview) return
    setImporting(true)
    setError(null)
    setSuccess(null)
    setProgress({ done: 0, total: preview.courses.length })
    try {
      let semesterId: number
      if (target === 'auto') {
        const matched = semesters.find(
          (semester) => semester.displayName === preview.semesterName,
        )
        if (matched) {
          semesterId = matched.id
        } else {
          const created = await api.createSemester(
            {
              displayName: preview.semesterName,
              firstWeekMonday: preview.firstWeekMonday,
              totalWeeks: preview.totalWeeks,
              totalSections: preview.totalSections,
              sectionTimes: preview.sectionTimes,
            },
            true,
          )
          semesterId = created.id
        }
      } else {
        semesterId = target
      }

      const drafts = sortedCourses.map((course) => ({
        name: course.name,
        teacher: course.teacher ?? null,
        location: course.location ?? null,
        dayOfWeek: course.dayOfWeek,
        startSection: course.startSection,
        endSection: course.endSection,
        weeks: [...course.weeks],
      }))

      let done = 0
      if (importMode === 'replace') {
        // 覆盖导入走单请求单事务：服务端先整体校验再清空重建，
        // 中途失败时旧课表保持原样，不会出现「清空了却只写一半」。
        const replaced = await api.batchReplaceCourses(semesterId, drafts)
        done = replaced.replaced
        setProgress({ done, total: drafts.length })
      } else {
        for (const draft of drafts) {
          await api.createCourse(semesterId, draft)
          done += 1
          setProgress({ done, total: drafts.length })
        }
      }

      await refreshAll(null)
      setSuccess({ count: done, semesterName: preview.semesterName })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }

  const viewSchedule = () => {
    if (onViewSchedule) onViewSchedule()
    else setActiveTab('schedule')
  }

  return (
    <section
      className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900 ${className ?? ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <div>
            <h2 className="text-base font-semibold">通过课表分享码预览 / 导入他人课表</h2>
            <p className="text-xs text-slate-500">
              输入同学发给你的 <code className="font-mono">SC-XXXX-XXXX-XXXX</code> 分享码，免登录即可完整预览对方课表；
              登录后可一键保存到自己的云端课表
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
          <Sparkles className="h-3 w-3" />
          安卓版可免登录导入
        </span>
      </div>

      <form onSubmit={(e) => void handleRedeem(e)} className="mt-3 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <ClipboardCopy className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(displayShareCode(e.target.value))}
            onBlur={() => setCode((prev) => normalizeShareCode(prev))}
            onPaste={(e) => {
              e.preventDefault()
              setCode(normalizeShareCode(e.clipboardData.getData('text')))
            }}
            placeholder="SC-XXXX-XXXX-XXXX"
            spellCheck={false}
            autoComplete="off"
            maxLength={24}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 font-mono text-sm tracking-wider uppercase focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <button
          type="submit"
          disabled={redeeming || !codeReady}
          className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs disabled:opacity-45"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {redeeming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {redeeming ? '获取中...' : '获取课表预览'}
        </button>
        {preview && (
          <button
            type="button"
            onClick={() => {
              setPreview(null)
              setSuccess(null)
              setError(null)
              setCode('')
            }}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            清空
          </button>
        )}
      </form>

      {error && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            导入成功！已把「{success.semesterName}」的 {success.count} 条课程写入你的云端课表。
          </span>
          <button
            type="button"
            onClick={viewSchedule}
            className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
          >
            前往查看课表
          </button>
        </div>
      )}

      {preview && (
        <div className="mt-3 space-y-3">
          {/* 分享快照概要 */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/40">
            <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200">
              <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              分享人：{preview.ownerNickname || preview.ownerLabel}
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-600 shadow-2xs dark:bg-slate-900 dark:text-slate-300">
              {preview.semesterName}
            </span>
            <span className="text-[11px] text-slate-500">
              {preview.courses.length} 门课 · 共 {preview.totalWeeks} 周 · {preview.totalSections} 节/天
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Clock className="h-3 w-3" />
              分享码{formatRemaining(preview.expiresAt)}（{formatDateTime(preview.expiresAt)} 过期）
            </span>
            {preview.label && <span className="text-[11px] text-slate-400">备注：{preview.label}</span>}
          </div>

          {/* 课程完整预览 */}
          {sortedCourses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
              该分享码中没有课程
            </div>
          ) : (
            <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
              {sortedCourses.map((course, index) => (
                <div
                  key={`${course.name}-${course.dayOfWeek}-${course.startSection}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{course.name}</div>
                    <div className="text-[11px] text-slate-500">{describeCourse(course)}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {formatWeekInterval(course.weeks)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 已登录：一键导入 */}
          {isAuthenticated ? (
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">导入到目标学期</label>
                  <select
                    value={target === 'auto' ? 'AUTO' : String(target)}
                    onChange={(e) =>
                      setTarget(e.target.value === 'AUTO' ? 'auto' : Number(e.target.value))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="AUTO">
                      按分享快照自动创建 / 匹配学期（{preview.semesterName}）
                    </option>
                    {semesters.map((semester) => (
                      <option key={semester.id} value={semester.id}>
                        {semester.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">导入模式</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setImportMode('append')}
                      className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                        importMode === 'append'
                          ? 'border-blue-500 bg-blue-50/80 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="font-semibold">追加导入</div>
                      <div className="text-[10px] opacity-80">保留目标学期现有课程</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                        importMode === 'replace'
                          ? 'border-amber-500 bg-amber-50/80 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="font-semibold">清空后导入</div>
                      <div className="text-[10px] opacity-80">先清空目标学期课程</div>
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={importing || sortedCourses.length === 0}
                  onClick={() => void handleImport()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {importing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CalendarPlus className="h-3.5 w-3.5" />
                  )}
                  {importing
                    ? progress
                      ? `导入中 ${progress.done}/${progress.total}`
                      : '导入中...'
                    : '一键导入到我的课表'}
                </button>
                <span className="text-[11px] text-slate-400">
                  {target === 'auto'
                    ? '将按分享快照的周次与节次自动创建（或匹配同名）学期并导入'
                    : '导入到已选择的学期'}
                  {importMode === 'replace' ? '，并先清空该学期原有课程' : '，原有课程会保留'}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              <p className="leading-relaxed">
                <strong>当前未登录，可完整预览课表。</strong>
                登录后即可一键把这份课表保存到自己的云端课表；也可以在安卓版「师大课程表」中免登录直接导入。
              </p>
              {onRequireLogin && (
                <button
                  type="button"
                  onClick={onRequireLogin}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white"
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                >
                  <LogIn className="h-3 w-3" />
                  登录后一键保存到云端课表
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
