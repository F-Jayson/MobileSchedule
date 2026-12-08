import { useCallback, useEffect, useState } from 'react'
import type {
  CalendarSubscriptionStatus,
  CloudHistorySnapshotItem,
  CloudSyncMode,
  UserSessionSummary,
} from '@fjnu-schedule/core'
import {
  ArrowLeftRight,
  CalendarPlus,
  Check,
  Copy,
  History,
  Laptop,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Smartphone,
  Trash2,
} from 'lucide-react'
import { useScheduleStore } from '@renderer/stores/scheduleStore'
import { webAccountApi, webSyncApi } from '../api/webScheduleApi'
import { WebScheduleShareManagerCard } from './WebScheduleShareSection'

interface SyncModeOption {
  value: CloudSyncMode
  title: string
  description: string
  badge?: string
}

const SYNC_MODE_OPTIONS: SyncModeOption[] = [
  {
    value: 'MOBILE_TO_WEB',
    title: '仅手机 → 网页',
    badge: '默认 · 推荐',
    description: '手机教务导入和本地修改自动同步到网页展示；网页端改动不会覆盖手机课表',
  },
  {
    value: 'WEB_TO_MOBILE',
    title: '仅网页 → 手机',
    description: '以网页端课表为准单向同步到手机；手机本地修改不会覆盖网页',
  },
  {
    value: 'BIDIRECTIONAL',
    title: '手机 ⇄ 网页双向同步',
    description: '两端改动按最新版本自动互相覆盖同步',
  },
]

function syncModeLabel(mode: CloudSyncMode | null | undefined): string {
  switch (mode) {
    case 'WEB_TO_MOBILE':
      return '仅网页 → 手机'
    case 'BIDIRECTIONAL':
      return '手机 ⇄ 网页双向同步'
    case 'MOBILE_TO_WEB':
    default:
      return '仅手机 → 网页'
  }
}

function formatTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function summarizeDevice(ua: string | null): { label: string; isMobile: boolean } {
  if (!ua) return { label: '未知客户端', isMobile: false }
  const lower = ua.toLowerCase()
  if (lower.includes('okhttp') || lower.includes('android')) {
    return { label: 'Android 手机客户端 / 浏览器', isMobile: true }
  }
  if (lower.includes('iphone') || lower.includes('ipad')) {
    return { label: 'iOS / iPadOS 设备', isMobile: true }
  }
  if (lower.includes('windows')) return { label: 'Windows 浏览器', isMobile: false }
  if (lower.includes('mac os')) return { label: 'macOS 浏览器', isMobile: false }
  if (lower.includes('linux')) return { label: 'Linux 浏览器', isMobile: false }
  return { label: ua.slice(0, 42), isMobile: false }
}

export function WebAccountHubSection() {
  const { refreshAll } = useScheduleStore()
  const [calSub, setCalSub] = useState<CalendarSubscriptionStatus | null>(null)
  const [snapshots, setSnapshots] = useState<CloudHistorySnapshotItem[]>([])
  const [sessions, setSessions] = useState<UserSessionSummary[]>([])
  const [snapshotLabel, setSnapshotLabel] = useState('')
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [syncMode, setSyncMode] = useState<CloudSyncMode>('MOBILE_TO_WEB')
  const [syncModeSaving, setSyncModeSaving] = useState<CloudSyncMode | null>(null)

  const loadAll = useCallback(async () => {
    try {
      const [sub, snaps, sess, meta] = await Promise.all([
        webAccountApi.getCalendarSubscription(),
        webAccountApi.listHistorySnapshots(),
        webAccountApi.listSessions(),
        webSyncApi.getMeta(),
      ])
      setCalSub(sub)
      setSnapshots(snaps)
      setSessions(sess)
      setSyncMode(meta.syncMode ?? 'MOBILE_TO_WEB')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // 同步方向也可能被手机端修改：定期刷新 meta 保持一致
  useEffect(() => {
    const timer = window.setInterval(() => {
      void webSyncApi
        .getMeta()
        .then((meta) => setSyncMode(meta.syncMode ?? 'MOBILE_TO_WEB'))
        .catch(() => {
          // 静默忽略偶发网络抖动
        })
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const changeSyncMode = useCallback(
    async (next: CloudSyncMode) => {
      if (busy || syncModeSaving) return
      const previous = syncMode
      if (next === previous) return
      setSyncModeSaving(next)
      setSyncMode(next)
      setMessage(null)
      setError(null)
      try {
        const meta = await webSyncApi.updateSyncMode(next)
        const persisted = meta.syncMode ?? next
        setSyncMode(persisted)
        setMessage(`同步方向已保存为「${syncModeLabel(persisted)}」，手机端下次同步将按该方向执行`)
        // 通知顶栏云同步胶囊即时更新方向短标签
        window.dispatchEvent(
          new CustomEvent('fjnu:sync-mode-updated', { detail: { meta: { ...meta, syncMode: persisted } } }),
        )
      } catch (err) {
        setSyncMode(previous)
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSyncModeSaving(null)
      }
    },
    [busy, syncMode, syncModeSaving],
  )

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-6 pt-6">
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* 1. 云端同步方向设置（默认仅手机 → 网页） */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-base font-semibold">云端同步方向设置</h2>
              <p className="text-xs text-slate-500">
                控制手机课表与网页课表之间的覆盖方向，当前：
                <span className="font-medium text-indigo-600 dark:text-indigo-400">
                  {syncModeLabel(syncMode)}
                </span>
              </p>
            </div>
          </div>
          {syncModeSaving && (
            <span className="text-[11px] text-slate-500">正在保存…</span>
          )}
        </div>

        <div className="grid gap-2 md:grid-cols-3">
          {SYNC_MODE_OPTIONS.map((option) => {
            const active = syncMode === option.value
            return (
              <button
                key={option.value}
                type="button"
                disabled={busy || syncModeSaving !== null}
                onClick={() => void changeSyncMode(option.value)}
                aria-pressed={active}
                className={`flex h-full flex-col gap-1.5 rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-60 ${
                  active
                    ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-400 dark:border-indigo-500 dark:bg-indigo-950/40'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{option.title}</span>
                  {active ? (
                    <Check className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  ) : null}
                </div>
                {option.badge && (
                  <span className="w-fit rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    {option.badge}
                  </span>
                )}
                <span className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {option.description}
                </span>
              </button>
            )
          })}
        </div>

        <p className="mt-3 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          安全提示：非双向模式下不会出现“手机课表被网页覆盖”或“网页课表被手机覆盖”的意外，
          需要跨端覆盖时请先在两端主动切换为「手机 ⇄ 网页双向同步」。
        </p>
      </section>

      {/* 2. 动态个人日历订阅（Webcal ICS） */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarPlus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-semibold">个人动态日历订阅（Webcal .ics）</h2>
              <p className="text-xs text-slate-500">
                一次订阅到 Apple / Google / Outlook / 手机日历，手机或网页改课、加调休后系统日历自动更新
              </p>
            </div>
          </div>
          {!calSub?.enabled ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  const next = await webAccountApi.enableCalendarSubscription()
                  setCalSub(next)
                  setMessage('已开启个人动态日历订阅链接')
                })
              }
              className="rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              开启日历订阅
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    const next = await webAccountApi.rotateCalendarSubscription()
                    setCalSub(next)
                    setMessage('已重置订阅令牌，旧订阅链接即刻失效')
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重置链接
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    const next = await webAccountApi.disableCalendarSubscription()
                    setCalSub(next)
                    setMessage('已关闭并撤销动态日历订阅')
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                关闭
              </button>
            </div>
          )}
        </div>

        {calSub?.enabled && calSub.subscriptionUrl && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-blue-900 dark:text-blue-200">
              {calSub.subscriptionUrl}
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(calSub.subscriptionUrl!)
                  setCopiedUrl(true)
                  window.setTimeout(() => setCopiedUrl(false), 2000)
                } catch {
                  setError('复制失败，请手动选中链接复制')
                }
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedUrl ? '已复制' : '复制订阅地址'}
            </button>
          </div>
        )}
      </section>

      {/* 3. 课表分享码（SC-XXXX-XXXX-XXXX）生成与管理 */}
      <WebScheduleShareManagerCard />

      {/* 4. 云端课表时光机（历史快照 & 一键回滚） */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-semibold">云端课表时光机（历史快照）</h2>
              <p className="text-xs text-slate-500">
                自动留存最近 12 次跨端同步前快照，也可手动保存里程碑版本，误覆盖或误删可一键回滚
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="快照名称（如：选课前备份）"
              maxLength={40}
              className="w-44 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  const created = await webAccountApi.createHistorySnapshot(
                    snapshotLabel.trim() || undefined,
                  )
                  setSnapshotLabel('')
                  setSnapshots((prev) => [created, ...prev].slice(0, 12))
                  setMessage(`已保存云端快照「${created.label}」`)
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Save className="h-3.5 w-3.5" />
              保存当前快照
            </button>
          </div>
        </div>

        {snapshots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
            暂无云端历史快照，点击右上角可手动留存当前课表版本
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium">{snap.label}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {formatTime(snap.createdAt)} · {snap.semesterCount} 个学期 · {snap.totalCourses} 门课 · 来源：{snap.updatedBy}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const meta = await webAccountApi.restoreHistorySnapshot(snap.id)
                      await Promise.all([refreshAll(null), loadAll()])
                      setMessage(
                        `已回滚至「${snap.label}」（云端版本 v${meta.revision}，手机端下次同步将自动更新）`,
                      )
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  恢复此版本
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. 多端登录会话管理 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-base font-semibold">多端登录设备与会话安全</h2>
              <p className="text-xs text-slate-500">
                查看当前统一账号在网页与手机客户端上的活跃会话（共 {sessions.length} 台设备）
              </p>
            </div>
          </div>
          {sessions.length > 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(async () => {
                  const res = await webAccountApi.revokeOtherSessions()
                  await loadAll()
                  setMessage(`已安全下线其他 ${res.revoked} 个设备会话`)
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              下线其他设备
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
          {sessions.map((sess) => {
            const dev = summarizeDevice(sess.userAgent)
            return (
              <div
                key={sess.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  {dev.isMobile ? (
                    <Smartphone className="h-4 w-4 text-blue-600" />
                  ) : (
                    <Laptop className="h-4 w-4 text-slate-500" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 font-medium">
                      <span>{dev.label}</span>
                      {sess.isCurrent && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          当前设备
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      登录于 {formatTime(sess.createdAt)} · IP：{sess.ip || '未知'}
                    </div>
                  </div>
                </div>
                {!sess.isCurrent && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await webAccountApi.revokeSession(sess.id)
                        await loadAll()
                        setMessage('已下线该设备会话')
                      })
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-400"
                  >
                    下线
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
