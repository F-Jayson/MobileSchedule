import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AdminCampusStatus,
  CalendarSubscriptionStatus,
  CampusAuditLogEntry,
  CampusManifest,
  CloudHistorySnapshotItem,
  CloudSyncMeta,
  CloudSyncMode,
  DesktopCampusCloudSyncResult,
  DesktopCloudConfig,
  DesktopCloudStatus,
  DesktopCloudSyncResult,
  RedeemedScheduleShare,
  RedeemedShareSchedule,
  ScheduleShareCreated,
  ScheduleShareSummary,
  Semester,
  ShareKeyCreated,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  UserSessionSummary,
} from '@fjnu-schedule/core'
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  LogIn,
  LogOut,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
} from 'lucide-react'
import { useScheduleStore } from '../../stores/scheduleStore'

/**
 * 桌面端 preload 桥接的「云端方法」扩展类型。
 *
 * `preload/index.ts` 由另一条并行改动接入 IPC，在两边合拢之前 Electron 的
 * `ScheduleDesktopApi` 与 Web 的 `ScheduleWebApi` 都还没有这些成员；渲染层统一通过
 * 这里的交叉类型访问，既能立刻落地界面代码，又不会在 `apps/web` 与渲染层 TSX
 * 两边产生类型冲突（全部方法声明为可选，缺失时按「当前环境不支持」处理）。
 */
type DesktopBridgeBase = NonNullable<Window['scheduleApi']>

export type CloudDesktopBridge = DesktopBridgeBase & {
  getCloudConfig?: () => Promise<DesktopCloudConfig>
  saveCloudConfig?: (patch: Partial<DesktopCloudConfig>) => Promise<DesktopCloudConfig>
  getCloudStatus?: (refreshRemote?: boolean) => Promise<DesktopCloudStatus>
  loginCloudWithOidc?: (authChannel?: 'primary' | 'cdn') => Promise<DesktopCloudStatus>
  loginCloudWithDev?: (input?: {
    subject?: string
    nickname?: string
    email?: string
    role?: 'user' | 'admin'
  }) => Promise<DesktopCloudStatus>
  logoutCloud?: (global?: boolean) => Promise<void>
  getCloudSyncMeta?: () => Promise<CloudSyncMeta>
  updateCloudSyncMode?: (syncMode: CloudSyncMode) => Promise<CloudSyncMeta>
  syncCloudNow?: (strategy?: 'auto' | 'pull' | 'push') => Promise<DesktopCloudSyncResult>
  listCloudShareKeys?: () => Promise<ShareKeySummary[]>
  createCloudShareKey?: (input: {
    label?: string
    privacyMode: ShareKeyPrivacyMode
    ttlMinutes: number
    maxUses?: number | null
  }) => Promise<ShareKeyCreated>
  revokeCloudShareKey?: (shareKeyId: number) => Promise<void>
  redeemCloudShareKey?: (key: string) => Promise<RedeemedShareSchedule>
  listCloudScheduleShares?: () => Promise<ScheduleShareSummary[]>
  createCloudScheduleShare?: (input: {
    semesterId?: number
    label?: string
    ttlMinutes: number
    maxUses?: number | null
  }) => Promise<ScheduleShareCreated>
  revokeCloudScheduleShare?: (shareId: number) => Promise<void>
  redeemCloudScheduleShare?: (code: string) => Promise<RedeemedScheduleShare>
  importRedeemedScheduleShare?: (
    share: RedeemedScheduleShare,
    activate?: boolean,
  ) => Promise<{ semester: Semester; importedCount: number }>
  listCloudHistorySnapshots?: () => Promise<CloudHistorySnapshotItem[]>
  createCloudHistorySnapshot?: (label?: string) => Promise<CloudHistorySnapshotItem>
  restoreCloudHistorySnapshot?: (snapshotId: number) => Promise<CloudSyncMeta>
  getCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  enableCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  rotateCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  disableCloudCalendarSubscription?: () => Promise<CalendarSubscriptionStatus>
  listCloudSessions?: () => Promise<UserSessionSummary[]>
  revokeCloudSession?: (sessionId: string) => Promise<void>
  revokeOtherCloudSessions?: () => Promise<number>
  getCloudCampusManifest?: () => Promise<CampusManifest>
  syncCloudCampusSnapshot?: () => Promise<DesktopCampusCloudSyncResult>
  getCloudAdminCampusStatus?: () => Promise<AdminCampusStatus>
  uploadCloudAdminCampusSnapshot?: (
    rawJson: string,
    sourceName?: string,
  ) => Promise<AdminCampusStatus>
  upsertCloudAdminCampusTerm?: (input: {
    rawText: string
    sourceName?: string
    yearStart?: number
    term?: 1 | 2
    setAsActive?: boolean
  }) => Promise<AdminCampusStatus>
  activateCloudAdminCampusTerm?: (termKey: string) => Promise<AdminCampusStatus>
  deleteCloudAdminCampusTerm?: (termKey: string) => Promise<AdminCampusStatus>
  listCloudAdminAuditLogs?: (limit?: number) => Promise<CampusAuditLogEntry[]>
}

/** 读取 `window.scheduleApi` 并按云端扩展类型暴露（不存在时返回 null）。 */
export function getCloudApi(): CloudDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const api = window.scheduleApi
  if (!api) return null
  return api as CloudDesktopBridge
}

/** 把任意异常收敛为可展示的中文错误文本。 */
export function describeCloudError(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

const DEFAULT_SERVER_ORIGIN = 'https://kb.fjayson.com'
const DEFAULT_FALLBACK_ORIGIN = 'https://cdn-kb.fjayson.com'

interface SyncModeOption {
  value: CloudSyncMode
  title: string
  description: string
  badge?: string
}

const SYNC_MODE_OPTIONS: SyncModeOption[] = [
  {
    value: 'MOBILE_TO_WEB',
    title: '仅手机 → 桌面/网页',
    badge: '默认 · 推荐',
    description: '手机教务导入与本地修改自动同步到云端；桌面端与网页端的改动不会反向覆盖手机课表',
  },
  {
    value: 'WEB_TO_MOBILE',
    title: '仅桌面/网页 → 手机',
    description: '以桌面端与网页端为准单向同步到手机；手机本地修改不会覆盖云端',
  },
  {
    value: 'BIDIRECTIONAL',
    title: '手机 ⇄ 桌面双向同步',
    description: '两端改动按 revision 与内容哈希自动互相覆盖同步',
  },
]

function syncModeLabel(mode: CloudSyncMode | null | undefined): string {
  switch (mode) {
    case 'WEB_TO_MOBILE':
      return '仅桌面/网页 → 手机'
    case 'BIDIRECTIONAL':
      return '手机 ⇄ 桌面双向同步'
    case 'MOBILE_TO_WEB':
    default:
      return '仅手机 → 桌面/网页'
  }
}

function describeSyncAction(result: DesktopCloudSyncResult): string {
  switch (result.action) {
    case 'pull':
      return `已拉取云端课表覆盖本地（v${result.revision} · ${result.totalCourses} 门课）`
    case 'push':
      return `已上传本地课表覆盖云端（v${result.revision} · ${result.totalCourses} 门课）`
    case 'noop':
      return `本地与云端课表已一致（v${result.revision}），无需同步`
    case 'conflict':
    default:
      return result.message || '检测到本地与云端同时存在修改，需要你选择保留哪一份'
  }
}

function formatDateTime(epochMs: number | null | undefined): string {
  if (!epochMs) return '—'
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

interface CloudAccountCardProps {
  /** 登录态变化时回调（供设置页决定是否展示账号中心 / 管理台卡片）。 */
  onStatusChange?: (status: DesktopCloudStatus | null) => void
}

/**
 * 桌面端云账号中心（离线优先，不强制登录）。
 *
 * 覆盖：服务器配置、统一账号登录/登出、三端课表云同步（含冲突确认）与
 * 校园数据云同步（免登录可用）。
 */
export function CloudAccountCard({ onStatusChange }: CloudAccountCardProps) {
  const { refreshAll } = useScheduleStore()

  const [config, setConfig] = useState<DesktopCloudConfig | null>(null)
  const [status, setStatus] = useState<DesktopCloudStatus | null>(null)
  const [meta, setMeta] = useState<CloudSyncMeta | null>(null)
  const [manifest, setManifest] = useState<CampusManifest | null>(null)

  const [serverOrigin, setServerOrigin] = useState(DEFAULT_SERVER_ORIGIN)
  const [fallbackOrigin, setFallbackOrigin] = useState(DEFAULT_FALLBACK_ORIGIN)
  const [autoSyncCampus, setAutoSyncCampus] = useState(true)

  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<DesktopCloudSyncResult | null>(null)
  const [campusResult, setCampusResult] = useState<DesktopCampusCloudSyncResult | null>(null)

  const authenticated = Boolean(status?.authenticated)
  const currentUser = status?.authStatus?.user ?? null
  const devLoginEnabled = Boolean(status?.authStatus?.devLoginEnabled)
  const syncMode = meta?.syncMode ?? 'MOBILE_TO_WEB'

  const applyStatus = useCallback((next: DesktopCloudStatus | null) => {
    setStatus(next)
  }, [])

  useEffect(() => {
    onStatusChange?.(status)
  }, [onStatusChange, status])

  const loadMeta = useCallback(async () => {
    const api = getCloudApi()
    if (!api?.getCloudSyncMeta) return
    try {
      setMeta(await api.getCloudSyncMeta())
    } catch {
      // 云端尚无快照或未登录时静默忽略，不干扰离线使用
    }
  }, [])

  const loadManifest = useCallback(async () => {
    const api = getCloudApi()
    if (!api?.getCloudCampusManifest) return
    try {
      setManifest(await api.getCloudCampusManifest())
    } catch {
      // 云端尚未发布校园共享数据时静默忽略
    }
  }, [])

  // 首次进入：读取本地配置 + 云账号状态（失败不阻塞离线使用）
  useEffect(() => {
    const api = getCloudApi()
    if (!api) {
      setLoading(false)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const [cfg, st] = await Promise.all([
          api.getCloudConfig ? api.getCloudConfig().catch(() => null) : Promise.resolve(null),
          api.getCloudStatus ? api.getCloudStatus(true).catch(() => null) : Promise.resolve(null),
        ])
        if (cancelled) return
        if (cfg) {
          setConfig(cfg)
          setServerOrigin(cfg.serverOrigin || DEFAULT_SERVER_ORIGIN)
          setFallbackOrigin(cfg.fallbackOrigin || DEFAULT_FALLBACK_ORIGIN)
          setAutoSyncCampus(cfg.autoSyncCampus)
        }
        if (st) setStatus(st)
        if (st?.authenticated) await loadMeta()
      } catch (err) {
        if (!cancelled) setError(describeCloudError(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    void loadManifest()
    return () => {
      cancelled = true
    }
  }, [loadManifest, loadMeta])

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key)
    setError(null)
    setMessage(null)
    try {
      await fn()
    } catch (err) {
      setError(describeCloudError(err))
    } finally {
      setBusyAction(null)
    }
  }

  const refreshStatus = useCallback(
    async (refreshRemote = false): Promise<DesktopCloudStatus | null> => {
      const api = getCloudApi()
      if (!api?.getCloudStatus) return null
      try {
        const next = await api.getCloudStatus(refreshRemote)
        applyStatus(next)
        return next
      } catch {
        return null
      }
    },
    [applyStatus],
  )

  const handleSaveConfig = () =>
    runAction('save-config', async () => {
      const api = getCloudApi()
      if (!api?.saveCloudConfig) throw new Error('当前环境不支持保存云账号配置')
      const next = await api.saveCloudConfig({
        serverOrigin: serverOrigin.trim() || DEFAULT_SERVER_ORIGIN,
        fallbackOrigin: fallbackOrigin.trim() || DEFAULT_FALLBACK_ORIGIN,
        autoSyncCampus,
      })
      setConfig(next)
      setServerOrigin(next.serverOrigin)
      setFallbackOrigin(next.fallbackOrigin)
      setAutoSyncCampus(next.autoSyncCampus)
      const st = await refreshStatus(true)
      if (st?.authenticated) await loadMeta()
      setMessage('云服务地址与回退策略已保存')
    })

  const handleLogin = (channel: 'primary' | 'cdn' | 'dev') =>
    runAction(`login-${channel}`, async () => {
      const api = getCloudApi()
      let next: DesktopCloudStatus
      if (channel === 'dev') {
        if (!api?.loginCloudWithDev) throw new Error('当前环境不支持开发测试登录')
        next = await api.loginCloudWithDev({})
      } else {
        if (!api?.loginCloudWithOidc) throw new Error('当前环境不支持统一账号登录')
        next = await api.loginCloudWithOidc(channel)
      }
      applyStatus(next)
      setConflict(null)
      const nickname = next.authStatus?.user?.nickname
      setMessage(nickname ? `已登录统一账号：${nickname}` : '登录成功')
      if (next.authenticated) await loadMeta()
    })

  const handleLogout = (global: boolean) =>
    runAction(global ? 'logout-global' : 'logout', async () => {
      const api = getCloudApi()
      if (!api?.logoutCloud) throw new Error('当前环境不支持退出云账号')
      await api.logoutCloud(global)
      await refreshStatus(true)
      setMeta(null)
      setConflict(null)
      setMessage(global ? '已完成全局登出，其他设备的登录会话全部失效' : '已退出本设备的云账号登录')
    })

  const handleSync = (strategy: 'auto' | 'pull' | 'push') =>
    runAction(`sync-${strategy}`, async () => {
      const api = getCloudApi()
      if (!api?.syncCloudNow) throw new Error('当前环境不支持课表云同步')
      setConflict(null)
      const result = await api.syncCloudNow(strategy)
      if (result.action === 'conflict') {
        // 冲突时绝不擅自覆盖任何一端：把选择权交回用户
        setConflict(result)
        return
      }
      await refreshAll(null)
      const nextMeta = api.getCloudSyncMeta ? await api.getCloudSyncMeta().catch(() => null) : null
      if (nextMeta) setMeta(nextMeta)
      await refreshStatus(false)
      setMessage(describeSyncAction(result))
    })

  const handleChangeSyncMode = (next: CloudSyncMode) =>
    runAction('sync-mode', async () => {
      const api = getCloudApi()
      if (!api?.updateCloudSyncMode) throw new Error('当前环境不支持修改同步方向')
      if (next === syncMode) return
      const updated = await api.updateCloudSyncMode(next)
      setMeta((prev) => ({ ...(prev ?? updated), ...updated }))
      setMessage(`同步方向已保存为「${syncModeLabel(updated.syncMode ?? next)}」`)
    })

  const handleCampusSync = () =>
    runAction('campus-sync', async () => {
      const api = getCloudApi()
      if (!api?.syncCloudCampusSnapshot) throw new Error('当前环境不支持校园数据云同步')
      const result = await api.syncCloudCampusSnapshot()
      setCampusResult(result)
      setMessage(result.message || '已完成云端校园数据同步')
      await loadManifest()
      await refreshAll(null)
    })

  const handleRefreshAll = () =>
    runAction('refresh', async () => {
      const st = await refreshStatus(true)
      if (st?.authenticated) await loadMeta()
      await loadManifest()
      setMessage('已刷新云账号与云端校园数据状态')
    })

  const manifestSummary = useMemo(() => {
    if (!manifest) return null
    const archive = manifest.classArchive
    const snapshot = manifest.snapshot
    const terms = manifest.termsOverview?.terms ?? []
    return {
      updatedAt: manifest.updatedAt,
      archiveLoaded: Boolean(archive?.loaded),
      archiveClasses: archive?.classesWithCourses ?? 0,
      archiveTotalClasses: archive?.totalClasses ?? 0,
      archiveRooms: archive?.totalRooms ?? 0,
      snapshotLoaded: Boolean(snapshot.loaded),
      snapshotAcademicYear: snapshot.academicYear || '未知学年',
      snapshotTerm: snapshot.term ?? 1,
      snapshotRooms: snapshot.roomCount ?? 0,
      snapshotDigest: shortDigest(snapshot.digest),
      termsCount: terms.length,
      activeTerm: terms.find((item) => item.isActive)?.termLabel ?? null,
      forecastTargets: manifest.forecastTargets?.length ?? 0,
    }
  }, [manifest])

  const busy = busyAction !== null

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <div>
            <h2 className="text-base font-semibold">云账号与三端同步</h2>
            <p className="text-xs text-slate-500">
              离线优先：不登录也可以正常使用本地课表；登录后可在手机、网页与桌面端自动同步
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {loading && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <RefreshCw className="h-3 w-3 animate-spin" />
              正在检测云账号…
            </span>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRefreshAll()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
            刷新状态
          </button>
        </div>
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

      {/* 1. 云服务地址配置 */}
      <div className="rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <div className="mb-3 flex items-center gap-2">
          <Server className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-semibold">云服务地址</h3>
          <span className="text-[11px] text-slate-400">
            主线路不可达时可自动切换到备用地址
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] text-slate-500" htmlFor="cloud-server-origin">
              主服务地址
            </label>
            <input
              id="cloud-server-origin"
              type="url"
              value={serverOrigin}
              onChange={(e) => setServerOrigin(e.target.value)}
              placeholder={DEFAULT_SERVER_ORIGIN}
              spellCheck={false}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-500" htmlFor="cloud-fallback-origin">
              备用地址
            </label>
            <input
              id="cloud-fallback-origin"
              type="url"
              value={fallbackOrigin}
              onChange={(e) => setFallbackOrigin(e.target.value)}
              placeholder={DEFAULT_FALLBACK_ORIGIN}
              spellCheck={false}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={autoSyncCampus}
            onChange={(e) => setAutoSyncCampus(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600"
          />
          自动启用云端校园数据回退（全校课表 / 空教室快照缺失时自动从云端补全）
        </label>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveConfig()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {busyAction === 'save-config' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Server className="h-3.5 w-3.5" />
            )}
            保存配置
          </button>
          {config && (
            <span className="text-[11px] text-slate-400">
              当前生效：{config.serverOrigin}（备用 {config.fallbackOrigin}）
            </span>
          )}
        </div>
      </div>

      {/* 2. 登录状态 */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <div className="mb-3 flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-semibold">统一账号登录状态</h3>
        </div>

        {authenticated && currentUser ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-sm font-semibold">{currentUser.nickname}</span>
              {currentUser.role === 'admin' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                  <ShieldCheck className="h-3 w-3" />
                  管理员
                </span>
              )}
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                已登录
              </span>
              <span className="text-slate-500">{currentUser.email || currentUser.subject}</span>
              <span className="text-[11px] text-slate-400">
                服务端：{status?.serverOrigin ?? '—'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogout(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                退出登录
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogout(true)}
                title="同时撤销该账号在手机与网页端的全部登录会话"
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <LogOut className="h-3.5 w-3.5" />
                全局登出
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLogin('primary')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <LogIn className="h-3.5 w-3.5" />
              统一账号登录（主线）
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLogin('cdn')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <LogIn className="h-3.5 w-3.5" />
              备用线路登录
            </button>
            {devLoginEnabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogin('dev')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <LogIn className="h-3.5 w-3.5" />
                开发测试登录
              </button>
            )}
            <span className="text-[11px] text-slate-400">
              登录后可同步课表、开启日历订阅与多端设备管理
            </span>
          </div>
        )}

        {status?.authStatus?.oidcIssuer && !authenticated && (
          <p className="mt-2 text-[11px] text-slate-400">
            统一账号中心：{status.authStatus.oidcIssuer}
            {status.authStatus.oidcConfigured ? '' : '（站点尚未完成 OIDC 配置）'}
          </p>
        )}

        {authenticated && status && !status.persistedTokenSecurely && (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            登录令牌未能写入系统安全存储{status.tokenError ? `（${status.tokenError}）` : ''}，
            重启应用后可能需要重新登录。
          </p>
        )}
      </div>

      {/* 3. 三端云同步（登录后展示） */}
      {authenticated && (
        <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-semibold">三端课表云同步</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span>云端版本 v{meta?.revision ?? '—'}</span>
              <span>· {meta?.semesterCount ?? '—'} 个学期</span>
              <span>· {meta?.totalCourses ?? '—'} 门课</span>
              {status?.lastSyncedAt && <span>· 上次同步 {formatDateTime(status.lastSyncedAt)}</span>}
            </div>
          </div>

          {/* 同步方向 */}
          <div className="grid gap-2 md:grid-cols-3">
            {SYNC_MODE_OPTIONS.map((option) => {
              const active = syncMode === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  onClick={() => void handleChangeSyncMode(option.value)}
                  className={`flex h-full flex-col gap-1.5 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                    active
                      ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-400 dark:border-indigo-500 dark:bg-indigo-950/40'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{option.title}</span>
                    {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />}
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

          {/* 同步动作 */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSync('auto')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'sync-auto' ? 'animate-spin' : ''}`} />
              智能同步
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSync('pull')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              拉取云端覆盖本地
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSync('push')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              上传本地覆盖云端
            </button>
          </div>

          {/* 冲突确认：绝不擅自覆盖任一端 */}
          {conflict && (
            <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">检测到本地与云端课表冲突，请明确选择保留哪一份</div>
                  <p className="mt-1 leading-relaxed">
                    {conflict.message ||
                      '本地存在尚未同步的修改，云端也已被其他设备更新，系统不会自动覆盖任何一端。'}
                    （云端 v{conflict.revision} · {conflict.semesterCount} 个学期 ·{' '}
                    {conflict.totalCourses} 门课 · 当前方向：{syncModeLabel(conflict.syncMode)}）
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSync('pull')}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <CloudDownload className="h-3.5 w-3.5" />
                      拉取云端覆盖本地
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSync('push')}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:bg-slate-900 dark:text-amber-200"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      上传本地覆盖云端
                    </button>
                    <button
                      type="button"
                      onClick={() => setConflict(null)}
                      className="rounded-lg px-2.5 py-1.5 text-[11px] text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
                    >
                      稍后处理
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. 校园数据云同步（免登录可用） */}
      <div className="mt-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CloudDownload className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold">校园数据云同步</h3>
              <p className="text-[11px] text-slate-500">
                空教室快照与全校课表档案由管理员统一发布，无需登录即可下载到本地使用
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCampusSync()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <CloudDownload className={`h-3.5 w-3.5 ${busyAction === 'campus-sync' ? 'animate-pulse' : ''}`} />
            从云端同步空教室快照
          </button>
        </div>

        {campusResult && (
          <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            {campusResult.message || '校园数据同步完成'}（学期档案 {campusResult.termsCount} 个
            {campusResult.activeTermKey ? ` · 当前 ${campusResult.activeTermKey}` : ''}）
          </div>
        )}

        {manifestSummary ? (
          <div className="grid gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
              <div className="text-slate-500">空教室快照</div>
              <div className="mt-0.5 font-medium">
                {manifestSummary.snapshotLoaded
                  ? `${manifestSummary.snapshotAcademicYear} 第 ${manifestSummary.snapshotTerm} 学期`
                  : '云端尚未发布'}
              </div>
              <div className="text-slate-500">
                {manifestSummary.snapshotLoaded
                  ? `${manifestSummary.snapshotRooms} 间教室 · 摘要 ${manifestSummary.snapshotDigest}`
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
              <div className="text-slate-500">全校课表档案</div>
              <div className="mt-0.5 font-medium">
                {manifestSummary.archiveLoaded
                  ? `${manifestSummary.archiveClasses}/${manifestSummary.archiveTotalClasses} 个班级有课`
                  : '云端尚未发布'}
              </div>
              <div className="text-slate-500">
                {manifestSummary.archiveLoaded
                  ? `反建教室 ${manifestSummary.archiveRooms} 间`
                  : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
              <div className="text-slate-500">多学期课表库</div>
              <div className="mt-0.5 font-medium">
                {manifestSummary.termsCount > 0
                  ? `${manifestSummary.termsCount} 个学期`
                  : '尚未上传'}
              </div>
              <div className="truncate text-slate-500">
                {manifestSummary.activeTerm ? `当前 ${manifestSummary.activeTerm}` : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
              <div className="text-slate-500">发布清单更新时间</div>
              <div className="mt-0.5 font-medium">{formatDateTime(manifestSummary.updatedAt)}</div>
              <div className="text-slate-500">
                可前瞻推算 {manifestSummary.forecastTargets} 个目标学期
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-[11px] text-slate-400 dark:border-slate-800">
            暂未读取到云端校园数据发布清单，点击「刷新状态」重试
          </div>
        )}
      </div>
    </section>
  )
}
