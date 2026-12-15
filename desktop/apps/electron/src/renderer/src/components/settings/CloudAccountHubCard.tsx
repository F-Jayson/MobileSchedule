import { useCallback, useEffect, useState } from 'react'
import type {
  CalendarSubscriptionStatus,
  CloudHistorySnapshotItem,
  ScheduleShareCreated,
  ScheduleShareSummary,
  ShareKeyCreated,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  UserSessionSummary,
} from '@fjnu-schedule/core'
import {
  AlertCircle,
  Ban,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  History,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  Share2,
  Shield,
  Smartphone,
  Ticket,
  Trash2,
} from 'lucide-react'
import { useScheduleStore } from '../../stores/scheduleStore'
import { describeCloudError, getCloudApi } from './CloudAccountCard'

type HubTab = 'schedule-share' | 'share-key' | 'history' | 'calendar' | 'sessions'

const HUB_TABS: Array<{ id: HubTab; label: string; icon: typeof Share2 }> = [
  { id: 'schedule-share', label: '课表分享码', icon: Ticket },
  { id: 'share-key', label: '隐私空闲密钥', icon: KeyRound },
  { id: 'history', label: '云端历史快照', icon: History },
  { id: 'calendar', label: 'ICS 日历订阅', icon: CalendarPlus },
  { id: 'sessions', label: '登录设备会话', icon: Shield },
]

const TTL_OPTIONS = [
  { label: '15 分钟', minutes: 15 },
  { label: '1 小时', minutes: 60 },
  { label: '24 小时', minutes: 1440 },
  { label: '7 天', minutes: 10080 },
]

const MAX_USE_OPTIONS: Array<{ label: string; value: number | null }> = [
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

function summarizeDevice(ua: string | null): { label: string; isMobile: boolean } {
  if (!ua) return { label: '未知客户端', isMobile: false }
  const lower = ua.toLowerCase()
  if (lower.includes('okhttp') || lower.includes('android')) {
    return { label: 'Android 手机客户端 / 浏览器', isMobile: true }
  }
  if (lower.includes('iphone') || lower.includes('ipad')) {
    return { label: 'iOS / iPadOS 设备', isMobile: true }
  }
  if (lower.includes('electron')) return { label: '桌面客户端（当前应用）', isMobile: false }
  if (lower.includes('windows')) return { label: 'Windows 浏览器', isMobile: false }
  if (lower.includes('mac os')) return { label: 'macOS 浏览器', isMobile: false }
  if (lower.includes('linux')) return { label: 'Linux 浏览器', isMobile: false }
  return { label: ua.slice(0, 42), isMobile: false }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function shareStatus(item: ScheduleShareSummary): { label: string; tone: 'active' | 'muted' | 'danger' } {
  if (item.revoked) return { label: '已作废', tone: 'danger' }
  if (item.expiresAt <= Date.now()) return { label: '已过期', tone: 'muted' }
  if (item.maxUses !== null && item.usedCount >= item.maxUses) return { label: '已用完', tone: 'muted' }
  return { label: '可用', tone: 'active' }
}

function keyStatus(item: ShareKeySummary): { label: string; tone: 'active' | 'muted' | 'danger' } {
  if (item.revoked) return { label: '已作废', tone: 'danger' }
  if (item.expiresAt <= Date.now()) return { label: '已过期', tone: 'muted' }
  if (item.maxUses !== null && item.usedCount >= item.maxUses) return { label: '已用完', tone: 'muted' }
  return { label: '可用', tone: 'active' }
}

const TONE_CLASSES: Record<'active' | 'muted' | 'danger', string> = {
  active: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  muted: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  danger: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
}

/**
 * 桌面端云账号中心扩展卡片（仅在桌面端且已登录时展示）。
 *
 * 用选项卡收敛 5 类云能力：课表分享码、隐私空闲密钥、云端历史快照、
 * ICS 日历订阅与登录设备会话，避免设置页被拉得过长。
 */
export function CloudAccountHubCard() {
  const { semesters, activeWeek, refreshAll } = useScheduleStore()
  const activeSemesterId = activeWeek?.semester.id ?? semesters[0]?.id ?? 0

  const [tab, setTab] = useState<HubTab>('schedule-share')
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // 分享码
  const [shares, setShares] = useState<ScheduleShareSummary[]>([])
  const [createdShare, setCreatedShare] = useState<ScheduleShareCreated | null>(null)
  const [shareSemesterId, setShareSemesterId] = useState<number>(activeSemesterId)
  const [shareLabel, setShareLabel] = useState('')
  const [shareTtl, setShareTtl] = useState(1440)
  const [shareMaxUses, setShareMaxUses] = useState<number | null>(null)

  // 隐私空闲密钥
  const [keys, setKeys] = useState<ShareKeySummary[]>([])
  const [createdKey, setCreatedKey] = useState<ShareKeyCreated | null>(null)
  const [keyLabel, setKeyLabel] = useState('')
  const [keyTtl, setKeyTtl] = useState(60)
  const [keyMaxUses, setKeyMaxUses] = useState<number | null>(5)
  const [keyPrivacyMode, setKeyPrivacyMode] = useState<ShareKeyPrivacyMode>('BUSY_ONLY')

  // 历史快照
  const [snapshots, setSnapshots] = useState<CloudHistorySnapshotItem[]>([])
  const [snapshotLabel, setSnapshotLabel] = useState('')

  // 日历订阅
  const [calSub, setCalSub] = useState<CalendarSubscriptionStatus | null>(null)

  // 设备会话
  const [sessions, setSessions] = useState<UserSessionSummary[]>([])

  const [copiedToken, setCopiedToken] = useState<string | null>(null)

  useEffect(() => {
    if (shareSemesterId === 0 && activeSemesterId > 0) setShareSemesterId(activeSemesterId)
  }, [activeSemesterId, shareSemesterId])

  const loadAll = useCallback(async () => {
    const api = getCloudApi()
    if (!api) {
      setLoading(false)
      return
    }
    setLoading(true)
    // 任一子接口异常都不应连带丢弃其他面板的数据
    const [shareList, keyList, snapList, sub, sessList] = await Promise.all([
      api.listCloudScheduleShares ? api.listCloudScheduleShares().catch(() => []) : Promise.resolve([]),
      api.listCloudShareKeys ? api.listCloudShareKeys().catch(() => []) : Promise.resolve([]),
      api.listCloudHistorySnapshots
        ? api.listCloudHistorySnapshots().catch(() => [])
        : Promise.resolve([]),
      api.getCloudCalendarSubscription
        ? api.getCloudCalendarSubscription().catch(() => null)
        : Promise.resolve(null),
      api.listCloudSessions ? api.listCloudSessions().catch(() => []) : Promise.resolve([]),
    ])
    setShares(shareList)
    setKeys(keyList)
    setSnapshots(snapList)
    setCalSub(sub)
    setSessions(sessList)
    setLoading(false)
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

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

  const flashCopied = (token: string) => {
    setCopiedToken(token)
    window.setTimeout(() => setCopiedToken((prev) => (prev === token ? null : prev)), 2000)
  }

  const handleCopy = (token: string, text: string) =>
    runAction(`copy-${token}`, async () => {
      const ok = await copyToClipboard(text)
      if (!ok) throw new Error('复制失败，请手动选中文本复制')
      flashCopied(token)
    })

  // ---------- 分享码 ----------
  const handleCreateShare = () =>
    runAction('create-share', async () => {
      const api = getCloudApi()
      if (!api?.createCloudScheduleShare) throw new Error('当前环境不支持创建课表分享码')
      const created = await api.createCloudScheduleShare({
        semesterId: shareSemesterId > 0 ? shareSemesterId : undefined,
        label: shareLabel.trim() || undefined,
        ttlMinutes: shareTtl,
        maxUses: shareMaxUses,
      })
      setCreatedShare(created)
      setShareLabel('')
      setShares((prev) => [created, ...prev.filter((item) => item.id !== created.id)])
      setMessage('课表分享码已生成，明文仅本次展示，请立即复制发送给同学')
    })

  const handleRevokeShare = (shareId: number) =>
    runAction(`revoke-share-${shareId}`, async () => {
      const api = getCloudApi()
      if (!api?.revokeCloudScheduleShare) throw new Error('当前环境不支持作废课表分享码')
      await api.revokeCloudScheduleShare(shareId)
      setShares((prev) => prev.map((item) => (item.id === shareId ? { ...item, revoked: true } : item)))
      setCreatedShare((prev) => (prev && prev.id === shareId ? { ...prev, revoked: true } : prev))
      setMessage('已作废该课表分享码，同学将无法再使用它导入课表')
    })

  // ---------- 隐私空闲密钥 ----------
  const handleCreateKey = () =>
    runAction('create-key', async () => {
      const api = getCloudApi()
      if (!api?.createCloudShareKey) throw new Error('当前环境不支持创建隐私空闲密钥')
      const created = await api.createCloudShareKey({
        label: keyLabel.trim() || undefined,
        privacyMode: keyPrivacyMode,
        ttlMinutes: keyTtl,
        maxUses: keyMaxUses,
      })
      setCreatedKey(created)
      setKeyLabel('')
      setKeys((prev) => [created, ...prev.filter((item) => item.id !== created.id)])
      setMessage('隐私空闲密钥已生成，明文仅本次展示，请立即复制发送给同学')
    })

  const handleRevokeKey = (keyId: number) =>
    runAction(`revoke-key-${keyId}`, async () => {
      const api = getCloudApi()
      if (!api?.revokeCloudShareKey) throw new Error('当前环境不支持作废隐私空闲密钥')
      await api.revokeCloudShareKey(keyId)
      setKeys((prev) => prev.map((item) => (item.id === keyId ? { ...item, revoked: true } : item)))
      setCreatedKey((prev) => (prev && prev.id === keyId ? { ...prev, revoked: true } : prev))
      setMessage('已作废该隐私空闲密钥，对方将无法再使用它拉取你的课表')
    })

  // ---------- 历史快照 ----------
  const handleCreateSnapshot = () =>
    runAction('create-snapshot', async () => {
      const api = getCloudApi()
      if (!api?.createCloudHistorySnapshot) throw new Error('当前环境不支持创建云端快照')
      const created = await api.createCloudHistorySnapshot(snapshotLabel.trim() || undefined)
      setSnapshotLabel('')
      setSnapshots((prev) => [created, ...prev].slice(0, 12))
      setMessage(`已保存云端快照「${created.label}」`)
    })

  const handleRestoreSnapshot = (snapshot: CloudHistorySnapshotItem) =>
    runAction(`restore-snapshot-${snapshot.id}`, async () => {
      const api = getCloudApi()
      if (!api?.restoreCloudHistorySnapshot) throw new Error('当前环境不支持恢复云端快照')
      const meta = await api.restoreCloudHistorySnapshot(snapshot.id)
      const snapList = api.listCloudHistorySnapshots
        ? await api.listCloudHistorySnapshots().catch(() => snapshots)
        : snapshots
      setSnapshots(snapList)
      setMessage(
        `已回滚至「${snapshot.label}」（云端版本 v${meta.revision}）。` +
          '请再点击「拉取云端覆盖本地」把该版本同步到本地课表。',
      )
    })

  const handlePullAfterRestore = () =>
    runAction('pull-after-restore', async () => {
      const api = getCloudApi()
      if (!api?.syncCloudNow) throw new Error('当前环境不支持课表云同步')
      const result = await api.syncCloudNow('pull')
      await refreshAll(null)
      setMessage(`已把云端版本 v${result.revision} 拉取到本地课表（${result.totalCourses} 门课）`)
    })

  // ---------- 日历订阅 ----------
  const handleEnableCalendar = () =>
    runAction('enable-calendar', async () => {
      const api = getCloudApi()
      if (!api?.enableCloudCalendarSubscription) throw new Error('当前环境不支持日历订阅')
      setCalSub(await api.enableCloudCalendarSubscription())
      setMessage('已开启个人动态日历订阅（Webcal .ics）')
    })

  const handleRotateCalendar = () =>
    runAction('rotate-calendar', async () => {
      const api = getCloudApi()
      if (!api?.rotateCloudCalendarSubscription) throw new Error('当前环境不支持日历订阅')
      setCalSub(await api.rotateCloudCalendarSubscription())
      setMessage('已重置订阅令牌，旧订阅链接即刻失效')
    })

  const handleDisableCalendar = () =>
    runAction('disable-calendar', async () => {
      const api = getCloudApi()
      if (!api?.disableCloudCalendarSubscription) throw new Error('当前环境不支持日历订阅')
      setCalSub(await api.disableCloudCalendarSubscription())
      setMessage('已关闭并撤销个人动态日历订阅')
    })

  // ---------- 设备会话 ----------
  const handleRevokeSession = (sessionId: string) =>
    runAction(`revoke-session-${sessionId}`, async () => {
      const api = getCloudApi()
      if (!api?.revokeCloudSession) throw new Error('当前环境不支持设备会话管理')
      await api.revokeCloudSession(sessionId)
      const sessList = api.listCloudSessions ? await api.listCloudSessions().catch(() => []) : []
      setSessions(sessList)
      setMessage('已下线该设备的登录会话')
    })

  const handleRevokeOthers = () =>
    runAction('revoke-others', async () => {
      const api = getCloudApi()
      if (!api?.revokeOtherCloudSessions) throw new Error('当前环境不支持设备会话管理')
      const revoked = await api.revokeOtherCloudSessions()
      const sessList = api.listCloudSessions ? await api.listCloudSessions().catch(() => []) : []
      setSessions(sessList)
      setMessage(`已安全下线其他 ${revoked} 个设备会话`)
    })

  const activeShareCount = shares.filter((item) => shareStatus(item).tone === 'active').length
  const activeKeyCount = keys.filter((item) => keyStatus(item).tone === 'active').length

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">云账号中心</h2>
          <p className="text-xs text-slate-500">
            分享码 · 隐私空闲密钥 · 云端时光机 · ICS 日历订阅 · 设备会话
          </p>
        </div>
        <button
          type="button"
          disabled={busy !== null || loading}
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {/* 选项卡 */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {HUB_TABS.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'text-white shadow-xs'
                  : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              style={active ? { backgroundColor: 'var(--brand-primary)' } : undefined}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          )
        })}
      </div>

      {message && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          <span className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {message}
              {message.includes('拉取云端覆盖本地') && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handlePullAfterRestore()}
                  className="ml-2 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  立即拉取到本地
                </button>
              )}
            </span>
          </span>
        </div>
      )}
      {error && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 1. 课表分享码 */}
      {tab === 'schedule-share' && (
        <div>
          <p className="mb-3 text-xs text-slate-500">
            生成限时 <code className="font-mono">SC-XXXX-XXXX-XXXX</code> 分享码发给同学，
            对方在桌面端「教务导入」页、网页版或安卓版输入后即可预览并一键导入你的课表（共{' '}
            {shares.length} 条记录，{activeShareCount} 条可用）
          </p>

          <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-share-semester">
                分享学期
              </label>
              <select
                id="desktop-share-semester"
                value={shareSemesterId}
                onChange={(e) => setShareSemesterId(Number(e.target.value))}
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
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-share-label">
                备注（可选）
              </label>
              <input
                id="desktop-share-label"
                type="text"
                value={shareLabel}
                onChange={(e) => setShareLabel(e.target.value)}
                placeholder="如：计本 2301 班课表"
                maxLength={40}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-share-ttl">
                有效期
              </label>
              <select
                id="desktop-share-ttl"
                value={shareTtl}
                onChange={(e) => setShareTtl(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {TTL_OPTIONS.map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-share-max-uses">
                使用次数上限
              </label>
              <select
                id="desktop-share-max-uses"
                value={shareMaxUses === null ? 'UNLIMITED' : String(shareMaxUses)}
                onChange={(e) => setShareMaxUses(e.target.value === 'UNLIMITED' ? null : Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {MAX_USE_OPTIONS.map((opt) => (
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
              disabled={busy !== null || semesters.length === 0}
              onClick={() => void handleCreateShare()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Ticket className="h-3.5 w-3.5" />
              {busy === 'create-share' ? '生成中…' : '生成课表分享码'}
            </button>
            <span className="text-[11px] text-slate-400">
              分享码仅包含课名、教师、教室、节次与周次，不含待办、备注与任何账号信息
            </span>
          </div>

          {createdShare && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-900/70 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="font-mono text-lg font-bold tracking-[0.18em] text-amber-900 dark:text-amber-200">
                  {createdShare.code}
                </code>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy(`share-${createdShare.code}`, createdShare.code)}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                  >
                    {copiedToken === `share-${createdShare.code}` ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedToken === `share-${createdShare.code}` ? '已复制' : '一键复制'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatedShare(null)}
                    className="rounded-lg px-2 py-1 text-[11px] text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
                  >
                    隐藏
                  </button>
                </div>
              </div>
              <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                分享码明文仅在此刻展示一次 · {createdShare.revoked ? '已作废' : formatRemaining(createdShare.expiresAt)} ·{' '}
                {createdShare.semesterName} · {createdShare.courseCount} 门课
              </div>
            </div>
          )}

          <div className="mt-4">
            {shares.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
                还没有生成过课表分享码，选择学期后点击「生成课表分享码」即可创建
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                {shares.map((item) => {
                  const st = shareStatus(item)
                  return (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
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
                          {item.maxUses !== null ? `/${item.maxUses}` : ''} 次 ·{' '}
                          {formatDateTime(item.expiresAt)}（{formatRemaining(item.expiresAt)}）
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${TONE_CLASSES[st.tone]}`}>
                          {st.label}
                        </span>
                      </div>
                      {st.tone === 'active' ? (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRevokeShare(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                        >
                          <Ban className="h-3 w-3" />
                          一键作废
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">{st.label}</span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. 隐私空闲密钥 */}
      {tab === 'share-key' && (
        <div>
          <p className="mb-3 text-xs text-slate-500">
            生成限时比对密钥发给同学，对方在「空闲对比」页输入后即可参与共同空闲时段计算；
            随时可作废（共 {keys.length} 条记录，{activeKeyCount} 条可用）
          </p>

          <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-key-label">
                备注（可选）
              </label>
              <input
                id="desktop-key-label"
                type="text"
                value={keyLabel}
                onChange={(e) => setKeyLabel(e.target.value)}
                placeholder="如：给室友的密钥"
                maxLength={40}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-key-ttl">
                有效期
              </label>
              <select
                id="desktop-key-ttl"
                value={keyTtl}
                onChange={(e) => setKeyTtl(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {TTL_OPTIONS.map((opt) => (
                  <option key={opt.minutes} value={opt.minutes}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500" htmlFor="desktop-key-max-uses">
                可用次数
              </label>
              <select
                id="desktop-key-max-uses"
                value={keyMaxUses === null ? 'UNLIMITED' : String(keyMaxUses)}
                onChange={(e) => setKeyMaxUses(e.target.value === 'UNLIMITED' ? null : Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {MAX_USE_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value === null ? 'UNLIMITED' : String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] text-slate-500">隐私模式</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKeyPrivacyMode('BUSY_ONLY')}
                  className={`rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                    keyPrivacyMode === 'BUSY_ONLY'
                      ? 'border-emerald-500 bg-emerald-50/80 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="font-semibold">仅忙闲</div>
                  <div className="text-[10px] opacity-80">隐藏课名教师</div>
                </button>
                <button
                  type="button"
                  onClick={() => setKeyPrivacyMode('FULL_SCHEDULE')}
                  className={`rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                    keyPrivacyMode === 'FULL_SCHEDULE'
                      ? 'border-amber-500 bg-amber-50/80 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="font-semibold">完整课表</div>
                  <div className="text-[10px] opacity-80">含课名教室</div>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleCreateKey()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {busy === 'create-key' ? '生成中…' : '生成隐私空闲密钥'}
            </button>
            <span className="text-[11px] text-slate-400">
              密钥明文只在创建时展示一次；同学在「空闲对比」页输入即可参与比对
            </span>
          </div>

          {createdKey && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-900/70 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="font-mono text-base font-bold tracking-[0.16em] text-amber-900 dark:text-amber-200">
                  {createdKey.key}
                </code>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy(`key-${createdKey.key}`, createdKey.key)}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
                  >
                    {copiedToken === `key-${createdKey.key}` ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedToken === `key-${createdKey.key}` ? '已复制' : '一键复制'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatedKey(null)}
                    className="rounded-lg px-2 py-1 text-[11px] text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
                  >
                    隐藏
                  </button>
                </div>
              </div>
              <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                {createdKey.privacyMode === 'BUSY_ONLY' ? '仅共享忙闲（隐藏课名、教师与教室）' : '共享完整课表'} ·{' '}
                {createdKey.revoked ? '已作废' : formatRemaining(createdKey.expiresAt)}
              </div>
            </div>
          )}

          <div className="mt-4">
            {keys.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
                还没有生成过隐私空闲密钥
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                {keys.map((item) => {
                  const st = keyStatus(item)
                  return (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] tracking-wider dark:bg-slate-800">
                          {item.keyPreview}
                        </code>
                        <span className="font-medium">{item.label}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {item.privacyMode === 'BUSY_ONLY' ? '仅忙闲' : '完整课表'}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          已用 {item.usedCount}
                          {item.maxUses !== null ? `/${item.maxUses}` : ''} 次 ·{' '}
                          {formatDateTime(item.expiresAt)}（{formatRemaining(item.expiresAt)}）
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${TONE_CLASSES[st.tone]}`}>
                          {st.label}
                        </span>
                      </div>
                      {st.tone === 'active' ? (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRevokeKey(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                        >
                          <Ban className="h-3 w-3" />
                          一键作废
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">{st.label}</span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. 云端历史快照 */}
      {tab === 'history' && (
        <div>
          <p className="mb-3 text-xs text-slate-500">
            自动留存最近 12 次跨端同步前快照，也可手动保存里程碑版本；误覆盖或误删可一键回滚
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="快照名称（如：选课前备份）"
              maxLength={40}
              className="w-56 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleCreateSnapshot()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Save className="h-3.5 w-3.5" />
              {busy === 'create-snapshot' ? '保存中…' : '保存当前快照'}
            </button>
          </div>

          <div className="mt-4">
            {snapshots.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
                暂无云端历史快照，点击上方「保存当前快照」可手动留存当前课表版本
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <div className="font-medium">{snap.label}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        v{snap.revision} · {formatDateTime(snap.createdAt)} · {snap.semesterCount} 个学期 ·{' '}
                        {snap.totalCourses} 门课 · 来源：{snap.updatedBy}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleRestoreSnapshot(snap)}
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复此版本
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. ICS 日历订阅 */}
      {tab === 'calendar' && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              一次订阅到 Apple / Google / Outlook / 手机日历，桌面端或手机端改课、加调休后系统日历自动更新
            </p>
            {!calSub?.enabled ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleEnableCalendar()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                开启日历订阅
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleRotateCalendar()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  轮换链接
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleDisableCalendar()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  关闭
                </button>
              </div>
            )}
          </div>

          {calSub?.enabled && calSub.subscriptionUrl ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-blue-900 dark:text-blue-200">
                {calSub.subscriptionUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy('cal-sub', calSub.subscriptionUrl ?? '')}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
              >
                {copiedToken === 'cal-sub' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedToken === 'cal-sub' ? '已复制' : '复制订阅地址'}
              </button>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
              尚未开启个人动态日历订阅
            </div>
          )}

          {calSub?.enabled && calSub.updatedAt && (
            <p className="mt-2 text-[11px] text-slate-400">
              最近更新：{formatDateTime(calSub.updatedAt)}
            </p>
          )}
        </div>
      )}

      {/* 5. 登录设备会话 */}
      {tab === 'sessions' && (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              查看当前统一账号在桌面端、网页端与手机客户端上的活跃会话（共 {sessions.length} 台设备）
            </p>
            {sessions.length > 1 && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleRevokeOthers()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400"
              >
                <LogOut className="h-3.5 w-3.5" />
                注销其他设备
              </button>
            )}
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
              暂无活跃设备会话
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 dark:divide-slate-800 dark:border-slate-800">
              {sessions.map((sess) => {
                const dev = summarizeDevice(sess.userAgent)
                return (
                  <div key={sess.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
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
                          登录于 {formatDateTime(sess.createdAt)} · IP：{sess.ip || '未知'}
                        </div>
                      </div>
                    </div>
                    {!sess.isCurrent && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void handleRevokeSession(sess.id)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-slate-700 dark:text-rose-400"
                      >
                        撤销
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
