import { useCallback, useEffect, useState } from 'react'
import {
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Clock3,
  Cloud,
  Compass,
  DownloadCloud,
  Moon,
  Settings,
  Sun,
  Users,
} from 'lucide-react'
import { formatLocalIsoDate, type DesktopCloudStatus } from '@fjnu-schedule/core'
import { type NavTab, type ThemeColor, useAppStore } from './stores/appStore'
import { useScheduleStore } from './stores/scheduleStore'
import { SchedulePage } from './pages/SchedulePage'
import { TodayPage } from './pages/TodayPage'
import { ImportPage } from './pages/ImportPage'
import { TasksPage } from './pages/TasksPage'
import { RoomFinderPage } from './pages/RoomFinderPage'
import { ComparePage } from './pages/ComparePage'
import { SettingsPage } from './pages/SettingsPage'
import { SchoolSchedulePage } from './pages/SchoolSchedulePage'
import { RoomSchedulePage } from './pages/RoomSchedulePage'
import { ForecastSchedulePage } from './pages/ForecastSchedulePage'
import { getCloudApi } from './components/settings/CloudAccountCard'

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof CalendarDays }> = [
  { id: 'schedule', label: '周课表', icon: CalendarDays },
  { id: 'today', label: '今日课程', icon: Clock3 },
  { id: 'import', label: '教务导入', icon: DownloadCloud },
  { id: 'tasks', label: '待办中心', icon: CheckSquare },
  { id: 'rooms', label: '空教室', icon: Building2 },
  { id: 'school-schedule', label: '全校课表', icon: BookOpen },
  { id: 'room-schedule', label: '教室课表', icon: CalendarRange },
  { id: 'forecast-schedule', label: '前瞻课表', icon: Compass },
  { id: 'compare', label: '空闲对比', icon: Users },
  { id: 'settings', label: '设置中心', icon: Settings },
]

const THEME_PALETTES: Array<{ id: ThemeColor; label: string; dot: string }> = [
  { id: 'sky-blue', label: '晴空蓝', dot: '#2563eb' },
  { id: 'fjnu-crimson', label: '师大绛红', dot: '#be123c' },
  { id: 'star-teal', label: '星雨青绿', dot: '#08796f' },
  { id: 'dusk-violet', label: '暮山紫', dot: '#7c3aed' },
]

export function App() {
  const {
    activeTab,
    themeMode,
    themeColor,
    errorMessage,
    setActiveTab,
    toggleThemeMode,
    setThemeColor,
    setBootstrap,
    setDbHealth,
    setLastBusEvent,
    setErrorMessage,
  } = useAppStore()
  const { refreshAll } = useScheduleStore()
  const [cloudStatus, setCloudStatus] = useState<DesktopCloudStatus | null>(null)
  const supportsCloudAccount = typeof getCloudApi()?.getCloudStatus === 'function'

  /** 静默刷新云账号登录态：失败时保持上一次状态，不打断离线使用。 */
  const refreshCloudStatus = useCallback(async () => {
    const cloudApi = getCloudApi()
    if (!cloudApi?.getCloudStatus) return
    try {
      setCloudStatus(await cloudApi.getCloudStatus())
    } catch {
      // 云端不可达时保持离线优先，不弹出错误
    }
  }, [])

  useEffect(() => {
    if (!supportsCloudAccount) return
    void refreshCloudStatus()
  }, [refreshCloudStatus, supportsCloudAccount])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeMode === 'dark')
    document.documentElement.dataset.themeColor = themeColor
  }, [themeMode, themeColor])

  useEffect(() => {
    const api = window.scheduleApi
    if (!api) {
      setErrorMessage('未检测到 Electron 预加载桥接，请通过桌面客户端运行。')
      return
    }

    let cancelled = false
    const unsubscribe = api.onScheduleChanged((event) => {
      if (!cancelled) {
        setLastBusEvent(event)
        void refreshAll()
        // 账号登录/登出会改写桌面端设置并广播 settings 事件，
        // 学期切换广播 semester 事件；两者都可能改变云账号绑定状态，静默刷新即可。
        if (event.topic === 'settings' || event.topic === 'semester') {
          void refreshCloudStatus()
        }
      }
    })

    Promise.all([api.getBootstrap(), api.checkDatabaseHealth(), refreshAll(null)])
      .then(([info, health]) => {
        if (!cancelled) {
          setBootstrap(info)
          setDbHealth(health)
          setErrorMessage(null)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : String(error))
        }
      })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [refreshAll, refreshCloudStatus, setBootstrap, setDbHealth, setErrorMessage, setLastBusEvent])

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0]

  const renderContent = () => {
    switch (activeTab) {
      case 'schedule':
        return <SchedulePage />
      case 'today':
        return <TodayPage />
      case 'import':
        return <ImportPage />
      case 'tasks':
        return <TasksPage />
      case 'rooms':
        return <RoomFinderPage />
      case 'school-schedule':
        return <SchoolSchedulePage />
      case 'room-schedule':
        return <RoomSchedulePage />
      case 'forecast-schedule':
        return <ForecastSchedulePage />
      case 'compare':
        return <ComparePage />
      case 'settings':
        return <SettingsPage />
      default:
        return (
          <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
            「{currentNav.label}」模块暂不可用。
          </div>
        )
    }
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <aside className="flex w-52 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-5 flex items-center gap-2.5 px-2">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <CalendarDays className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">师大课程表</div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              FJNU Desktop
            </div>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const selected = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                  selected
                    ? 'text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
                style={selected ? { backgroundColor: 'var(--brand-primary)' } : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="mt-4 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">主题色</span>
            <div className="flex items-center gap-1.5">
              {THEME_PALETTES.map((palette) => (
                <button
                  key={palette.id}
                  type="button"
                  title={palette.label}
                  onClick={() => setThemeColor(palette.id)}
                  className={`h-4 w-4 rounded-full transition-transform ${
                    themeColor === palette.id ? 'scale-125 ring-2 ring-slate-400 ring-offset-1' : ''
                  }`}
                  style={{ backgroundColor: palette.dot }}
                />
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={toggleThemeMode}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {themeMode === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            <span>{themeMode === 'light' ? '深色模式' : '浅色模式'}</span>
          </button>
        </div>
      </aside>

      <main className="flex flex-1 flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-white/85 px-5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/85">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-semibold">{currentNav.label}</h1>
            <span className="text-xs text-slate-400">{formatLocalIsoDate()}</span>
          </div>
          <div className="flex items-center gap-3">
            {errorMessage && (
              <span className="max-w-md truncate text-xs text-rose-600 dark:text-rose-400">
                {errorMessage}
              </span>
            )}
            {supportsCloudAccount && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                title={
                  cloudStatus?.authenticated
                    ? `当前云账号：${cloudStatus.authStatus?.user?.nickname ?? '已登录'}（点击前往云账号中心）`
                    : '未绑定云账号（点击前往设置中心绑定）'
                }
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  cloudStatus?.authenticated
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                <span className="max-w-40 truncate">
                  {cloudStatus?.authenticated
                    ? `已登录 · ${cloudStatus.authStatus?.user?.nickname ?? '云账号'}`
                    : '未登录 · 点击绑定云账号'}
                </span>
              </button>
            )}
          </div>
        </header>
        <section className="min-h-0 flex-1 overflow-hidden">{renderContent()}</section>
      </main>
    </div>
  )
}
