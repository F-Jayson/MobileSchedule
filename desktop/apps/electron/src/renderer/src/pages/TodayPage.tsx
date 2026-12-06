import { useState } from 'react'
import type { CourseArrangement } from '@fjnu-schedule/core'
import { CalendarCheck2, Clock, Coffee, MapPin, Sparkles, User } from 'lucide-react'
import { useScheduleStore } from '../stores/scheduleStore'
import { resolveCourseColor } from '../constants/courseColors'
import { CourseDetailModal } from '../components/schedule/CourseDetailModal'
import { CourseFormModal, type CourseFormMode } from '../components/schedule/CourseFormModal'

const WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function TodayPage() {
  const { todaySchedule, activeWeek, refreshAll } = useScheduleStore()
  const [selectedCourse, setSelectedCourse] = useState<CourseArrangement | null>(null)
  const [formMode, setFormMode] = useState<CourseFormMode | null>(null)

  if (todaySchedule.kind === 'no_active_semester' || todaySchedule.kind === 'config_required') {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
        请先在「周课表」或「设置中心」创建并配置激活学期。
      </div>
    )
  }

  if (todaySchedule.kind === 'before_semester') {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <Sparkles className="mx-auto mb-3 h-9 w-9 text-blue-600" />
          <h2 className="text-lg font-semibold">距离开学还有 {todaySchedule.daysUntilStart} 天</h2>
          <p className="mt-1.5 text-xs text-slate-500">
            {todaySchedule.semester.displayName} · 今日 {todaySchedule.date}
          </p>
        </div>
      </div>
    )
  }

  if (todaySchedule.kind === 'after_semester') {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <Coffee className="mx-auto mb-3 h-9 w-9 text-emerald-500" />
          <h2 className="text-lg font-semibold">本学期已结课，假期愉快！</h2>
          <p className="mt-1.5 text-xs text-slate-500">
            {todaySchedule.semester.displayName} · {todaySchedule.date}
          </p>
        </div>
      </div>
    )
  }

  const config = todaySchedule.semester.config!
  const notes = activeWeek?.courseNotes ?? []
  const ongoing = todaySchedule.courses.find((c) => c.status === 'CURRENT')
  const nextUp = todaySchedule.courses.find((c) => c.isNext)
  const remainingCount = todaySchedule.courses.filter((c) => c.status !== 'PAST').length

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col gap-5 overflow-y-auto p-6">
      {/* 今日状态横幅 */}
      <div
        className="rounded-2xl p-5 text-white shadow-sm"
        style={{ backgroundColor: 'var(--brand-primary)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs opacity-85">
              {todaySchedule.semester.displayName} · 第 {todaySchedule.currentWeek} 周 ·{' '}
              {todaySchedule.date} {WEEKDAY_NAMES[todaySchedule.dayOfWeek]}
            </div>
            <h2 className="mt-1 text-xl font-bold">
              {ongoing
                ? `正在上课：${ongoing.arrangement.name}`
                : nextUp
                  ? `下一节：${nextUp.arrangement.name}`
                  : todaySchedule.courses.length === 0
                    ? '今天全天无课，自由安排学习吧'
                    : '今日课程已全部完成'}
            </h2>
            {ongoing && (
              <p className="mt-1 text-xs opacity-90">
                {ongoing.startTime} - {ongoing.endTime} · {ongoing.arrangement.location || '地点待定'}
              </p>
            )}
            {!ongoing && nextUp && (
              <p className="mt-1 text-xs opacity-90">
                {nextUp.startTime} 开始 · 第{nextUp.arrangement.startSection}-{nextUp.arrangement.endSection}节 ·{' '}
                {nextUp.arrangement.location || '地点待定'}
              </p>
            )}
          </div>
          <div className="rounded-xl bg-white/15 px-4 py-2.5 text-right backdrop-blur-xs">
            <div className="text-2xl font-bold leading-none">{remainingCount}</div>
            <div className="mt-1 text-[11px] opacity-90">今日剩余课程</div>
          </div>
        </div>
      </div>

      {/* 今日课程时间轴 */}
      {todaySchedule.courses.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white/60 py-14 text-center dark:border-slate-800 dark:bg-slate-900/50">
          <CalendarCheck2 className="mb-2 h-8 w-8 text-slate-400" />
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300">今日暂无课程安排</div>
          <p className="mt-1 text-xs text-slate-400">（若设置了节假日放假或单周停课，已自动同步过滤）</p>
        </div>
      ) : (
        <div className="space-y-3">
          {todaySchedule.courses.map((item) => {
            const color = resolveCourseColor(item.arrangement.name, notes)
            const isPast = item.status === 'PAST'
            const isCurrent = item.status === 'CURRENT'
            return (
              <button
                key={item.arrangement.id}
                type="button"
                onClick={() => setSelectedCourse(item.arrangement)}
                className={`flex w-full items-center justify-between gap-4 rounded-2xl border p-4 text-left transition hover:shadow-md ${
                  isPast
                    ? 'border-slate-200 bg-slate-100/70 opacity-65 dark:border-slate-800 dark:bg-slate-900/50'
                    : color.cardClass
                }`}
              >
                <div className="flex items-center gap-4">
                  <div className="w-24 shrink-0 border-r border-current/15 pr-3 text-center">
                    <div className="font-mono text-sm font-bold">{item.startTime ?? '--:--'}</div>
                    <div className="font-mono text-[11px] opacity-75">{item.endTime ?? '--:--'}</div>
                    <div className="mt-1 text-[10px] font-medium opacity-80">
                      第 {item.arrangement.startSection}-{item.arrangement.endSection} 节
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-semibold">{item.arrangement.name}</span>
                      {isCurrent && (
                        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                          上课中
                        </span>
                      )}
                      {item.isNext && (
                        <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                          下一节
                        </span>
                      )}
                      {isPast && (
                        <span className="rounded-full bg-slate-400 px-2 py-0.5 text-[10px] font-semibold text-white">
                          已结束
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs opacity-85">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {item.arrangement.location || '未指定地点'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3.5 w-3.5" />
                        {item.arrangement.teacher || '未指定教师'}
                      </span>
                    </div>
                  </div>
                </div>
                <Clock className="h-4 w-4 shrink-0 opacity-40" />
              </button>
            )
          })}
        </div>
      )}

      {selectedCourse && (
        <CourseDetailModal
          course={selectedCourse}
          config={config}
          currentWeek={todaySchedule.currentWeek}
          notes={notes}
          onClose={() => setSelectedCourse(null)}
          onEdit={(course) => {
            setSelectedCourse(null)
            setFormMode({ kind: 'edit', course })
          }}
          onCopy={(course) => {
            setSelectedCourse(null)
            setFormMode({ kind: 'copy', course })
          }}
          onMutated={() => refreshAll()}
        />
      )}

      {formMode && (
        <CourseFormModal
          mode={formMode}
          config={config}
          onClose={() => setFormMode(null)}
          onSaved={() => refreshAll()}
        />
      )}
    </div>
  )
}
