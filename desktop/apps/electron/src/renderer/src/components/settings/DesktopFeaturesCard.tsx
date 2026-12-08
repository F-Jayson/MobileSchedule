import { useEffect, useState } from 'react'
import { Bell, LayoutPanelTop } from 'lucide-react'
import type { DesktopPreferences } from '@fjnu-schedule/core'

export function DesktopFeaturesCard() {
  const [prefs, setPrefs] = useState<DesktopPreferences | null>(null)

  useEffect(() => {
    window.scheduleApi
      ?.getDesktopPreferences()
      .then((loaded) => setPrefs(loaded))
      .catch(() => setPrefs(null))
  }, [])

  const patchPrefs = async (patch: Partial<DesktopPreferences>) => {
    const updated = await window.scheduleApi?.updateDesktopPreferences(patch)
    if (updated) setPrefs(updated)
  }

  if (!prefs) return null

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-4 flex items-center gap-2">
        <LayoutPanelTop className="h-4 w-4 text-blue-600" />
        <h2 className="text-base font-semibold">桌面挂件、托盘与课前提醒</h2>
      </div>

      <div className="grid gap-4 text-xs md:grid-cols-2">
        {/* 提醒与托盘 */}
        <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
            <Bell className="h-3.5 w-3.5 text-amber-500" />
            提醒与系统托盘
          </div>

          <label className="flex items-center justify-between">
            <span>启用课前桌面系统通知（自动同步放假/停课规则）</span>
            <input
              type="checkbox"
              checked={prefs.reminderEnabled}
              onChange={(e) => void patchPrefs({ reminderEnabled: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between">
            <span>提前提醒分钟数</span>
            <select
              value={prefs.reminderAdvanceMinutes}
              onChange={(e) => void patchPrefs({ reminderAdvanceMinutes: Number(e.target.value) })}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
            >
              {[5, 10, 15, 20, 30, 45].map((m) => (
                <option key={m} value={m}>
                  提前 {m} 分钟
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center justify-between">
            <span>关闭主窗口时最小化到系统托盘常驻</span>
            <input
              type="checkbox"
              checked={prefs.minimizeToTrayOnClose}
              onChange={(e) => void patchPrefs({ minimizeToTrayOnClose: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between">
            <span>随系统开机自动启动</span>
            <input
              type="checkbox"
              checked={prefs.autoLaunch}
              onChange={(e) => void patchPrefs({ autoLaunch: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>
        </div>

        {/* 桌面透明挂件 */}
        <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="font-semibold text-slate-700 dark:text-slate-200">
            独立桌面课表挂件（悬浮小窗）
          </div>

          <label className="flex items-center justify-between">
            <span>显示桌面课表挂件窗口</span>
            <input
              type="checkbox"
              checked={prefs.widgetEnabled}
              onChange={(e) => void patchPrefs({ widgetEnabled: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between">
            <span>挂件始终置顶</span>
            <input
              type="checkbox"
              checked={prefs.widgetAlwaysOnTop}
              onChange={(e) => void patchPrefs({ widgetAlwaysOnTop: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between">
            <span>挂件显示当日全部课程（含已结束）</span>
            <input
              type="checkbox"
              checked={prefs.widgetShowAllCourses}
              onChange={(e) => void patchPrefs({ widgetShowAllCourses: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between gap-3">
            <span>挂件透明度 ({Math.round(prefs.widgetOpacity * 100)}%)</span>
            <input
              type="range"
              min={0.45}
              max={1}
              step={0.05}
              value={prefs.widgetOpacity}
              onChange={(e) => void patchPrefs({ widgetOpacity: Number(e.target.value) })}
              className="w-32 accent-blue-600"
            />
          </label>
        </div>
      </div>
    </section>
  )
}
