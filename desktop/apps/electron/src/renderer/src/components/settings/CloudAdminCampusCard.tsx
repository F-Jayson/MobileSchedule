import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdminCampusStatus, CampusAuditLogEntry, ClassArchiveTermSummary } from '@fjnu-schedule/core'
import {
  AlertCircle,
  CheckCircle2,
  FileJson,
  Layers,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react'
import { describeCloudError, getCloudApi } from './CloudAccountCard'

function formatDateTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function shortDigest(digest: string | null | undefined): string {
  if (!digest) return '—'
  return digest.length > 12 ? `${digest.slice(0, 12)}…` : digest
}

const DATASET_LABELS: Record<string, string> = {
  class_archive: '全校课表档案',
  campus_snapshot: '空教室快照',
  forecast_reference: '前瞻参考档案',
}

/**
 * 桌面端管理员校园数据卡片（仅桌面端且 authStatus.user.role === 'admin' 时展示）。
 *
 * 精简封装管理端能力：空教室快照上传、多学期全校课表 JSONL 上传/切换/删除与审计日志查看。
 */
export function CloudAdminCampusCard() {
  const [status, setStatus] = useState<AdminCampusStatus | null>(null)
  const [logs, setLogs] = useState<CampusAuditLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 多学期上传表单
  const [manualMode, setManualMode] = useState(false)
  const [manualYearStart, setManualYearStart] = useState('')
  const [manualTerm, setManualTerm] = useState<1 | 2>(1)
  const [setAsActive, setSetAsActive] = useState(true)

  const snapshotInputRef = useRef<HTMLInputElement | null>(null)
  const termInputRef = useRef<HTMLInputElement | null>(null)

  const refresh = useCallback(async () => {
    const api = getCloudApi()
    if (!api?.getCloudAdminCampusStatus) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const next = await api.getCloudAdminCampusStatus()
      setStatus(next)
      setLogs(next.auditLogs ?? [])
      const remoteLogs = api.listCloudAdminAuditLogs
        ? await api.listCloudAdminAuditLogs(50).catch(() => null)
        : null
      if (remoteLogs) setLogs(remoteLogs)
      setError(null)
    } catch (err) {
      setError(describeCloudError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    setMessage(null)
    try {
      await fn()
    } catch (err) {
      setError(describeCloudError(err))
    } finally {
      setBusy(null)
    }
  }

  const applyStatus = (next: AdminCampusStatus, notice: string) => {
    setStatus(next)
    if (next.auditLogs?.length) setLogs(next.auditLogs)
    setMessage(notice)
    void refresh()
  }

  const handleUploadSnapshot = (file: File) =>
    runAction('snapshot', async () => {
      const api = getCloudApi()
      if (!api?.uploadCloudAdminCampusSnapshot) throw new Error('当前环境不支持上传空教室快照')
      const text = await file.text()
      if (!text.trim()) throw new Error('文件内容为空，请检查后重新选择')
      const next = await api.uploadCloudAdminCampusSnapshot(text, file.name)
      applyStatus(next, `空教室快照上传成功（来源：${file.name}），用户端已同步生效`)
    })

  const handleUploadTerm = (file: File) =>
    runAction('term', async () => {
      const api = getCloudApi()
      if (!api?.upsertCloudAdminCampusTerm) throw new Error('当前环境不支持上传全校课表档案')
      const text = await file.text()
      if (!text.trim()) throw new Error('文件内容为空，请检查后重新选择')
      let yearStart: number | undefined
      if (manualMode) {
        yearStart = Number(manualYearStart)
        if (!Number.isInteger(yearStart) || yearStart < 1900 || yearStart > 2098) {
          throw new Error('请填写有效的学年起始年（如 2025 / 2026）')
        }
      }
      const next = await api.upsertCloudAdminCampusTerm({
        rawText: text,
        sourceName: file.name,
        ...(manualMode ? { yearStart, term: manualTerm } : {}),
        setAsActive,
      })
      const terms = next.termsOverview?.terms ?? []
      const uploaded =
        terms.find((item) => item.sourceName === file.name) ??
        [...terms].sort((a, b) => b.savedAt - a.savedAt)[0] ??
        null
      applyStatus(
        next,
        uploaded
          ? `已上传「${uploaded.termLabel}」（${uploaded.termKey}）：${uploaded.totalClasses} 个班级（${uploaded.classesWithCourses} 个有课），反建教室 ${uploaded.totalRooms} 间；当前共 ${terms.length} 个学期`
          : `全校课表档案上传成功（来源：${file.name}），用户端已同步生效`,
      )
    })

  const handleActivateTerm = (term: ClassArchiveTermSummary) =>
    runAction(`activate-${term.termKey}`, async () => {
      const api = getCloudApi()
      if (!api?.activateCloudAdminCampusTerm) throw new Error('当前环境不支持切换活跃学期')
      const next = await api.activateCloudAdminCampusTerm(term.termKey)
      applyStatus(
        next,
        `已将「${term.termLabel}」（${term.termKey}）设为当前活跃学期，全校课表、教室课表与前瞻推算已同步切换`,
      )
    })

  const handleDeleteTerm = (term: ClassArchiveTermSummary) =>
    runAction(`delete-${term.termKey}`, async () => {
      const api = getCloudApi()
      if (!api?.deleteCloudAdminCampusTerm) throw new Error('当前环境不支持删除学期档案')
      const next = await api.deleteCloudAdminCampusTerm(term.termKey)
      const remain = next.termsOverview?.terms.length ?? 0
      const active = next.termsOverview?.terms.find((item) => item.isActive)
      applyStatus(
        next,
        `已删除「${term.termLabel}」（${term.termKey}）全校课表档案，剩余 ${remain} 个学期${
          active ? `，当前活跃学期为「${active.termLabel}」` : '，当前已无任何学期档案'
        }`,
      )
    })

  const terms = useMemo(() => status?.termsOverview?.terms ?? [], [status])
  const snapshot = status?.snapshot ?? null
  const roomIndex = status?.roomIndex ?? null
  const classArchive = status?.classArchive ?? null
  const forecastReference = status?.forecastReference ?? null
  const busyAny = busy !== null

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          <div>
            <h2 className="text-base font-semibold">管理员 · 校园共享数据集</h2>
            <p className="text-xs text-slate-500">
              统一维护空教室快照与多学期全校课表库，用户端（桌面 / 网页 / 手机）即时生效
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busyAny || loading}
          onClick={() => void refresh()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新状态
        </button>
      </div>

      {message && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 状态概览 */}
      <div className="grid gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
          <div className="text-slate-500">空教室快照</div>
          <div className="mt-1 text-xs font-semibold">
            {snapshot?.loaded ? '已发布' : '未发布'}
          </div>
          <div className="mt-0.5 text-slate-500">
            {snapshot?.loaded
              ? `${snapshot.academicYear || '未知学年'} 第 ${snapshot.term ?? 1} 学期 · ${snapshot.roomCount} 间教室`
              : '尚未上传 campus-snapshot-*.json'}
          </div>
          <div className="text-slate-500">
            摘要：{shortDigest(snapshot?.digest)} · 来源 {snapshot?.sourceName ?? '未记录'}
          </div>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
          <div className="text-slate-500">全校课表档案</div>
          <div className="mt-1 text-xs font-semibold">
            {classArchive ? '已发布' : '未发布'}
          </div>
          <div className="mt-0.5 text-slate-500">
            {classArchive
              ? `${classArchive.classesWithCourses}/${classArchive.totalClasses} 个班级有课 · ${classArchive.colleges.length} 个学院`
              : '尚未上传 timetables-*.jsonl'}
          </div>
          <div className="text-slate-500">
            来源：{classArchive?.sourceName ?? classArchive?.filePath ?? '未记录'}
          </div>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
          <div className="text-slate-500">教室课表反建索引</div>
          <div className="mt-1 text-xs font-semibold">{roomIndex?.loaded ? '已建立' : '未建立'}</div>
          <div className="mt-0.5 text-slate-500">
            {roomIndex?.loaded
              ? `${roomIndex.totalRooms} 间教室 · ${roomIndex.buildings.length} 栋楼 · ${roomIndex.campuses.length} 个校区`
              : '随活跃学期全校课表自动反建'}
          </div>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
          <div className="text-slate-500">多学期课表库</div>
          <div className="mt-1 text-xs font-semibold">
            {terms.length > 0 ? `${terms.length} 个学期` : '未上传'}
          </div>
          <div className="mt-0.5 text-slate-500">
            前瞻参考：{forecastReference?.loaded ? '已就绪' : '未就绪'}
          </div>
          <div className="text-slate-500">
            可推算目标学期：{status?.forecastTargets?.length ?? 0} 个
          </div>
        </div>
      </div>

      {/* 空教室快照上传 */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileJson className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold">上传空教室快照</h3>
              <p className="text-[11px] text-slate-500">
                选择 zfn_api 生成的 <code className="font-mono">campus-snapshot-*.json</code>
                ，用户端「空教室查询」将使用该快照
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={snapshotInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleUploadSnapshot(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              disabled={busyAny}
              onClick={() => snapshotInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Upload className="h-3.5 w-3.5" />
              {busy === 'snapshot' ? '上传中…' : '选择 JSON 文件并上传'}
            </button>
          </div>
        </div>
      </div>

      {/* 全校课表 JSONL 上传 */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold">上传 / 覆盖指定学年学期全校课表</h3>
              <p className="text-[11px] text-slate-500">
                选择 <code className="font-mono">timetables-*.jsonl</code>
                ，同名学期将被整体覆盖替换
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={termInputRef}
              type="file"
              accept=".jsonl,.txt,.ndjson,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleUploadTerm(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              disabled={busyAny}
              onClick={() => termInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
            >
              <Upload className="h-3.5 w-3.5" />
              {busy === 'term' ? '上传中…' : '选择 JSONL 文件并上传'}
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="mb-1 block text-[11px] text-slate-500">学年学期识别方式</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setManualMode(false)}
                className={`rounded-lg border px-2 py-1.5 text-[11px] transition ${
                  !manualMode
                    ? 'border-blue-500 bg-blue-50/80 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                自动识别
              </button>
              <button
                type="button"
                onClick={() => setManualMode(true)}
                className={`rounded-lg border px-2 py-1.5 text-[11px] transition ${
                  manualMode
                    ? 'border-blue-500 bg-blue-50/80 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                手动指定
              </button>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-500" htmlFor="admin-year-start">
              学年起始年（如 2025 / 2026）
            </label>
            <input
              id="admin-year-start"
              type="number"
              min={1900}
              max={2098}
              value={manualYearStart}
              disabled={!manualMode}
              onChange={(e) => setManualYearStart(e.target.value)}
              placeholder="2026"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-slate-500">学期序号</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!manualMode}
                onClick={() => setManualTerm(1)}
                className={`rounded-lg px-2 py-1.5 text-[11px] font-medium disabled:opacity-50 ${
                  manualTerm === 1
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                第 1 学期
              </button>
              <button
                type="button"
                disabled={!manualMode}
                onClick={() => setManualTerm(2)}
                className={`rounded-lg px-2 py-1.5 text-[11px] font-medium disabled:opacity-50 ${
                  manualTerm === 2
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                第 2 学期
              </button>
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-slate-500">上传后处理</span>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] dark:border-slate-700">
              <input
                type="checkbox"
                checked={setAsActive}
                onChange={(e) => setSetAsActive(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600"
              />
              上传后设为活跃学期
            </label>
          </div>
        </div>
      </div>

      {/* 学期列表 */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <h3 className="mb-2 text-sm font-semibold">已上传的全校课表学期</h3>
        {terms.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-[11px] text-slate-400 dark:border-slate-800">
            尚未上传任何学期的全校课表档案
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
            {terms.map((term) => (
              <div key={term.termKey} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{term.termLabel}</span>
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
                      {term.termKey}
                    </code>
                    {term.isActive && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                        当前活跃
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {term.totalClasses} 个班级（{term.classesWithCourses} 个有课）· 反建教室{' '}
                    {term.totalRooms} 间 · {term.totalBuildings} 栋楼 · 上传于{' '}
                    {formatDateTime(term.savedAt)}
                    {term.sourceName ? ` · 来源 ${term.sourceName}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!term.isActive && (
                    <button
                      type="button"
                      disabled={busyAny}
                      onClick={() => void handleActivateTerm(term)}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                    >
                      设为活跃
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAny}
                    onClick={() => void handleDeleteTerm(term)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3 w-3" />
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 审计日志 */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <h3 className="mb-2 text-sm font-semibold">最近审计日志</h3>
        {logs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-[11px] text-slate-400 dark:border-slate-800">
            暂无管理操作记录
          </div>
        ) : (
          <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
            {logs.slice(0, 20).map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[11px]">
                <div className="min-w-0">
                  <span
                    className={`mr-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                      log.action === 'upload'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                    }`}
                  >
                    {log.action === 'upload' ? '上传' : '清除'}
                  </span>
                  <span className="font-medium">{DATASET_LABELS[log.datasetType] ?? log.datasetType}</span>
                  <span className="ml-1.5 text-slate-500">{log.summary}</span>
                </div>
                <div className="shrink-0 text-slate-400">
                  {log.operatorNickname} · {formatDateTime(log.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
