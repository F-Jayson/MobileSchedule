import { useEffect, useState } from 'react'
import type { CampusTask, CourseArrangement, CourseTask, CourseTaskType } from '@fjnu-schedule/core'
import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'

const TYPE_LABELS: Record<CourseTaskType, string> = {
  HOMEWORK: '作业',
  EXAM: '考试',
  EXPERIMENT: '实验',
  CUSTOM: '待办',
}

export function TasksPage() {
  const { activeWeek, refreshAll } = useScheduleStore()
  const semesterId = activeWeek?.semester.id ?? null

  const [courseTasks, setCourseTasks] = useState<CourseTask[]>([])
  const [campusTasks, setCampusTasks] = useState<CampusTask[]>([])
  const [courses, setCourses] = useState<CourseArrangement[]>([])
  const [filter, setFilter] = useState<'ALL' | 'UNFINISHED' | 'COMPLETED'>('UNFINISHED')

  const [title, setTitle] = useState('')
  const [type, setType] = useState<CourseTaskType>('HOMEWORK')
  const [targetCourseId, setTargetCourseId] = useState<string>('CAMPUS')
  const [deadlineDate, setDeadlineDate] = useState(() => {
    const d = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })

  const loadAll = async () => {
    const api = window.scheduleApi
    if (!api || !semesterId) return
    const [ct, camp, list] = await Promise.all([
      api.listCourseTasks(semesterId, false),
      api.listCampusTasks(semesterId),
      api.listSemesterCourses(semesterId),
    ])
    setCourseTasks(ct)
    setCampusTasks(camp)
    setCourses(list)
  }

  useEffect(() => {
    void loadAll()
  }, [semesterId, activeWeek])

  if (!semesterId) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
        请先创建并激活一个学期以管理课程作业与校园待办。
      </div>
    )
  }

  const courseNameMap = new Map(courses.map((c) => [c.id, c.name]))

  const combined = [
    ...courseTasks.map((t) => ({
      key: `course-${t.id}`,
      id: t.id,
      kind: 'course' as const,
      title: t.title,
      badge: courseNameMap.get(t.courseId) ?? `课程 #${t.courseId}`,
      type: t.type,
      deadline: t.deadlineEpochMillis,
      isCompleted: t.isCompleted,
    })),
    ...campusTasks.map((t) => ({
      key: `campus-${t.id}`,
      id: t.id,
      kind: 'campus' as const,
      title: t.title,
      badge: '校园待办',
      type: t.type,
      deadline: t.deadlineEpochMillis,
      isCompleted: t.isCompleted,
    })),
  ]
    .filter((item) => {
      if (filter === 'UNFINISHED') return !item.isCompleted
      if (filter === 'COMPLETED') return item.isCompleted
      return true
    })
    .sort((a, b) => Number(a.isCompleted) - Number(b.isCompleted) || a.deadline - b.deadline)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    const api = window.scheduleApi
    if (!api || !title.trim()) return
    const deadlineEpochMillis = new Date(`${deadlineDate}T23:59:00`).getTime()
    if (targetCourseId === 'CAMPUS') {
      await api.createCampusTask({
        semesterId,
        title: title.trim(),
        deadlineEpochMillis,
        type,
      })
    } else {
      await api.createCourseTask({
        courseId: Number(targetCourseId),
        title: title.trim(),
        deadlineEpochMillis,
        type,
      })
    }
    setTitle('')
    await loadAll()
    await refreshAll()
  }

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-5 overflow-y-auto p-6">
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs md:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="输入新待办（如：提交软件工程实验报告 / 四六级缴费）"
          required
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs md:col-span-5 dark:border-slate-700 dark:bg-slate-800"
        />
        <select
          value={targetCourseId}
          onChange={(e) => setTargetCourseId(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs md:col-span-3 dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="CAMPUS">校园通用待办</option>
          {courses.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as CourseTaskType)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs md:col-span-2 dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="HOMEWORK">作业</option>
          <option value="EXAM">考试</option>
          <option value="EXPERIMENT">实验</option>
          <option value="CUSTOM">待办</option>
        </select>
        <input
          type="date"
          value={deadlineDate}
          onChange={(e) => setDeadlineDate(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs md:col-span-2 dark:border-slate-700 dark:bg-slate-800"
        />
        <div className="flex justify-end md:col-span-12">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium text-white"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            添加待办
          </button>
        </div>
      </form>

      <div className="flex items-center gap-2">
        {(['UNFINISHED', 'ALL', 'COMPLETED'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              filter === tab
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {tab === 'UNFINISHED' ? '进行中' : tab === 'ALL' ? '全部' : '已完成'}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-400">共 {combined.length} 条</span>
      </div>

      {combined.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 py-14 text-center text-xs text-slate-400 dark:border-slate-800">
          当前筛选下暂无待办事项
        </div>
      ) : (
        <div className="space-y-2.5">
          {combined.map((item) => {
            const overdue = !item.isCompleted && item.deadline < Date.now()
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-2xs dark:border-slate-800 dark:bg-slate-900"
              >
                <button
                  type="button"
                  onClick={async () => {
                    if (item.kind === 'course') {
                      await window.scheduleApi?.toggleCourseTask(item.id, !item.isCompleted)
                    } else {
                      await window.scheduleApi?.toggleCampusTask(item.id, !item.isCompleted)
                    }
                    await loadAll()
                    await refreshAll()
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {item.isCompleted ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                  <div className="min-w-0">
                    <div
                      className={`truncate text-sm font-medium ${
                        item.isCompleted ? 'text-slate-400 line-through' : ''
                      }`}
                    >
                      {item.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">
                        {TYPE_LABELS[item.type]}
                      </span>
                      <span>{item.badge}</span>
                      <span className={overdue ? 'font-medium text-rose-600' : ''}>
                        截止：{new Date(item.deadline).toLocaleDateString()}
                        {overdue ? '（已逾期）' : ''}
                      </span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (item.kind === 'course') {
                      await window.scheduleApi?.deleteCourseTask(item.id)
                    } else {
                      await window.scheduleApi?.deleteCampusTask(item.id)
                    }
                    await loadAll()
                    await refreshAll()
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
