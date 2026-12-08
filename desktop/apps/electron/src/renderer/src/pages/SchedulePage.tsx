import { useState } from 'react'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  FJNU_DEFAULT_TOTAL_SECTIONS,
  FJNU_DEFAULT_TOTAL_WEEKS,
  type CourseArrangement,
} from '@fjnu-schedule/core'
import {
  CalendarPlus,
  CalendarSync,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  ImageDown,
  Plus,
  RotateCcw,
} from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'
import { WeekGrid } from '../components/schedule/WeekGrid'
import { CourseFormModal, type CourseFormMode } from '../components/schedule/CourseFormModal'
import { CourseDetailModal } from '../components/schedule/CourseDetailModal'
import { OverrideManagerModal } from '../components/schedule/OverrideManagerModal'
import { exportWeekScheduleToPng } from '../utils/schedulePngExport'

export function SchedulePage() {
  const {
    activeWeek,
    showWeekend,
    showNonCurrentWeek,
    refreshAll,
    selectWeek,
    returnToCurrentWeek,
    toggleShowWeekend,
    toggleShowNonCurrentWeek,
  } = useScheduleStore()

  const [selectedCourse, setSelectedCourse] = useState<CourseArrangement | null>(null)
  const [formMode, setFormMode] = useState<CourseFormMode | null>(null)
  const [showOverrideModal, setShowOverrideModal] = useState(false)
  const [creatingDefault, setCreatingDefault] = useState(false)

  const handleQuickCreateSemester = async () => {
    const api = window.scheduleApi
    if (!api) return
    setCreatingDefault(true)
    try {
      await api.createSemester({
        displayName: '2026-2027 学年第 1 学期',
        firstWeekMonday: '2026-09-07',
        totalWeeks: FJNU_DEFAULT_TOTAL_WEEKS,
        totalSections: FJNU_DEFAULT_TOTAL_SECTIONS,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
      })
      await refreshAll(1)
    } finally {
      setCreatingDefault(false)
    }
  }

  if (!activeWeek || !activeWeek.semester.config) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <CalendarPlus className="mx-auto mb-3 h-10 w-10 text-blue-600" />
          <h2 className="text-lg font-semibold">欢迎使用福建师范大学课程表</h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            尚未配置激活学期。你可以一键创建预置福建师大 12 节标准作息的新学期，随后手动添加课程或通过正方教务系统导入课表。
          </p>
          <button
            type="button"
            disabled={creatingDefault}
            onClick={() => void handleQuickCreateSemester()}
            className="mt-5 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium text-white shadow-xs"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Plus className="h-4 w-4" />
            {creatingDefault ? '正在创建...' : '一键创建福建师大默认学期'}
          </button>
        </div>
      </div>
    )
  }

  const config = activeWeek.semester.config
  const currentWeek = activeWeek.schedule.week
  const isAtRealCurrentWeek =
    activeWeek.currentPosition.kind === 'in_semester' &&
    activeWeek.currentPosition.week === currentWeek

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden p-4">
      {/* 顶部周次与工具条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            {activeWeek.semester.displayName}
          </span>

          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              disabled={currentWeek <= 1}
              onClick={() => void selectWeek(currentWeek - 1)}
              className="p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              title="上一周"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <select
              value={currentWeek}
              onChange={(e) => void selectWeek(Number(e.target.value))}
              className="bg-transparent px-2 py-1 text-xs font-semibold outline-none"
            >
              {Array.from({ length: config.totalWeeks }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w} className="dark:bg-slate-900">
                  第 {w} 周
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={currentWeek >= config.totalWeeks}
              onClick={() => void selectWeek(currentWeek + 1)}
              className="p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
              title="下一周"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {!isAtRealCurrentWeek && (
            <button
              type="button"
              onClick={() => void returnToCurrentWeek()}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              回本周
            </button>
          )}

          <span className="hidden text-xs text-slate-400 xl:inline">
            {activeWeek.schedule.monday} ~ {activeWeek.schedule.sunday}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleShowNonCurrentWeek}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showNonCurrentWeek
                ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {showNonCurrentWeek ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            非本周
          </button>

          <button
            type="button"
            onClick={toggleShowWeekend}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showWeekend
                ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {showWeekend ? '含周末' : '仅工作日'}
          </button>

          <button
            type="button"
            onClick={() => setShowOverrideModal(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <CalendarSync className="h-3.5 w-3.5" />
            调休 ({activeWeek.overrides.length})
          </button>

          <button
            type="button"
            onClick={() => exportWeekScheduleToPng(activeWeek, showWeekend)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            title="导出当前周课表高清图片"
          >
            <ImageDown className="h-3.5 w-3.5" />
            PNG
          </button>

          <button
            type="button"
            onClick={async () => {
              const ics = await window.scheduleApi?.generateSemesterIcs(activeWeek.semester.id, 15)
              if (!ics) return
              const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              const link = document.createElement('a')
              link.href = url
              link.download = `fjnu-schedule-${activeWeek.semester.displayName.replace(/[\\/:*?"<>|\s]/g, '_')}.ics`
              link.click()
              URL.revokeObjectURL(url)
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            title="导出标准 .ics 日历（含调休规则与课前提醒）"
          >
            <Download className="h-3.5 w-3.5" />
            ICS
          </button>

          <button
            type="button"
            onClick={() =>
              setFormMode({
                kind: 'create',
                semesterId: activeWeek.semester.id,
                defaultDay: 1,
                defaultSection: 1,
                defaultWeek: currentWeek,
              })
            }
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white shadow-xs"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            添加课程
          </button>
        </div>
      </div>

      {/* 周课表核心网格 */}
      <div className="min-h-0 flex-1">
        <WeekGrid
          bundle={activeWeek}
          showWeekend={showWeekend}
          showNonCurrentWeek={showNonCurrentWeek}
          onSelectCourse={(course) => setSelectedCourse(course)}
          onCreateAtCell={(dayOfWeek, startSection) =>
            setFormMode({
              kind: 'create',
              semesterId: activeWeek.semester.id,
              defaultDay: dayOfWeek,
              defaultSection: startSection,
              defaultWeek: currentWeek,
            })
          }
        />
      </div>

      {selectedCourse && (
        <CourseDetailModal
          course={selectedCourse}
          config={config}
          currentWeek={currentWeek}
          notes={activeWeek.courseNotes}
          onClose={() => setSelectedCourse(null)}
          onEdit={(course) => {
            setSelectedCourse(null)
            setFormMode({ kind: 'edit', course })
          }}
          onCopy={(course) => {
            setSelectedCourse(null)
            setFormMode({ kind: 'copy', course })
          }}
          onMutated={() => refreshAll(currentWeek)}
        />
      )}

      {formMode && (
        <CourseFormModal
          mode={formMode}
          config={config}
          onClose={() => setFormMode(null)}
          onSaved={() => refreshAll(currentWeek)}
        />
      )}

      {showOverrideModal && (
        <OverrideManagerModal
          semesterId={activeWeek.semester.id}
          overrides={activeWeek.overrides}
          onClose={() => setShowOverrideModal(false)}
          onChanged={() => refreshAll(currentWeek)}
        />
      )}
    </div>
  )
}
