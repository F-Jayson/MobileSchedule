import { useEffect } from 'react'
import {
  Activity,
  Building2,
  CalendarDays,
  CheckSquare,
  Clock3,
  Database,
  Moon,
  Radio,
  Settings,
  Sun,
  Users,
} from 'lucide-react'
import { FJNU_DEFAULT_SECTION_TIMES, formatLocalIsoDate } from '@fjnu-schedule/core'
import { type NavTab, type ThemeColor, useAppStore } from './stores/appStore'

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof CalendarDays }> = [
  { id: 'schedule', label: '周课表', icon: CalendarDays },
  { id: 'today', label: '今日课程', icon: Clock3 },
  { id: 'tasks', label: '待办中心', icon: CheckSquare },
  { id: 'rooms', label: '空教室', icon: Building2 },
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
    bootstrap,
    dbHealth,
    lastBusEvent,
    errorMessage,
    setActiveTab,
    toggleThemeMode,
    setThemeColor,
    setBootstrap,
    setDbHealth,
    setLastBusEvent,
    setErrorMessage,
  } = useAppStore()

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
      }
    })

    Promise.all([api.getBootstrap(), api.checkDatabaseHealth()])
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
  }, [setBootstrap, setDbHealth, setErrorMessage, setLastBusEvent])

  const handleHealthCheck = async () => {
    const api = window.scheduleApi
    if (!api) return
    const report = await api.checkDatabaseHealth()
    setDbHealth(report)
  }

  const handlePingBus = async () => {
    const api = window.scheduleApi
    if (!api) return
    await api.pingChangeBus('settings')
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0]

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <CalendarDays className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">师大课程表</div>
            <div className="truncate text-xs text-slate-500 dark:text-slate-400">FJNU Desktop</div>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const selected = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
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
            <span>{themeMode === 'light' ? '切换深色模式' : '切换浅色模式'}</span>
          </button>
        </div>
      </aside>

      <main className="flex flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white/80 px-6 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
          <div>
            <h1 className="text-base font-semibold">{currentNav.label}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              今天 {formatLocalIsoDate()} · 桌面端工作台
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleHealthCheck()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Activity className="h-3.5 w-3.5" />
              检测数据库
            </button>
            <button
              type="button"
              onClick={() => void handlePingBus()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white shadow-xs"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <Radio className="h-3.5 w-3.5" />
              测试事件总线
            </button>
          </div>
        </header>

        <section className="flex-1 overflow-y-auto p-6">
          {errorMessage && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {errorMessage}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Database className="h-4 w-4" />
                SQLite 持久化引擎
              </div>
              <div className="text-lg font-semibold">
                {dbHealth ? `${dbHealth.engine} (${dbHealth.ok ? '正常' : '异常'})` : '加载中...'}
              </div>
              <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                Schema v{dbHealth?.schemaVersion ?? '-'} · 探活延迟 {dbHealth?.latencyMs ?? '-'} ms
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Activity className="h-4 w-4" />
                Electron 运行环境
              </div>
              <div className="text-lg font-semibold">
                {bootstrap ? `Electron ${bootstrap.electronVersion}` : '加载中...'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Node {bootstrap?.nodeVersion ?? '-'} · Chromium {bootstrap?.chromeVersion ?? '-'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Radio className="h-4 w-4" />
                ScheduleChangeBus 事件广播
              </div>
              <div className="text-lg font-semibold">
                {lastBusEvent ? `已收到：${lastBusEvent.topic}` : '等待事件触发'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {lastBusEvent
                  ? new Date(lastBusEvent.timestamp).toLocaleTimeString()
                  : '点击右上角“测试事件总线”验证主渲染闭环'}
              </div>
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">福建师范大学默认作息时间预设（@fjnu-schedule/core）</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                共 {FJNU_DEFAULT_SECTION_TIMES.length} 节
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {FJNU_DEFAULT_SECTION_TIMES.map((slot) => (
                <div
                  key={slot.section}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <span className="font-medium">第 {slot.section} 节</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    {slot.start} - {slot.end}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
