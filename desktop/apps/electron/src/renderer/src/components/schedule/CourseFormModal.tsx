import { useEffect, useState } from 'react'
import {
  formatWeekInterval,
  type ArrangementDraft,
  type CourseArrangement,
  type SemesterConfig,
} from '@fjnu-schedule/core'
import { AlertTriangle, X } from 'lucide-react'

export type CourseFormMode =
  | { kind: 'create'; semesterId: number; defaultDay: number; defaultSection: number; defaultWeek: number }
  | { kind: 'edit'; course: CourseArrangement }
  | { kind: 'copy'; course: CourseArrangement }

interface CourseFormModalProps {
  mode: CourseFormMode
  config: SemesterConfig
  onClose: () => void
  onSaved: () => Promise<void>
}

const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' },
]

export function CourseFormModal({ mode, config, onClose, onSaved }: CourseFormModalProps) {
  const semesterId = mode.kind === 'create' ? mode.semesterId : mode.course.semesterId
  const excludingId = mode.kind === 'edit' ? mode.course.id : null

  const [name, setName] = useState(mode.kind === 'create' ? '' : mode.course.name)
  const [teacher, setTeacher] = useState(mode.kind === 'create' ? '' : (mode.course.teacher ?? ''))
  const [location, setLocation] = useState(
    mode.kind === 'create' ? '' : (mode.course.location ?? ''),
  )
  const [dayOfWeek, setDayOfWeek] = useState(
    mode.kind === 'create' ? mode.defaultDay : mode.course.dayOfWeek,
  )
  const [startSection, setStartSection] = useState(
    mode.kind === 'create' ? mode.defaultSection : mode.course.startSection,
  )
  const [endSection, setEndSection] = useState(
    mode.kind === 'create'
      ? Math.min(config.totalSections, mode.defaultSection + 1)
      : mode.course.endSection,
  )
  const [weeks, setWeeks] = useState<number[]>(() => {
    if (mode.kind !== 'create') return [...mode.course.weeks]
    return Array.from({ length: Math.min(16, config.totalWeeks) }, (_, i) => i + 1)
  })

  const [conflicts, setConflicts] = useState<CourseArrangement[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const allWeeks = Array.from({ length: config.totalWeeks }, (_, i) => i + 1)

  // 实时异步冲突检测（严格等待结果，杜绝同步返回空列表缺陷）
  useEffect(() => {
    const api = window.scheduleApi
    if (!api || weeks.length === 0 || endSection < startSection) {
      setConflicts([])
      return
    }
    let cancelled = false
    const draft: ArrangementDraft = {
      name: name.trim() || '临时占位',
      teacher: teacher.trim() || null,
      location: location.trim() || null,
      dayOfWeek,
      startSection,
      endSection,
      weeks,
    }
    api
      .checkCourseConflicts(semesterId, draft, excludingId)
      .then((found) => {
        if (!cancelled) setConflicts(found)
      })
      .catch(() => {
        if (!cancelled) setConflicts([])
      })
    return () => {
      cancelled = true
    }
  }, [dayOfWeek, endSection, excludingId, location, name, semesterId, startSection, teacher, weeks])

  const toggleWeek = (w: number) => {
    setWeeks((prev) =>
      prev.includes(w) ? prev.filter((item) => item !== w) : [...prev, w].sort((a, b) => a - b),
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const api = window.scheduleApi
    if (!api) return
    if (!name.trim()) {
      setError('请输入课程名称')
      return
    }
    if (endSection < startSection) {
      setError('结束节次不能小于开始节次')
      return
    }
    if (weeks.length === 0) {
      setError('请至少选择一个上课周次')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const draft: ArrangementDraft = {
        name: name.trim(),
        teacher: teacher.trim() || null,
        location: location.trim() || null,
        dayOfWeek,
        startSection,
        endSection,
        weeks,
      }
      if (mode.kind === 'edit') {
        await api.updateCourse(mode.course.id, draft)
      } else {
        await api.createCourse(semesterId, draft)
      }
      await onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const title =
    mode.kind === 'create' ? '新建课程' : mode.kind === 'edit' ? '编辑课程' : '复制课程安排'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
              {error}
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <div className="font-semibold">检测到 {conflicts.length} 门时间冲突课程：</div>
                <div className="mt-0.5">
                  {conflicts
                    .map(
                      (c) =>
                        `${c.name}（第${c.startSection}-${c.endSection}节，${formatWeekInterval(c.weeks)}）`,
                    )
                    .join('；')}
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              课程名称 *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：软件工程导论"
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                任课教师
              </label>
              <input
                type="text"
                value={teacher}
                onChange={(e) => setTeacher(e.target.value)}
                placeholder="选填"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                上课教室
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="例如：笃行1-201"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                星期
              </label>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              >
                {WEEKDAYS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                开始节次
              </label>
              <select
                value={startSection}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setStartSection(next)
                  if (endSection < next) setEndSection(next)
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              >
                {Array.from({ length: config.totalSections }, (_, i) => i + 1).map((s) => (
                  <option key={s} value={s}>
                    第 {s} 节
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                结束节次
              </label>
              <select
                value={endSection}
                onChange={(e) => setEndSection(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
              >
                {Array.from({ length: config.totalSections }, (_, i) => i + 1)
                  .filter((s) => s >= startSection)
                  .map((s) => (
                    <option key={s} value={s}>
                      第 {s} 节
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                上课周次（当前：{formatWeekInterval(weeks)}）
              </span>
              <div className="flex gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setWeeks(allWeeks)}
                  className="rounded border border-slate-200 px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => setWeeks(allWeeks.filter((w) => w % 2 === 1))}
                  className="rounded border border-slate-200 px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  单周
                </button>
                <button
                  type="button"
                  onClick={() => setWeeks(allWeeks.filter((w) => w % 2 === 0))}
                  className="rounded border border-slate-200 px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  双周
                </button>
                <button
                  type="button"
                  onClick={() => setWeeks([])}
                  className="rounded border border-slate-200 px-2 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  清空
                </button>
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
              {allWeeks.map((w) => {
                const selected = weeks.includes(w)
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => toggleWeek(w)}
                    className={`rounded-lg border py-1 text-xs font-medium transition ${
                      selected
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {w}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg px-4 py-2 text-xs font-medium text-white shadow-xs disabled:opacity-50"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {submitting ? '保存中...' : '保存课程'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
