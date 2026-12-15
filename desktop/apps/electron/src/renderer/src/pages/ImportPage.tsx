import { useEffect, useState } from 'react'
import {
  currentZhengfangTerm,
  formatWeekInterval,
  type ClassArchiveLoadInfo,
  type ClassTimetableSummary,
  type ImportCommitReceipt,
  type ImportPreviewSummary,
  type RedeemedScheduleShare,
  type SharedScheduleCourseItem,
} from '@fjnu-schedule/core'
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  DownloadCloud,
  ExternalLink,
  FileJson,
  FolderOpen,
  GraduationCap,
  Loader2,
  Search,
  ShieldCheck,
  Ticket,
  Users,
  XCircle,
} from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'
import { useAppStore } from '../stores/appStore'
import { describeCloudError, getCloudApi } from '../components/settings/CloudAccountCard'

const WEEKDAYS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']
/** 班级搜索结果上限；达到上限时界面提示用户细化关键字，避免「静默截断」。 */
const CLASS_SEARCH_LIMIT = 80

/** 分享码中单条课程的展示文案（周几 · 节次 · 教师 · 地点）。 */
function describeSharedCourse(course: SharedScheduleCourseItem): string {
  const sections =
    course.startSection === course.endSection
      ? `第 ${course.startSection} 节`
      : `第 ${course.startSection}-${course.endSection} 节`
  const parts = [WEEKDAYS[course.dayOfWeek] ?? `周${course.dayOfWeek}`, sections]
  if (course.teacher) parts.push(course.teacher)
  if (course.location) parts.push(course.location)
  return parts.join(' · ')
}

function sortSharedCourses(courses: SharedScheduleCourseItem[]): SharedScheduleCourseItem[] {
  return [...courses].sort(
    (a, b) =>
      a.dayOfWeek - b.dayOfWeek ||
      a.startSection - b.startSection ||
      a.name.localeCompare(b.name, 'zh-CN'),
  )
}

/** 分享码格式规整：兼容小写、缺少连字符与漏写 SC- 前缀的粘贴内容。 */
function normalizeShareCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!cleaned) return ''
  let body = cleaned.startsWith('SC') ? cleaned.slice(2) : cleaned
  if (body.length > 12 && body.startsWith('SC')) body = body.slice(2)
  body = body.slice(0, 12)
  if (body.length === 0) return ''
  const groups = body.match(/.{1,4}/g) ?? []
  return `SC-${groups.join('-')}`
}

/**
 * 桌面端专属：课表分享码（SC-XXXX-XXXX-XXXX）快速导入面板。
 *
 * 仅在 Electron 桌面端且 preload 已暴露 `redeemCloudScheduleShare` 时渲染；
 * 与 Web 端「课表分享码」面板逻辑一致，但直接落盘到本地 SQLite 学期。
 */
function ShareCodeImportCard({ onViewSchedule }: { onViewSchedule: () => void }) {
  const { refreshAll } = useScheduleStore()
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<RedeemedScheduleShare | null>(null)
  const [redeeming, setRedeeming] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{ count: number; semesterName: string } | null>(null)

  const normalizedCode = normalizeShareCode(code)
  const codeReady = normalizedCode.length === 17
  const sortedCourses = preview ? sortSharedCourses(preview.courses) : []

  const handleRedeem = async (event?: React.FormEvent) => {
    event?.preventDefault()
    const api = getCloudApi()
    if (!api?.redeemCloudScheduleShare) return
    setError(null)
    setSuccess(null)
    if (!codeReady) {
      setError('请输入完整的课表分享码（格式：SC-XXXX-XXXX-XXXX）')
      return
    }
    setRedeeming(true)
    try {
      setPreview(await api.redeemCloudScheduleShare(normalizedCode))
    } catch (err) {
      setPreview(null)
      setError(describeCloudError(err))
    } finally {
      setRedeeming(false)
    }
  }

  const handleImport = async () => {
    const api = getCloudApi()
    if (!api?.importRedeemedScheduleShare || !preview) return
    setImporting(true)
    setError(null)
    setSuccess(null)
    try {
      const result = await api.importRedeemedScheduleShare(preview, true)
      await refreshAll(null)
      setSuccess({ count: result.importedCount, semesterName: result.semester.displayName })
    } catch (err) {
      setError(describeCloudError(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 shadow-2xs dark:border-amber-900/60 dark:bg-amber-950/20">
      <div className="flex items-center gap-2">
        <Ticket className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        <div>
          <h2 className="text-sm font-semibold">分享码快速导入（SC-XXXX-XXXX-XXXX）</h2>
          <p className="text-xs text-slate-500">
            输入同学发给你的分享码即可预览对方课表，并一键导入为本地新学期（免登录可用）
          </p>
        </div>
      </div>

      <form onSubmit={(e) => void handleRedeem(e)} className="mt-3 flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <ClipboardCopy className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
            onBlur={() => setCode((prev) => normalizeShareCode(prev))}
            onPaste={(e) => {
              e.preventDefault()
              setCode(normalizeShareCode(e.clipboardData.getData('text')))
            }}
            placeholder="SC-XXXX-XXXX-XXXX"
            spellCheck={false}
            autoComplete="off"
            maxLength={24}
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 font-mono text-sm tracking-wider uppercase focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <button
          type="submit"
          disabled={redeeming || !codeReady}
          className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs disabled:opacity-45"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {redeeming ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          {redeeming ? '获取中…' : '兑换并预览课表'}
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
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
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
            导入成功！已把「{success.semesterName}」的 {success.count} 条课程写入本地课表。
          </span>
          <button
            type="button"
            onClick={onViewSchedule}
            className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
          >
            前往查看课表
          </button>
        </div>
      )}

      {preview && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
            <span className="inline-flex items-center gap-1 font-medium">
              <Users className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              分享人：{preview.ownerNickname || preview.ownerLabel}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] dark:bg-slate-800">
              {preview.semesterName}
            </span>
            <span className="text-[11px] text-slate-500">
              {preview.courses.length} 门课 · 共 {preview.totalWeeks} 周 · {preview.totalSections} 节/天
            </span>
            {preview.label && (
              <span className="text-[11px] text-slate-400">备注：{preview.label}</span>
            )}
          </div>

          {sortedCourses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
              该分享码中没有课程
            </div>
          ) : (
            <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white px-3 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {sortedCourses.map((course, index) => (
                <div
                  key={`${course.name}-${course.dayOfWeek}-${course.startSection}-${index}`}
                  className="flex items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{course.name}</div>
                    <div className="text-[11px] text-slate-500">{describeSharedCourse(course)}</div>
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {formatWeekInterval(course.weeks)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={importing || sortedCourses.length === 0}
              onClick={() => void handleImport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {importing ? '导入中…' : '一键导入为新学期'}
            </button>
            <span className="text-[11px] text-slate-400">
              将按分享快照的周次与节次自动创建（或匹配同名）学期并设为当前学期
            </span>
          </div>
        </div>
      )}
    </section>
  )
}

export function ImportPage() {
  const { semesters, activeWeek, refreshAll } = useScheduleStore()
  const { setActiveTab } = useAppStore()
  const defaultTerm = currentZhengfangTerm()

  const runtimeKind = window.scheduleApi?.capabilities?.runtime ?? 'electron'
  const isWebRuntime = runtimeKind === 'web'
  const supportsZhengfangWindow =
    window.scheduleApi?.capabilities?.supportsZhengfangWindow ?? true
  // 校园档案上传/清除仅在 Electron 离线桌面端可用；Web 端统一由管理端维护
  const allowLocalCampusImport =
    runtimeKind !== 'web' && (window.scheduleApi?.capabilities?.canManageCampusArchive ?? true)
  const [importMode, setImportMode] = useState<'class_jsonl' | 'zhengfang_online'>(
    isWebRuntime ? 'zhengfang_online' : 'class_jsonl',
  )
  const [targetSemesterId, setTargetSemesterId] = useState<number>(
    activeWeek?.semester.id ?? semesters[0]?.id ?? 0,
  )
  const [yearStart, setYearStart] = useState(defaultTerm.yearStart)
  const [term, setTerm] = useState<1 | 2>(defaultTerm.term)
  const [windowOpened, setWindowOpened] = useState(false)
  const [rawJsonInput, setRawJsonInput] = useState('')
  const [showOfflinePaste, setShowOfflinePaste] = useState(!supportsZhengfangWindow)

  // 全校班级课表 JSONL 状态
  const [archiveInfo, setArchiveInfo] = useState<ClassArchiveLoadInfo | null>(null)
  const [selectedCollege, setSelectedCollege] = useState('ALL')
  const [classKeyword, setClassKeyword] = useState('')
  const [classResults, setClassResults] = useState<ClassTimetableSummary[]>([])
  const [classResultsTruncated, setClassResultsTruncated] = useState(false)

  const [preview, setPreview] = useState<ImportPreviewSummary | null>(null)
  const [receipt, setReceipt] = useState<ImportCommitReceipt | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 桌面端专属：课表分享码（SC-XXXX-XXXX-XXXX）快速导入，仅 Electron 且 preload 暴露兑换能力时可用
  const supportsShareImport =
    !isWebRuntime && typeof getCloudApi()?.redeemCloudScheduleShare === 'function'

  const effectiveSemesterId =
    targetSemesterId || activeWeek?.semester.id || semesters[0]?.id || 0

  useEffect(() => {
    let cancelled = false
    window.scheduleApi
      ?.getClassJsonlInfo()
      .then((info) => {
        if (cancelled) return
        setArchiveInfo(info)
        // Web 端：服务端尚未发布全校课表档案时，默认切换到正方课表 JSON 导入
        if (isWebRuntime && !info) setImportMode('zhengfang_online')
      })
      .catch(() => {
        if (!cancelled && isWebRuntime) setImportMode('zhengfang_online')
      })
    return () => {
      cancelled = true
    }
  }, [isWebRuntime])

  useEffect(() => {
    if (!archiveInfo) {
      setClassResults([])
      setClassResultsTruncated(false)
      return
    }
    let cancelled = false
    // 逐键请求会打满接口，且响应乱序时旧结果会覆盖新结果：250ms 防抖 + cancelled 守卫。
    const timer = window.setTimeout(() => {
      window.scheduleApi
        ?.searchClassJsonl({
          keyword: classKeyword,
          college: selectedCollege,
          onlyWithCourses: true,
          limit: CLASS_SEARCH_LIMIT,
        })
        .then((rows) => {
          if (cancelled) return
          setClassResults(rows)
          setClassResultsTruncated(rows.length >= CLASS_SEARCH_LIMIT)
        })
        .catch(() => {
          if (cancelled) return
          setClassResults([])
          setClassResultsTruncated(false)
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [archiveInfo, classKeyword, selectedCollege])

  const handlePickClassJsonl = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setBusy(true)
    setError(null)
    setReceipt(null)
    try {
      const info = await api.pickClassJsonlFile()
      if (info) {
        setArchiveInfo(info)
        setSelectedCollege('ALL')
        setClassKeyword('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePreviewClass = async (classKey: string) => {
    const api = window.scheduleApi
    if (!api || !effectiveSemesterId) return
    setBusy(true)
    setError(null)
    setReceipt(null)
    try {
      const summary = await api.prepareClassJsonlPreview(effectiveSemesterId, classKey)
      setPreview(summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleOpenWindow = async () => {
    const api = window.scheduleApi
    if (!api) return
    setError(null)
    setReceipt(null)
    await api.openZhengfangLoginWindow()
    setWindowOpened(true)
  }

  const handleReadFromWindow = async () => {
    const api = window.scheduleApi
    if (!api || !effectiveSemesterId) return
    setBusy(true)
    setError(null)
    try {
      const summary = await api.readZhengfangFromWindow(effectiveSemesterId, { yearStart, term })
      setPreview(summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleParseOfflineJson = async () => {
    const api = window.scheduleApi
    if (!api || !effectiveSemesterId || !rawJsonInput.trim()) return
    setBusy(true)
    setError(null)
    try {
      const summary = await api.prepareZhengfangFromJson(effectiveSemesterId, rawJsonInput, {
        yearStart,
        term,
      })
      setPreview(summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCommit = async () => {
    const api = window.scheduleApi
    if (!api || !preview) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.commitImportPreview(preview.previewId)
      setReceipt(result)
      setPreview(null)
      if (windowOpened) {
        await api.closeZhengfangLoginWindow()
        setWindowOpened(false)
      }
      await refreshAll(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = async () => {
    const api = window.scheduleApi
    if (api && preview) {
      await api.discardImportPreview(preview.previewId)
    }
    setPreview(null)
  }

  if (semesters.length === 0) {
    // 桌面端尚无任何学期时，仍允许先通过分享码一键导入为新学期
    if (supportsShareImport) {
      return (
        <div className="mx-auto flex h-full max-w-5xl flex-col gap-5 overflow-y-auto p-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500 shadow-2xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            当前还没有任何学期。你可以先用下面的分享码快速导入一份同学的课表，或前往「设置中心」新建学期后再进行教务导入。
          </div>
          <ShareCodeImportCard onViewSchedule={() => setActiveTab('schedule')} />
        </div>
      )
    }
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
        请先在「周课表」或「设置中心」创建一个目标学期，再进行课表导入。
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-5 overflow-y-auto p-6">
      {/* 目标学期与导入方式切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setImportMode('class_jsonl')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium ${
              importMode === 'class_jsonl'
                ? 'text-white shadow-xs'
                : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
            style={
              importMode === 'class_jsonl' ? { backgroundColor: 'var(--brand-primary)' } : undefined
            }
          >
            <GraduationCap className="h-4 w-4" />
            {allowLocalCampusImport ? '全校班级课表 (.jsonl) 导入' : '全校班级课表（只读检索）'}
          </button>
          <button
            type="button"
            onClick={() => setImportMode('zhengfang_online')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium ${
              importMode === 'zhengfang_online'
                ? 'text-white shadow-xs'
                : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
            style={
              importMode === 'zhengfang_online'
                ? { backgroundColor: 'var(--brand-primary)' }
                : undefined
            }
          >
            <DownloadCloud className="h-4 w-4" />
            {supportsZhengfangWindow ? '正方教务在线登录导入' : '正方课表 JSON 导入'}
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">写入目标学期：</span>
          <select
            value={effectiveSemesterId}
            onChange={(e) => setTargetSemesterId(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
          >
            {semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 桌面端专属：课表分享码快速导入（仅 Electron 且 preload 已暴露分享码兑换能力） */}
      {supportsShareImport && <ShareCodeImportCard onViewSchedule={() => setActiveTab('schedule')} />}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {receipt && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              导入成功！已写入 {receipt.savedCount} 条课程（替换同源旧课 {receipt.removedCount} 条，手动课程完整保留）。
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className="rounded-lg bg-emerald-600 px-3 py-1 font-medium text-white"
          >
            前往查看课表
          </button>
        </div>
      )}

      {/* 模式 A：全校班级课表 JSONL 搜索与导入 */}
      {importMode === 'class_jsonl' && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">1. 选择全校班级课表（timetables-*.jsonl）</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {archiveInfo
                  ? `已加载 ${archiveInfo.totalClasses} 个班级（其中 ${archiveInfo.classesWithCourses} 个班级有排课）· ${archiveInfo.sourceName ?? archiveInfo.filePath}`
                  : allowLocalCampusImport
                    ? '选择 zfn_api 生成的 timetables-2026-1.jsonl 后即可按学院/专业/班级搜索并一键导入'
                    : '全校班级课表由管理员在管理端统一维护，当前暂未发布，请使用「正方课表 JSON 导入」导入个人课表'}
              </p>
            </div>
            {allowLocalCampusImport && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePickClassJsonl()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium text-white"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                {archiveInfo ? '更换 JSONL 文件' : '选择 timetables-*.jsonl'}
              </button>
            )}
          </div>

          {/* Web 端只读提示：发布状态由管理端决定，此处不提供任何上传/替换按钮 */}
          {isWebRuntime && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                archiveInfo
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200'
              }`}
            >
              {archiveInfo
                ? '全校班级课表由管理员在管理端统一发布，本页仅提供只读检索与预览导入到个人学期。'
                : '全校班级课表由管理员在管理端统一发布，当前暂未发布，请使用正方课表 JSON 导入个人课表。'}
            </div>
          )}

          {archiveInfo && (
            <>
              <div className="grid gap-3 md:grid-cols-3">
                <select
                  value={selectedCollege}
                  onChange={(e) => setSelectedCollege(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="ALL">全部学院（{archiveInfo.colleges.length}）</option>
                  {archiveInfo.colleges.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <div className="relative md:col-span-2">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={classKeyword}
                    onChange={(e) => setClassKeyword(e.target.value)}
                    placeholder="搜索班级、专业、年级（如：2023 软件工程 / 人工智能）"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                {classResults.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">未匹配到有排课的班级</div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {classResults.map((cls) => (
                      <div
                        key={cls.key}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{cls.className}</div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">
                            {cls.collegeName}
                            {cls.majorName ? ` · ${cls.majorName}` : ''}
                            {cls.campus ? ` · ${cls.campus}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handlePreviewClass(cls.key)}
                          className="shrink-0 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                        >
                          预览导入 ({cls.courseCount} 门)
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {classResultsTruncated && (
                <div className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
                  结果较多，仅显示前 {CLASS_SEARCH_LIMIT} 个班级，请输入更精确的关键字或选择学院缩小范围。
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* 模式 B：正方教务隔离窗口在线导入 */}
      {importMode === 'zhengfang_online' && (
        <>
          <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
            <div>
              <div className="font-semibold">
                {supportsZhengfangWindow
                  ? '安全隔离会话 · 绝不接触或保存学号密码'
                  : '隐私优先 · 网页端绝不收集或中转你的教务学号密码'}
              </div>
              <p className="mt-0.5 leading-relaxed opacity-90">
                {supportsZhengfangWindow
                  ? '登录窗口使用独立内存分区并强制 HTTPS 校验证书，仅在你本人完成正方教务登录后读取选定学期的课表 JSON；导入完成或关闭窗口即刻销毁全部 Cookie 与会话缓存。'
                  : archiveInfo
                    ? '受浏览器同源安全策略保护，网页版不会代登教务系统。你可以切换至「全校班级课表」只读检索并预览导入，或在浏览器登录正方教务后复制课表接口 xskbcx_cxXsKb.html 返回的 JSON 粘贴到下方解析。'
                    : '受浏览器同源安全策略保护，网页版不会代登教务系统。请在浏览器登录正方教务后复制课表接口 xskbcx_cxXsKb.html 返回的 JSON，粘贴到下方解析生成个人课表。'}
              </p>
            </div>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-3 text-sm font-semibold">1. 选择福建师大学年学期并登录正方教务</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  学年起始年份（如 2026 表示 2026-2027）
                </label>
                <input
                  type="number"
                  min={2015}
                  max={2040}
                  value={yearStart}
                  onChange={(e) => setYearStart(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">学期</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTerm(1)}
                    className={`rounded-lg py-2 text-xs font-medium ${
                      term === 1
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    第 1 学期
                  </button>
                  <button
                    type="button"
                    onClick={() => setTerm(2)}
                    className={`rounded-lg py-2 text-xs font-medium ${
                      term === 2
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    第 2 学期
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {supportsZhengfangWindow && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleOpenWindow()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {windowOpened ? '聚焦正方登录窗口' : '打开正方教务登录窗口'}
                  </button>

                  <button
                    type="button"
                    disabled={busy || !windowOpened}
                    onClick={() => void handleReadFromWindow()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white shadow-xs disabled:opacity-45"
                    style={{ backgroundColor: 'var(--brand-primary)' }}
                  >
                    <DownloadCloud className="h-3.5 w-3.5" />
                    {busy ? '正在读取课表...' : '已完成登录，读取该学期课表'}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowOfflinePaste((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <FileJson className="h-3.5 w-3.5" />
                {supportsZhengfangWindow ? '离线粘贴正方 kbList JSON' : '粘贴或上传正方 kbList JSON'}
              </button>
            </div>

            {showOfflinePaste && (
              <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                <textarea
                  rows={5}
                  value={rawJsonInput}
                  onChange={(e) => setRawJsonInput(e.target.value)}
                  placeholder='粘贴正方接口 xskbcx_cxXsKb.html 返回的 JSON（含 "kbList": [...]）'
                  className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={busy || !rawJsonInput.trim()}
                  onClick={() => void handleParseOfflineJson()}
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-45 dark:bg-slate-100 dark:text-slate-900"
                >
                  解析并生成差异预览
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {/* 公共差异预览面板 */}
      {preview && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">2. 课表解析预览与差异确认</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                来源：{preview.sourceTermLabel} · 识别 {preview.candidateCount}/{preview.reportedRowCount}{' '}
                门课 · 将替换同源旧课 {preview.previousImportedCount} 门 · 保留手动课程{' '}
                {preview.preservedManualCount} 门
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleDiscard()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                <XCircle className="h-3.5 w-3.5" />
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommit()}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {busy ? '写入中...' : '确认导入到课表'}
              </button>
            </div>
          </div>

          {preview.diagnostics.length > 0 && (
            <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="font-semibold">解析提示（{preview.diagnostics.length} 条已跳过）：</div>
              <ul className="mt-1 list-disc pl-4">
                {preview.diagnostics.map((d, idx) => (
                  <li key={idx}>{d.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2">课程名称</th>
                  <th className="px-3 py-2">时间</th>
                  <th className="px-3 py-2">周次</th>
                  <th className="px-3 py-2">地点</th>
                  <th className="px-3 py-2">教师</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {preview.candidates.map((item) => (
                  <tr key={`${item.rowIndex}-${item.draft.name}`}>
                    <td className="px-3 py-2 font-medium">{item.draft.name}</td>
                    <td className="px-3 py-2">
                      {WEEKDAYS[item.draft.dayOfWeek]} 第{item.draft.startSection}-{item.draft.endSection}节
                    </td>
                    <td className="px-3 py-2">{formatWeekInterval(item.draft.weeks)}</td>
                    <td className="px-3 py-2">{item.draft.location || '-'}</td>
                    <td className="px-3 py-2">{item.draft.teacher || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
