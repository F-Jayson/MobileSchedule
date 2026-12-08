import { useEffect, useState } from 'react'
import {
  formatWeekInterval,
  sectionEndTime,
  sectionStartTime,
  type CourseArrangement,
  type CourseNote,
  type CourseTask,
  type CourseTaskType,
  type SemesterConfig,
} from '@fjnu-schedule/core'
import {
  CalendarOff,
  CheckCircle2,
  Circle,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  MapPin,
  Plus,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { COURSE_COLOR_PALETTE, resolveCourseColor } from '../../constants/courseColors'

interface CourseDetailModalProps {
  course: CourseArrangement
  config: SemesterConfig
  currentWeek: number
  notes: readonly CourseNote[]
  /** 该条排课当前是否已被用户隐藏 */
  isHidden?: boolean
  /** 切换该条排课的隐藏状态；提供后底部操作区显示「隐藏此课程 / 取消隐藏」按钮 */
  onToggleHidden?: (course: CourseArrangement) => void
  onClose: () => void
  onEdit: (course: CourseArrangement) => void
  onCopy: (course: CourseArrangement) => void
  onMutated: () => Promise<void>
}

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function CourseDetailModal({
  course,
  config,
  currentWeek,
  notes,
  isHidden = false,
  onToggleHidden,
  onClose,
  onEdit,
  onCopy,
  onMutated,
}: CourseDetailModalProps) {
  const existingNote = notes.find((n) => n.courseName.trim() === course.name.trim())
  const currentColor = resolveCourseColor(course.name, notes)

  const [noteText, setNoteText] = useState(existingNote?.noteText ?? '')
  const [selectedColor, setSelectedColor] = useState<number>(currentColor.index)
  const [tasks, setTasks] = useState<CourseTask[]>([])
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskType, setNewTaskType] = useState<CourseTaskType>('HOMEWORK')
  const [relocateInput, setRelocateInput] = useState('')
  const [showRelocate, setShowRelocate] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const loadTasks = async () => {
    const api = window.scheduleApi
    if (!api) return
    const all = await api.listCourseTasks(course.semesterId, false)
    setTasks(all.filter((t) => t.courseId === course.id))
  }

  useEffect(() => {
    void loadTasks()
  }, [course.id, course.semesterId])

  const startTime = sectionStartTime(config, course.startSection)
  const endTime = sectionEndTime(config, course.endSection)

  const handleSaveNoteAndColor = async (colorIdx = selectedColor) => {
    const api = window.scheduleApi
    if (!api) return
    await api.saveCourseNote(course.semesterId, course.name, noteText, colorIdx)
    setSelectedColor(colorIdx)
    setStatusMessage('已保存课程备注与配色')
    await onMutated()
  }

  const handleAddTask = async () => {
    const api = window.scheduleApi
    if (!api || !newTaskTitle.trim()) return
    await api.createCourseTask({
      courseId: course.id,
      title: newTaskTitle.trim(),
      deadlineEpochMillis: Date.now() + 3 * 24 * 60 * 60 * 1000,
      type: newTaskType,
    })
    setNewTaskTitle('')
    await loadTasks()
    await onMutated()
  }

  const handleCancelThisWeek = async () => {
    const api = window.scheduleApi
    if (!api) return
    await api.createOverride({
      semesterId: course.semesterId,
      type: 'CANCEL_COURSE',
      targetCourseId: course.id,
      targetWeek: currentWeek,
      reason: `第${currentWeek}周临时停课`,
    })
    await onMutated()
    onClose()
  }

  const handleRelocateThisWeek = async () => {
    const api = window.scheduleApi
    if (!api || !relocateInput.trim()) return
    await api.createOverride({
      semesterId: course.semesterId,
      type: 'RESCHEDULE_COURSE',
      targetCourseId: course.id,
      targetWeek: currentWeek,
      overrideLocation: relocateInput.trim(),
      reason: `第${currentWeek}周临时换教室`,
    })
    await onMutated()
    onClose()
  }

  const handleDeleteCourse = async () => {
    const api = window.scheduleApi
    if (!api) return
    await api.deleteCourse(course.id)
    await onMutated()
    onClose()
  }

  /** 仅隐藏/恢复本地视图中的该条排课（不删数据），隐藏后课表立刻重排 */
  const handleToggleHidden = () => {
    if (!onToggleHidden) return
    onToggleHidden(course)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold">{course.name}</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {WEEKDAY_NAMES[course.dayOfWeek]} 第{course.startSection}-{course.endSection}节
              {startTime && endTime ? ` (${startTime} - ${endTime})` : ''} ·{' '}
              {formatWeekInterval(course.weeks)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {statusMessage && (
            <div className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              {statusMessage}
            </div>
          )}

          {isHidden && (
            <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
              该课程已在当前视图中隐藏，课表不显示此条排课（数据未删除）。
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            <div className="flex items-center gap-2">
              <MapPin className="h-3.5 w-3.5 text-slate-400" />
              <span>地点：{course.location || '未填写'}</span>
            </div>
            <div className="flex items-center gap-2">
              <User className="h-3.5 w-3.5 text-slate-400" />
              <span>教师：{course.teacher || '未填写'}</span>
            </div>
          </div>

          {/* 课程配色（唯一数据源：course_notes） */}
          <div>
            <div className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              卡片配色（同名课程同步生效）
            </div>
            <div className="flex flex-wrap gap-2">
              {COURSE_COLOR_PALETTE.map((item) => (
                <button
                  key={item.index}
                  type="button"
                  title={item.label}
                  onClick={() => void handleSaveNoteAndColor(item.index)}
                  className={`h-6 w-6 rounded-full transition-transform ${
                    selectedColor === item.index ? 'scale-115 ring-2 ring-slate-500 ring-offset-2' : ''
                  }`}
                  style={{ backgroundColor: item.swatch }}
                />
              ))}
            </div>
          </div>

          {/* 课程备注 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">课程备注</span>
              <button
                type="button"
                onClick={() => void handleSaveNoteAndColor()}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                保存备注
              </button>
            </div>
            <textarea
              rows={2}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="记录教材版本、考核方式、签到要求..."
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          {/* 本周临时调整（非破坏调休） */}
          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              第 {currentWeek} 周临时调整（不破坏原课表）
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCancelThisWeek()}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <CalendarOff className="h-3.5 w-3.5" />
                仅本周停课
              </button>
              <button
                type="button"
                onClick={() => setShowRelocate((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <MapPin className="h-3.5 w-3.5" />
                仅本周换教室
              </button>
            </div>
            {showRelocate && (
              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={relocateInput}
                  onChange={(e) => setRelocateInput(e.target.value)}
                  placeholder="输入本周临时教室，如：明德楼302"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
                <button
                  type="button"
                  onClick={() => void handleRelocateThisWeek()}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white"
                >
                  应用
                </button>
              </div>
            )}
          </div>

          {/* 本课程待办 */}
          <div>
            <div className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              课程待办（{tasks.filter((t) => !t.isCompleted).length} 项未完成）
            </div>
            <div className="mb-2 flex gap-2">
              <select
                value={newTaskType}
                onChange={(e) => setNewTaskType(e.target.value as CourseTaskType)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="HOMEWORK">作业</option>
                <option value="EXAM">考试</option>
                <option value="EXPERIMENT">实验</option>
                <option value="CUSTOM">其他</option>
              </select>
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="快速添加待办..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void handleAddTask()}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900"
              >
                <Plus className="h-3.5 w-3.5" />
                添加
              </button>
            </div>
            <div className="space-y-1.5">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-800/50"
                >
                  <button
                    type="button"
                    onClick={async () => {
                      await window.scheduleApi?.toggleCourseTask(task.id, !task.isCompleted)
                      await loadTasks()
                      await onMutated()
                    }}
                    className="flex items-center gap-2 text-left"
                  >
                    {task.isCompleted ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-400" />
                    )}
                    <span className={task.isCompleted ? 'text-slate-400 line-through' : ''}>
                      {task.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await window.scheduleApi?.deleteCourseTask(task.id)
                      await loadTasks()
                      await onMutated()
                    }}
                    className="text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleDeleteCourse()}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除课程
            </button>
            {onToggleHidden && (
              <button
                type="button"
                onClick={handleToggleHidden}
                title={isHidden ? '恢复显示该条排课' : '在课表中隐藏该条排课（不删除数据）'}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  isHidden
                    ? 'text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {isHidden ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
                {isHidden ? '取消隐藏' : '隐藏此课程'}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onCopy(course)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5" />
              复制时段
            </button>
            <button
              type="button"
              onClick={() => onEdit(course)}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Edit3 className="h-3.5 w-3.5" />
              编辑课程
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
