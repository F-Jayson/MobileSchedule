import { Compass, LogOut, Moon, RefreshCw, Shield, Sun } from 'lucide-react'
import type { AuthUser } from '@fjnu-schedule/core'

interface WebAdminHeaderProps {
  user: AuthUser
  loading: boolean
  themeMode: 'light' | 'dark'
  onRefresh: () => void
  onToggleThemeMode: () => void
  onReturnToUser: () => void
  onLogout: () => void
}

/** 管理端顶栏：身份、刷新、主题与返回/退出。 */
export function WebAdminHeader({
  user,
  loading,
  themeMode,
  onRefresh,
  onToggleThemeMode,
  onReturnToUser,
  onLogout,
}: WebAdminHeaderProps) {
  return (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 md:px-6">
      <div className="flex items-center gap-3">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-2xl text-white shadow-sm"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          <Shield className="h-5 w-5" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-sm font-semibold">校园课表管理端</h1>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              管理员
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            统一维护多学期全校课表库、空教室快照与前瞻数据源，发布后全站用户实时生效
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/50">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            {Array.from(user.nickname)[0]?.toUpperCase() || 'A'}
          </div>
          <span className="max-w-40 truncate text-xs font-medium">{user.nickname}</span>
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            {user.role === 'admin' ? '管理员' : user.role}
          </span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
        <button
          type="button"
          onClick={onToggleThemeMode}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          title={themeMode === 'light' ? '切换深色模式' : '切换浅色模式'}
        >
          {themeMode === 'light' ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
          {themeMode === 'light' ? '深色' : '浅色'}
        </button>
        <button
          type="button"
          onClick={onReturnToUser}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Compass className="h-3.5 w-3.5" />
          返回用户端
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
        >
          <LogOut className="h-3.5 w-3.5" />
          退出登录
        </button>
      </div>
    </header>
  )
}
