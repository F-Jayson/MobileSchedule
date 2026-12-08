import { useMemo, useRef, useState } from 'react'
import {
  computeCommonFreeSlots,
  parseSemesterBackup,
  type CompareParticipant,
} from '@fjnu-schedule/core'
import { Trash2, Upload, Users } from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function ComparePage() {
  const { activeWeek } = useScheduleStore()
  const [week, setWeek] = useState(activeWeek?.schedule.week ?? 1)
  const [extraParticipants, setExtraParticipants] = useState<CompareParticipant[]>([])
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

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

  const result = useMemo(
    () =>
      computeCommonFreeSlots(
        participants,
        week,
        activeWeek?.semester.config?.totalSections ?? 12,
      ),
    [activeWeek?.semester.config?.totalSections, participants, week],
  )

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
          name: label,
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
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <Users className="h-5 w-5 text-blue-600" />
          <div>
            <div className="text-sm font-semibold">多人共同空闲时间对比</div>
            <div className="text-xs text-slate-500">
              导入同学的 JSON 课表备份，一键高亮全员无课的绿色共同空闲时段
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-500">对比周次</label>
          <input
            type="number"
            min={1}
            max={25}
            value={week}
            onChange={(e) => setWeek(Number(e.target.value))}
            className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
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
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            添加同学课表 JSON
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {participants.map((p) => (
          <span
            key={p.id}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
          >
            <span>{p.name}</span>
            {p.id !== 'self' && (
              <button
                type="button"
                onClick={() => setExtraParticipants((prev) => prev.filter((item) => item.id !== p.id))}
                className="text-slate-400 hover:text-rose-500"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
      </div>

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
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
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
    </div>
  )
}
