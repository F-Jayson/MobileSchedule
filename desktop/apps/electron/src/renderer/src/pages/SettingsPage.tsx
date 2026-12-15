import { useRef, useState } from 'react'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  FJNU_DEFAULT_TOTAL_SECTIONS,
  FJNU_DEFAULT_TOTAL_WEEKS,
  type DesktopCloudStatus,
  type SectionTime,
  type Semester,
} from '@fjnu-schedule/core'
import {
  Activity,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import { useAppStore } from '../stores/appStore'
import { useScheduleStore } from '../stores/scheduleStore'
import { DesktopFeaturesCard } from '../components/settings/DesktopFeaturesCard'
import { DesktopUpdateCard } from '../components/settings/DesktopUpdateCard'
import { WebDavSyncCard } from '../components/settings/WebDavSyncCard'
import { CloudAccountCard, getCloudApi } from '../components/settings/CloudAccountCard'
import { CloudAccountHubCard } from '../components/settings/CloudAccountHubCard'
import { CloudAdminCampusCard } from '../components/settings/CloudAdminCampusCard'

export function SettingsPage() {
  const { bootstrap, dbHealth, setDbHealth } = useAppStore()
  const { semesters, activeWeek, refreshAll } = useScheduleStore()

  const supportsDesktopWidget =
    window.scheduleApi?.capabilities?.supportsDesktopWidget ?? true
  const isWebRuntime = window.scheduleApi?.capabilities?.runtime === 'web'
  const activeSemesterId = activeWeek?.semester.id ?? null
  const [editingSemester, setEditingSemester] = useState<Semester | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [cloudStatus, setCloudStatus] = useState<DesktopCloudStatus | null>(null)

  // 桌面端云账号中心：仅在 Electron 渲染层且 preload 已暴露云能力时展示
  const supportsCloudAccount =
    !isWebRuntime && typeof getCloudApi()?.getCloudStatus === 'function'

  const [displayName, setDisplayName] = useState('2026-2027 学年第 1 学期')
  const [firstWeekMonday, setFirstWeekMonday] = useState('2026-09-07')
  const [totalWeeks, setTotalWeeks] = useState(FJNU_DEFAULT_TOTAL_WEEKS)
  const [sectionTimes, setSectionTimes] = useState<SectionTime[]>([...FJNU_DEFAULT_SECTION_TIMES])
  const [feedback, setFeedback] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const openCreate = () => {
    setEditingSemester(null)
    setDisplayName('2026-2027 学年第 2 学期')
    setFirstWeekMonday('2027-02-22')
    setTotalWeeks(FJNU_DEFAULT_TOTAL_WEEKS)
    setSectionTimes([...FJNU_DEFAULT_SECTION_TIMES])
    setShowCreateForm(true)
    setError(null)
  }

  const openEdit = (sem: Semester) => {
    setEditingSemester(sem)
    setDisplayName(sem.displayName)
    setFirstWeekMonday(sem.config?.firstWeekMonday ?? '2026-09-07')
    setTotalWeeks(sem.config?.totalWeeks ?? FJNU_DEFAULT_TOTAL_WEEKS)
    setSectionTimes(
      sem.config && sem.config.sectionTimes.length > 0
        ? sem.config.sectionTimes.map((t) => ({ ...t }))
        : [...FJNU_DEFAULT_SECTION_TIMES],
    )
    setShowCreateForm(true)
    setError(null)
  }

  const handleSaveSemester = async (event: React.FormEvent) => {
    event.preventDefault()
    const api = window.scheduleApi
    if (!api) return
    setError(null)
    try {
      const draft = {
        displayName: displayName.trim(),
        firstWeekMonday,
        totalWeeks,
        totalSections: sectionTimes.length || FJNU_DEFAULT_TOTAL_SECTIONS,
        sectionTimes,
      }
      if (editingSemester) {
        await api.saveSemesterConfig(
          editingSemester.id,
          editingSemester.config?.revision ?? 0,
          draft,
        )
        setFeedback(`已更新学期「${draft.displayName}」配置`)
      } else {
        await api.createSemester(draft, true)
        setFeedback(`已创建并激活学期「${draft.displayName}」`)
      }
      setShowCreateForm(false)
      setEditingSemester(null)
      await refreshAll(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleExportBackup = async (sem: Semester) => {
    const api = window.scheduleApi
    if (!api) return
    const json = await api.exportSemesterBackupJson(sem.id)
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `fjnu-schedule-${sem.displayName.replace(/[\\/:*?"<>|\s]/g, '_')}.json`
    link.click()
    URL.revokeObjectURL(url)
    setFeedback(`已导出「${sem.displayName}」JSON 备份文件（兼容移动端 formatVersion=1）`)
  }

  const handleImportBackupFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    const api = window.scheduleApi
    if (!file || !api) return
    setError(null)
    try {
      const text = await file.text()
      const res = await api.importSemesterBackupJson(text, true)
      await refreshAll(null)
      setFeedback(`已成功导入「${res.semester.displayName}」，共 ${res.importedCount} 条课程安排`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      event.target.value = ''
    }
  }

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-5 overflow-y-auto p-6">
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* 云账号与三端同步（仅 Electron 桌面端且 preload 已暴露云能力时展示） */}
      {supportsCloudAccount && <CloudAccountCard onStatusChange={setCloudStatus} />}

      {/* 云账号中心：分享码 / 隐私密钥 / 时机器 / 日历订阅 / 设备会话（已登录时展示） */}
      {supportsCloudAccount && cloudStatus?.authenticated && <CloudAccountHubCard />}

      {/* 管理员校园共享数据集（仅 admin 角色可见） */}
      {supportsCloudAccount && cloudStatus?.authStatus?.user?.role === 'admin' && (
        <CloudAdminCampusCard />
      )}

      {/* 多学期管理与 JSON 备份 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">多学期管理与备份</h2>
            <p className="text-xs text-slate-500">管理学期日历、福师大作息时间表以及 JSON 备份导入导出</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportBackupFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" />
              导入 JSON 备份
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建学期
            </button>
          </div>
        </div>

        {semesters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400 dark:border-slate-800">
            暂无学期，请点击右上角「新建学期」或导入已有 JSON 备份
          </div>
        ) : (
          <div className="space-y-2.5">
            {semesters.map((sem) => {
              const isActive = sem.id === activeSemesterId
              return (
                <div
                  key={sem.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                    isActive
                      ? 'border-blue-300 bg-blue-50/50 dark:border-blue-800 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{sem.displayName}</span>
                      {isActive && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-medium text-white">
                          <CheckCircle2 className="h-3 w-3" />
                          当前激活
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {sem.config
                        ? `首周周一 ${sem.config.firstWeekMonday} · 共 ${sem.config.totalWeeks} 周 · 每日 ${sem.config.totalSections} 节`
                        : '待配置学期参数'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isActive && (
                      <button
                        type="button"
                        onClick={async () => {
                          await window.scheduleApi?.setActiveSemester(sem.id)
                          await refreshAll(null)
                          setFeedback(`已切换激活学期为「${sem.displayName}」`)
                        }}
                        className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-slate-800 dark:text-blue-300"
                      >
                        设为当前
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(sem)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="h-3 w-3" />
                      配置
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportBackup(sem)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3 w-3" />
                      导出
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await window.scheduleApi?.deleteSemester(sem.id)
                        await refreshAll(null)
                        setFeedback(`已删除学期「${sem.displayName}」`)
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3 w-3" />
                      删除
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {showCreateForm && (
          <form
            onSubmit={(e) => void handleSaveSemester(e)}
            className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/40"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {editingSemester ? `编辑学期：${editingSemester.displayName}` : '新建学期（默认福建师大作息）'}
              </h3>
              <button
                type="button"
                onClick={() => setSectionTimes([...FJNU_DEFAULT_SECTION_TIMES])}
                className="text-xs text-blue-600 hover:underline dark:text-blue-400"
              >
                一键恢复福师大 12 节作息
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-500">学期名称</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">第 1 周周一日期</label>
                <input
                  type="date"
                  value={firstWeekMonday}
                  onChange={(e) => setFirstWeekMonday(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">总周数 (1-60)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={totalWeeks}
                  onChange={(e) => setTotalWeeks(Number(e.target.value))}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sectionTimes.map((slot, idx) => (
                <div
                  key={slot.section}
                  className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <span className="w-10 shrink-0 font-medium text-slate-500">第{slot.section}节</span>
                  <input
                    type="time"
                    value={slot.start}
                    onChange={(e) => {
                      const next = [...sectionTimes]
                      next[idx] = { ...slot, start: e.target.value }
                      setSectionTimes(next)
                    }}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
                  />
                  <span className="shrink-0 text-slate-400">-</span>
                  <input
                    type="time"
                    value={slot.end}
                    onChange={(e) => {
                      const next = [...sectionTimes]
                      next[idx] = { ...slot, end: e.target.value }
                      setSectionTimes(next)
                    }}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg px-4 py-1.5 text-xs font-medium text-white"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                保存学期配置
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 桌面挂件、托盘与课前提醒（仅 Electron 桌面端展示） */}
      {supportsDesktopWidget && <DesktopFeaturesCard />}

      {/* 桌面端版本检查与更新（仅 Electron 桌面端展示） */}
      {!isWebRuntime && typeof window.scheduleApi?.checkDesktopUpdate === 'function' && (
        <DesktopUpdateCard currentVersion={bootstrap?.appVersion} />
      )}

      {/* WebDAV 云备份同步 */}
      <WebDavSyncCard />

      {/* 运行环境与存储引擎诊断 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            {isWebRuntime ? '云端服务与存储状态' : '桌面引擎与存储状态'}
          </h2>
          <button
            type="button"
            onClick={async () => {
              const report = await window.scheduleApi?.checkDatabaseHealth()
              if (report) setDbHealth(report)
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <Activity className="h-3.5 w-3.5" />
            重新检测
          </button>
        </div>
        <div className="grid gap-3 text-xs md:grid-cols-2">
          <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
            <Database className="h-4 w-4 text-blue-600" />
            <div className="min-w-0">
              <div className="font-medium">
                引擎：{dbHealth?.engine ?? '-'} · Schema v{dbHealth?.schemaVersion ?? '-'}（
                {dbHealth?.ok ? '正常' : '异常'}，{dbHealth?.latencyMs ?? '-'} ms）
              </div>
              <div className="truncate text-slate-500">{bootstrap?.databasePath ?? '-'}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
            <Activity className="h-4 w-4 text-emerald-600" />
            <div>
              <div className="font-medium">
                {isWebRuntime
                  ? `Web 全栈服务 · Node ${bootstrap?.nodeVersion ?? '-'}`
                  : `Electron ${bootstrap?.electronVersion ?? '-'} · Node ${bootstrap?.nodeVersion ?? '-'}`}
              </div>
              <div className="text-slate-500">
                {isWebRuntime ? '数据按统一账号独立持久化' : `Chromium ${bootstrap?.chromeVersion ?? '-'}`}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
