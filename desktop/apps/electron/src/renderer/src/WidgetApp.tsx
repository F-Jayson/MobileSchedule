import { useEffect, useState } from 'react'
import type { WidgetScheduleData } from '@fjnu-schedule/core'
import { CalendarDays, MapPin, RefreshCw, X } from 'lucide-react'

export function WidgetApp() {
  const [data, setData] = useState<WidgetScheduleData | null>(null)
  const [showAll, setShowAll] = useState(false)

  const load = async (overrideShowAll?: boolean) => {
    const api = window.scheduleApi
    if (!api) return
    const prefs = await api.getDesktopPreferences()
    const nextShowAll = overrideShowAll ?? prefs.widgetShowAllCourses
    setShowAll(nextShowAll)
    const widget = await api.getWidgetSchedule(undefined, undefined, nextShowAll)
    setData(widget)
  }

  useEffect(() => {
    document.body.style.background = 'transparent'
    document.documentElement.style.background = 'transparent'
    void load()

    const unsubscribe = window.scheduleApi?.onScheduleChanged(() => {
      void load()
    })
    const timer = setInterval(() => void load(), 60_000)

    return () => {
      unsubscribe?.()
      clearInterval(timer)
    }
  }, [])

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white/90 text-slate-900 shadow-lg backdrop-blur-md dark:border-slate-700/80 dark:bg-slate-900/90 dark:text-slate-100">
      {/* 可拖拽顶栏 */}
      <div
        className="flex items-center justify-between border-b border-slate-200/70 px-3.5 py-2.5 dark:border-slate-800"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-blue-600" />
          <div>
            <div className="text-xs font-semibold leading-none">{data?.dateText ?? '桌面课表'}</div>
            <div className="mt-0.5 text-[10px] text-slate-500">{data?.weekText ?? '加载中...'}</div>
          </div>
        </div>
        <div
          className="flex items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => void load(showAll)}
            title="刷新挂件"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void window.scheduleApi?.toggleDesktopWidget()}
            title="隐藏挂件"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 挂件内容 */}
      <div className="flex-1 overflow-y-auto p-3 text-xs">
        {!data && <div className="py-8 text-center text-slate-400">正在同步课表...</div>}

        {data &&
          (data.kind === 'no_semester' ||
            data.kind === 'before_semester' ||
            data.kind === 'after_semester') && (
            <div className="py-8 text-center text-slate-500">{data.message}</div>
          )}

        {data && data.kind === 'all_completed' && (
          <div className="py-8 text-center">
            <div className="font-semibold text-slate-700 dark:text-slate-200">{data.message}</div>
            <div className="mt-1 text-[11px] text-slate-400">{data.hint}</div>
          </div>
        )}

        {data && (data.kind === 'today_courses' || data.kind === 'tomorrow_preview') && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>{data.subtitle}</span>
              {data.kind === 'tomorrow_preview' && <span>{data.statusNotice}</span>}
            </div>
            {(data.kind === 'today_courses' ? data.courses : data.tomorrowCourses).map((item) => (
              <div
                key={`${item.id}-${item.sectionText}`}
                className={`rounded-xl border px-3 py-2 ${
                  item.isOngoing
                    ? 'border-blue-400 bg-blue-50/90 dark:border-blue-700 dark:bg-blue-950/50'
                    : item.isFinished
                      ? 'border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-800/40'
                      : 'border-slate-200/80 bg-white/80 dark:border-slate-800 dark:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{item.title}</span>
                  <span className="shrink-0 font-mono text-[10px] text-slate-500">
                    {item.timeText}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1 truncate">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {item.location}
                  </span>
                  <span>{item.sectionText}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
