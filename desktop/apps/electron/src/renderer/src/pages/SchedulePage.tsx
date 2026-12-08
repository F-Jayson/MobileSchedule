import { useEffect, useMemo, useState } from 'react'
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
  X,
} from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'
import { WeekGrid } from '../components/schedule/WeekGrid'
import { CourseFormModal, type CourseFormMode } from '../components/schedule/CourseFormModal'
import { CourseDetailModal } from '../components/schedule/CourseDetailModal'
import { OverrideManagerModal } from '../components/schedule/OverrideManagerModal'
import { exportWeekScheduleToPng } from '../utils/schedulePngExport'
import { useHiddenCourses } from '../utils/hiddenCourses'

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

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
  const [showHiddenPanel, setShowHiddenPanel] = useState(false)
  const [icsMessage, setIcsMessage] = useState<string | null>(null)

  const semesterId = activeWeek?.semester.id ?? null
  const { hiddenCourseIdSet, hideCourse, unhideCourse, unhideAll, pruneCourses } =
    useHiddenCourses(semesterId)

  // 自动忽略已不存在的 courseId，避免出现幽灵计数
  const allArrangements = activeWeek?.schedule.allArrangements
  useEffect(() => {
    if (!allArrangements) return
    pruneCourses(allArrangements.map((course) => course.id))
  }, [allArrangements, pruneCourses])

  // 隐藏课程明细（用于「已隐藏 N 门」浮层展示名称、星期节次与教室）
  const hiddenCourses = useMemo(() => {
    if (!activeWeek || hiddenCourseIdSet.size === 0) return []
    return activeWeek.schedule.allArrangements
      .filter((course) => hiddenCourseIdSet.has(course.id))
      .sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek ||
          a.startSection - b.startSection ||
          a.endSection - b.endSection ||
          a.id - b.id,
      )
  }, [activeWeek, hiddenCourseIdSet])

  // 学期切换或数据变化后，若已无隐藏项则自动收起浮层
  useEffect(() => {
    if (hiddenCourses.length === 0) setShowHiddenPanel(false)
  }, [hiddenCourses.length])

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
  const hiddenCount = hiddenCourses.length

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

          {/* 已隐藏课程管理入口：仅在当前学期存在隐藏课程时出现 */}
          {hiddenCount > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowHiddenPanel((v) => !v)}
                title="查看并恢复被隐藏的课程"
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  showHiddenPanel
                    ? 'border-amber-400 bg-amber-100 text-amber-800 dark:border-amber-600 dark:bg-amber-900/60 dark:text-amber-200'
                    : 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                }`}
              >
                <EyeOff className="h-3.5 w-3.5" />
                已隐藏 {hiddenCount} 门
              </button>

              {showHiddenPanel && (
                <>
                  {/* 点击遮罩关闭浮层 */}
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowHiddenPanel(false)}
                  />
                  <div className="fixed right-4 top-20 z-50 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-slate-800">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        已隐藏课程（{hiddenCount}）
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowHiddenPanel(false)}
                        className="rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="max-h-72 space-y-1.5 overflow-y-auto p-2">
                      {hiddenCourses.map((course) => (
                        <div
                          key={course.id}
                          className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-800/50"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {course.name}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {WEEKDAY_NAMES[course.dayOfWeek] ?? '未知'} 第
                              {course.startSection}-{course.endSection} 节
                              {course.location ? ` · ${course.location}` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => unhideCourse(course.id)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-1.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                          >
                            <Eye className="h-3 w-3" />
                            恢复显示
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="border-t border-slate-200 p-2 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => {
                          unhideAll()
                          setShowHiddenPanel(false)
                        }}
                        className="w-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                      >
                        全部恢复
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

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
              try {
                const ics = await window.scheduleApi?.generateSemesterIcs(
                  activeWeek.semester.id,
                  15,
                )
                if (!ics) return
                setIcsMessage(null)
                const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
                const url = URL.createObjectURL(blob)
                const link = document.createElement('a')
                link.href = url
                link.download = `fjnu-schedule-${activeWeek.semester.displayName.replace(/[\\\\/:*?\"<>|\s]/g, '_')}.ics`
                link.click()
                URL.revokeObjectURL(url)
              } catch (error) {
                const raw = error instanceof Error ? error.message : String(error)
                setIcsMessage(raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
              }
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            title="导出标准 .ics 日历（含调休规则与课前提醒）"
          >
            <Download className="h-3.5 w-3.5" />
            ICS
          </button>
          {icsMessage ? (
            <span className="text-xs text-rose-600 dark:text-rose-400" role="alert">
              {icsMessage}
            </span>
          ) : null}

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
          hiddenCourseIds={hiddenCourseIdSet}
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
          isHidden={hiddenCourseIdSet.has(selectedCourse.id)}
          onToggleHidden={(course) => {
            if (hiddenCourseIdSet.has(course.id)) {
              unhideCourse(course.id)
            } else {
              hideCourse(course.id)
            }
          }}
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
