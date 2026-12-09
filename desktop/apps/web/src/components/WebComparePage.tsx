import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  computeCommonFreeSlots,
  parseSemesterBackup,
  type CompareParticipant,
  type ShareKeyCreated,
  type ShareKeyPrivacyMode,
  type ShareKeySummary,
} from '@fjnu-schedule/core'
import {
  Ban,
  Check,
  Clock,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react'
import { useScheduleStore } from '@renderer/stores/scheduleStore'
import { webAccountApi } from '../api/webScheduleApi'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

const TTL_OPTIONS = [
  { label: '15 分钟', minutes: 15 },
  { label: '1 小时', minutes: 60 },
  { label: '24 小时', minutes: 1440 },
  { label: '7 天', minutes: 10080 },
]

const MAX_USE_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '仅 1 次', value: 1 },
  { label: '最多 5 次', value: 5 },
  { label: '不限次', value: null },
]

function formatRemaining(expiresAt: number): string {
  const diffMs = expiresAt - Date.now()
  if (diffMs <= 0) return '已过期'
  const mins = Math.ceil(diffMs / 60_000)
  if (mins < 60) return `剩余 ${mins} 分钟`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `剩余 ${hours} 小时`
  return `剩余 ${Math.floor(hours / 24)} 天`
}

export function WebComparePage() {
  const { activeWeek } = useScheduleStore()
  const [week, setWeek] = useState(activeWeek?.schedule.week ?? 1)
  const [extraParticipants, setExtraParticipants] = useState<CompareParticipant[]>([])
  const [peerKeyInput, setPeerKeyInput] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  // 我的限时比对密钥管理
  const [shareKeys, setShareKeys] = useState<ShareKeySummary[]>([])
  const [keyListError, setKeyListError] = useState<string | null>(null)
  const maxCompareWeek = Math.max(1, activeWeek?.semester.config?.totalWeeks ?? 25)
  const [justCreated, setJustCreated] = useState<ShareKeyCreated | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)
  const [creatingKey, setCreatingKey] = useState(false)
  const [keyLabel, setKeyLabel] = useState('')
  const [ttlMinutes, setTtlMinutes] = useState(60)
  const [privacyMode, setPrivacyMode] = useState<ShareKeyPrivacyMode>('BUSY_ONLY')
  const [maxUses, setMaxUses] = useState<number | null>(5)

  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (activeWeek?.schedule.week) {
      setWeek(activeWeek.schedule.week)
    }
  }, [activeWeek?.schedule.week])

  const loadShareKeys = useCallback(async () => {
    try {
      const list = await webAccountApi.listShareKeys()
      setShareKeys(list)
      setKeyListError(null)
    } catch (err) {
      // 密钥列表加载失败不阻塞课表比对，但必须让用户看到原因，否则会误以为「没有任何密钥」。
      setKeyListError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void loadShareKeys()
  }, [loadShareKeys])

  const participants = useMemo<CompareParticipant[]>(() => {
    const list: CompareParticipant[] = []
    if (activeWeek) {
      list.push({
        id: 'self',
        name: `我（${activeWeek.semester.displayName}）`,
        arrangements: activeWeek.schedule.allArrangements,
      })
    }
    return [...list, ...extraParticipants]
  }, [activeWeek, extraParticipants])

  const totalSections = activeWeek?.semester.config?.totalSections ?? 12

  const result = useMemo(
    () => computeCommonFreeSlots(participants, week, totalSections),
    [participants, totalSections, week],
  )

  const bestCommonWindows = useMemo(() => {
    if (participants.length < 2) return []
    const windows: Array<{ day: number; start: number; end: number }> = []
    for (let day = 1; day <= 7; day += 1) {
      let runStart: number | null = null
      for (let sec = 1; sec <= result.totalSections; sec += 1) {
        const cell = result.cells.find((c) => c.dayOfWeek === day && c.section === sec)
        if (cell?.allFree) {
          if (runStart === null) runStart = sec
        } else {
          if (runStart !== null && sec - runStart >= 2) {
            windows.push({ day, start: runStart, end: sec - 1 })
          }
          runStart = null
        }
      }
      if (runStart !== null && result.totalSections - runStart + 1 >= 2) {
        windows.push({ day, start: runStart, end: result.totalSections })
      }
    }
    return windows.sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 6)
  }, [participants.length, result.cells, result.totalSections])

  const handleRedeemPeerKey = async (event: React.FormEvent) => {
    event.preventDefault()
    const raw = peerKeyInput.trim()
    if (!raw) return
    setRedeeming(true)
    setError(null)
    setFeedback(null)
    try {
      const redeemed = await webAccountApi.redeemShareKey(raw)
      const privacyTag = redeemed.privacyMode === 'BUSY_ONLY' ? '仅忙闲' : '完整课表'
      setExtraParticipants((prev) => [
        ...prev,
        {
          id: `key-${Date.now()}-${prev.length}`,
          name: `${redeemed.ownerLabel}（${privacyTag}）`,
          arrangements: redeemed.arrangements,
        },
      ])
      setPeerKeyInput('')
      setFeedback(`已加入「${redeemed.ownerLabel}」的课表参与共同空闲比对（${privacyTag}）`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRedeeming(false)
    }
  }

  const handleCreateShareKey = async () => {
    setCreatingKey(true)
    setError(null)
    setFeedback(null)
    try {
      const created = await webAccountApi.createShareKey({
        label: keyLabel.trim() || undefined,
        ttlMinutes,
        privacyMode,
        maxUses,
      })
      setJustCreated(created)
      setCopiedKey(false)
      setKeyLabel('')
      await loadShareKeys()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreatingKey(false)
    }
  }

  const handleCopyKey = async (keyText: string) => {
    try {
      await navigator.clipboard.writeText(keyText)
      setCopiedKey(true)
      window.setTimeout(() => setCopiedKey(false), 2000)
    } catch {
      setError('剪贴板写入失败，请手动选中复制密钥')
    }
  }

  const handleRevokeKey = async (id: number) => {
    setError(null)
    try {
      await webAccountApi.revokeShareKey(id)
      if (justCreated?.id === id) setJustCreated(null)
      await loadShareKeys()
      setFeedback('已作废该比对密钥，对方将无法再使用它拉取课表')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleAddFriendBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setError(null)
    try {
      const text = await file.text()
      const parsed = parseSemesterBackup(text)
      const label = file.name.replace(/\.json$/i, '') || parsed.semester.displayName
      setExtraParticipants((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          name: `${label}（离线 JSON）`,
          arrangements: parsed.arrangements.map((a, idx) => ({
            id: idx + 1,
            semesterId: 0,
            name: a.name,
            teacher: a.teacher ?? null,
            location: a.location ?? null,
            dayOfWeek: a.dayOfWeek,
            startSection: a.startSection,
            endSection: a.endSection,
            weeks: a.weeks,
            originType: 'MANUAL',
          })),
        },
      ])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      event.target.value = ''
    }
  }

  return (
    <div className="mx-auto flex h-full max-w-6xl flex-col gap-4 overflow-y-auto p-5 md:p-6">
      {/* 隐私说明与顶部输入同学限时密钥 */}
      <div className="grid gap-4 lg:grid-cols-5">
        <section className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-3 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold">输入同学的限时比对密钥</h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              为保护个人隐私，系统<strong>不支持</strong>通过输入账号或邮箱查询他人课表。请让同学在「空闲对比」中生成限时密钥发给你，输入后即可计算多人共同空闲时段。
            </p>
          </div>

          <form onSubmit={(e) => void handleRedeemPeerKey(e)} className="flex flex-wrap gap-2">
            <div className="relative min-w-52 flex-1">
              <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={peerKeyInput}
                onChange={(e) => setPeerKeyInput(e.target.value)}
                placeholder="输入同学的密钥（如 KB-XXXX-XXXX-XXXX）"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 font-mono text-xs uppercase focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <button
              type="submit"
              disabled={redeeming || !peerKeyInput.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs disabled:opacity-45"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              {redeeming ? '校验中...' : '加入比对'}
            </button>

            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleAddFriendBackup(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="兼容离线 JSON 备份文件导入"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" />
              离线 JSON
            </button>
          </form>

          {/* 当前参与比对列表 + 周次切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              {participants.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <span>{p.name}</span>
                  {p.id !== 'self' && (
                    <button
                      type="button"
                      onClick={() =>
                        setExtraParticipants((prev) => prev.filter((item) => item.id !== p.id))
                      }
                      className="text-slate-400 hover:text-rose-500"
                      aria-label={`移除比对对象 ${p.name}`}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label className="text-slate-500" htmlFor="compare-week-input">
                对比周次
              </label>
              <input
                id="compare-week-input"
                type="number"
                min={1}
                max={maxCompareWeek}
                value={week}
                onChange={(e) =>
                  setWeek(Math.min(maxCompareWeek, Math.max(1, Number(e.target.value) || 1)))
                }
                aria-label="对比周次"
                className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center font-medium dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>
        </section>

        {/* 生成我的限时比对密钥 */}
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-semibold">生成我的限时比对密钥</h2>
            </div>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              可随时作废
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">有效期</label>
              <select
                value={ttlMinutes}
                onChange={(e) => setTtlMinutes(Number(e.target.value))}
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
              <label className="mb-1 block text-[11px] text-slate-500">可用次数</label>
              <select
                value={maxUses === null ? 'UNLIMITED' : String(maxUses)}
                onChange={(e) =>
                  setMaxUses(e.target.value === 'UNLIMITED' ? null : Number(e.target.value))
                }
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

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => setPrivacyMode('BUSY_ONLY')}
              className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                privacyMode === 'BUSY_ONLY'
                  ? 'border-emerald-500 bg-emerald-50/80 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="font-semibold">仅共享忙闲（推荐）</div>
              <div className="text-[10px] opacity-80">隐藏课名、教师与教室</div>
            </button>
            <button
              type="button"
              onClick={() => setPrivacyMode('FULL_SCHEDULE')}
              className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                privacyMode === 'FULL_SCHEDULE'
                  ? 'border-blue-500 bg-blue-50/80 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-200'
                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="font-semibold">共享完整课表</div>
              <div className="text-[10px] opacity-80">好友可见课程名称</div>
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="展示称呼（留空默认用昵称）"
              maxLength={32}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="button"
              disabled={creatingKey}
              onClick={() => void handleCreateShareKey()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {creatingKey ? '生成中...' : '生成密钥'}
            </button>
          </div>

          {justCreated && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-sm font-bold tracking-wider text-emerald-800 dark:text-emerald-200">
                  {justCreated.key}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyKey(justCreated.key)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white"
                >
                  {copiedKey ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedKey ? '已复制' : '复制密钥'}
                </button>
              </div>
              <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                请立即复制发送给同学（仅此时完整显示一次；{formatRemaining(justCreated.expiresAt)}）。
              </div>
            </div>
          )}
        </section>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* 推荐连续共同空闲时段 */}
      {bestCommonWindows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/25">
          <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 dark:text-emerald-200">
            <Sparkles className="h-3.5 w-3.5" />
            第 {week} 周推荐共同连空时段：
          </span>
          {bestCommonWindows.map((w) => (
            <span
              key={`${w.day}-${w.start}-${w.end}`}
              className="rounded-full bg-white px-2.5 py-0.5 font-medium text-emerald-700 shadow-2xs dark:bg-slate-900 dark:text-emerald-300"
            >
              {WEEKDAYS[w.day - 1]} 第 {w.start}-{w.end} 节（连空 {w.end - w.start + 1} 节）
            </span>
          ))}
        </div>
      )}

      {/* 共同空闲矩阵 */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full border-collapse text-center text-xs">
          <thead>
            <tr>
              <th className="w-16 border-b border-slate-200 py-2 text-slate-500 dark:border-slate-800">
                节次
              </th>
              {WEEKDAYS.map((d) => (
                <th
                  key={d}
                  className="border-b border-slate-200 py-2 font-semibold dark:border-slate-800"
                >
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: result.totalSections }, (_, i) => i + 1).map((sec) => (
              <tr key={sec}>
                <td className="border-b border-slate-100 py-2 font-medium text-slate-500 dark:border-slate-800">
                  第 {sec} 节
                </td>
                {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                  const cell = result.cells.find((c) => c.dayOfWeek === day && c.section === sec)
                  const allFree = cell?.allFree ?? false
                  return (
                    <td
                      key={day}
                      title={
                        allFree
                          ? '全员空闲'
                          : cell?.busyParticipants
                              .map((b) => `${b.participantName}: ${b.courseName}`)
                              .join('\n')
                      }
                      className={`border-b border-l border-slate-100 px-1 py-2 dark:border-slate-800 ${
                        allFree
                          ? 'bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-slate-50/70 text-slate-400 dark:bg-slate-800/40'
                      }`}
                    >
                      {allFree ? '共同空闲' : `${cell?.busyParticipants.length ?? 0} 人有课`}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 已生成密钥列表与一键作废 */}
      {keyListError && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300">
          比对密钥列表加载失败：{keyListError}
        </div>
      )}
      {shareKeys.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" />
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              我生成的比对密钥（{shareKeys.length}）
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {shareKeys.map((item) => {
              const expired = item.expiresAt <= Date.now()
              const exhausted = item.maxUses !== null && item.usedCount >= item.maxUses
              const active = !item.revoked && !expired && !exhausted
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] dark:bg-slate-800">
                      {item.keyPreview}
                    </code>
                    <span className="font-medium">{item.label}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {item.privacyMode === 'BUSY_ONLY' ? '仅忙闲' : '完整课表'}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      已用 {item.usedCount}
                      {item.maxUses !== null ? `/${item.maxUses}` : ''} 次 ·{' '}
                      {item.revoked ? '已作废' : formatRemaining(item.expiresAt)}
                    </span>
                  </div>
                  {active ? (
                    <button
                      type="button"
                      onClick={() => void handleRevokeKey(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Ban className="h-3 w-3" />
                      立即作废
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      {item.revoked ? '已作废' : exhausted ? '已用完' : '已过期'}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
