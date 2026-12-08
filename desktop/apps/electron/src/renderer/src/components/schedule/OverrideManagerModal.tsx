import { useState } from 'react'
import { formatLocalIsoDate, type ScheduleOverride } from '@fjnu-schedule/core'
import { CalendarSync, Trash2, X } from 'lucide-react'

interface OverrideManagerModalProps {
  semesterId: number
  overrides: readonly ScheduleOverride[]
  onClose: () => void
  onChanged: () => Promise<void>
}

export function OverrideManagerModal({
  semesterId,
  overrides,
  onClose,
  onChanged,
}: OverrideManagerModalProps) {
  const [mode, setMode] = useState<'HOLIDAY_OFF' | 'MAKEUP_DAY'>('HOLIDAY_OFF')
  const [sourceDate, setSourceDate] = useState(formatLocalIsoDate())
  const [mappedDate, setMappedDate] = useState(formatLocalIsoDate())
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault()
    const api = window.scheduleApi
    if (!api) return
    setSaving(true)
    try {
      await api.createOverride({
        semesterId,
        type: mode,
        sourceDate,
        mappedDate: mode === 'MAKEUP_DAY' ? mappedDate : null,
        reason: reason.trim() || (mode === 'HOLIDAY_OFF' ? '节假日放假' : '调休补课'),
      })
      setReason('')
      await onChanged()
    } finally {
      setSaving(false)
    }
  }

  const formatOverrideSummary = (item: ScheduleOverride): string => {
    switch (item.type) {
      case 'HOLIDAY_OFF':
        return `放假停课 · ${item.sourceDate ?? '-'}`
      case 'MAKEUP_DAY':
        return `调休补课 · ${item.sourceDate ?? '-'} 按 ${item.mappedDate ?? '-'} 上课`
      case 'CANCEL_COURSE':
        return `第${item.targetWeek ?? '-'}周单次停课（课程 #${item.targetCourseId ?? '-'}）`
      case 'RESCHEDULE_COURSE':
        return `第${item.targetWeek ?? '-'}周临时换教室：${item.overrideLocation ?? '-'}`
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <CalendarSync className="h-4 w-4 text-blue-600" />
            <h2 className="text-base font-semibold">节假日放假与调休补课管理</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <form
            onSubmit={(e) => void handleAdd(e)}
            className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40"
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('HOLIDAY_OFF')}
                className={`rounded-lg py-1.5 text-xs font-medium ${
                  mode === 'HOLIDAY_OFF'
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                全天放假停课
              </button>
              <button
                type="button"
                onClick={() => setMode('MAKEUP_DAY')}
                className={`rounded-lg py-1.5 text-xs font-medium ${
                  mode === 'MAKEUP_DAY'
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                调休补课映射
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-500">
                  {mode === 'HOLIDAY_OFF' ? '放假日期' : '补课日期（实际当天）'}
                </label>
                <input
                  type="date"
                  value={sourceDate}
                  onChange={(e) => setSourceDate(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              {mode === 'MAKEUP_DAY' && (
                <div>
                  <label className="mb-1 block text-xs text-slate-500">套用哪一天的课表</label>
                  <input
                    type="date"
                    value={mappedDate}
                    onChange={(e) => setMappedDate(e.target.value)}
                    required
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              )}
            </div>

            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={mode === 'HOLIDAY_OFF' ? '备注：如国庆节放假' : '备注：如周日补周三课程'}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
            />

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-lg py-2 text-xs font-medium text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {saving ? '添加中...' : mode === 'HOLIDAY_OFF' ? '添加放假规则' : '添加调休补课规则'}
            </button>
          </form>

          <div>
            <div className="mb-2 text-xs font-medium text-slate-500">
              当前学期已生效规则（{overrides.length} 条，同步作用于周课表、今日视图与桌面挂件）
            </div>
            {overrides.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-800">
                暂无调休或临时调整规则
              </div>
            ) : (
              <div className="space-y-2">
                {overrides.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800"
                  >
                    <div>
                      <div className="font-medium text-slate-800 dark:text-slate-100">
                        {formatOverrideSummary(item)}
                      </div>
                      {item.reason && <div className="mt-0.5 text-slate-500">{item.reason}</div>}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await window.scheduleApi?.deleteOverride(item.id)
                        await onChanged()
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
