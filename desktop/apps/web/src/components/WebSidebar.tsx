import { CalendarDays, ExternalLink, LayoutDashboard, LogIn, LogOut, Moon, Sun, X } from 'lucide-react'
import type { AuthSessionStatus } from '@fjnu-schedule/core'
import type { NavTab, ThemeColor } from '@renderer/stores/appStore'
import { buildSwitchedOriginUrl, getSiteOrigins } from '../utils/networkFailover'
import { NAV_ITEMS, THEME_PALETTES } from './webNavigation'

interface WebSidebarProps {
  authStatus: AuthSessionStatus | null
  isAuthenticated: boolean
  activeTab: NavTab
  themeColor: ThemeColor
  themeMode: 'light' | 'dark'
  loginProbing: boolean
  devLoginBusy: boolean
  accountCenterOpening: boolean
  onCloseMobileMenu: () => void
  onOpenAccountCenter: () => void
  onLogout: () => void
  onOpenAdminConsole: () => void
  onOidcLogin: () => void
  onDevLogin: () => void
  onSelectTab: (tab: NavTab) => void
  onThemeColorChange: (color: ThemeColor) => void
  onToggleThemeMode: () => void
}

/** 侧边栏主体：桌面端固定栏与移动端抽屉共用同一份结构。 */
export function WebSidebar({
  authStatus,
  isAuthenticated,
  activeTab,
  themeColor,
  themeMode,
  loginProbing,
  devLoginBusy,
  accountCenterOpening,
  onCloseMobileMenu,
  onOpenAccountCenter,
  onLogout,
  onOpenAdminConsole,
  onOidcLogin,
  onDevLogin,
  onSelectTab,
  onThemeColorChange,
  onToggleThemeMode,
}: WebSidebarProps) {
  return (
  <div className="flex h-full flex-col">
    <div className="mb-4 flex items-center justify-between px-2">
      <div className="flex items-center gap-2.5">
        <div
          className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          <CalendarDays className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">师大课程表</div>
          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            FJNU Web Cloud
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => onCloseMobileMenu()}
        className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 md:hidden dark:hover:bg-slate-800"
        aria-label="关闭导航菜单"
      >
        <X className="h-4 w-4" />
      </button>
    </div>

    {/* 账号状态卡片 */}
    <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-800 dark:bg-slate-800/50">
      {isAuthenticated && authStatus?.user ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              {Array.from(authStatus.user.nickname)[0]?.toUpperCase() || 'U'}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <span className="truncate text-xs font-semibold">{authStatus.user.nickname}</span>
                {authStatus.user.role === 'admin' && (
                  <span className="shrink-0 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    管理员
                  </span>
                )}
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {authStatus.user.email || authStatus.user.subject}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {authStatus.accountCenterUrl && (
              <button
                type="button"
                onClick={() => void onOpenAccountCenter()}
                disabled={accountCenterOpening}
                aria-busy={accountCenterOpening}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <ExternalLink className="h-3 w-3" />
                {accountCenterOpening ? '正在打开…' : '账号中心'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400"
            >
              <LogOut className="h-3 w-3" />
              退出
            </button>
          </div>
          {authStatus?.user?.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdminConsole}
              title="进入校园课表管理端"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold text-white shadow-xs transition hover:opacity-95"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              管理端控制台
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            未登录（仅可浏览公共校园查询）
          </div>
          {authStatus?.oidcConfigured ? (
            <button
              type="button"
              disabled={loginProbing}
              onClick={() => void onOidcLogin()}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-70"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <LogIn className="h-3.5 w-3.5" />
              {loginProbing ? '检测线路中...' : '统一账号登录'}
            </button>
          ) : authStatus?.devLoginEnabled ? (
            <button
              type="button"
              disabled={devLoginBusy}
              onClick={() => void onDevLogin()}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <LogIn className="h-3.5 w-3.5" />
              本地开发登录
            </button>
          ) : null}
        </div>
      )}
    </div>

    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon
        const selected = activeTab === item.id
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`flex shrink-0 items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
              selected
                ? 'text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
            style={selected ? { backgroundColor: 'var(--brand-primary)' } : undefined}
          >
            <span className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </span>
            {!item.requiresAuth && !selected && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-400 dark:bg-slate-800">
                公开
              </span>
            )}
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
              onClick={() => onThemeColorChange(palette.id)}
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
        onClick={onToggleThemeMode}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        {themeMode === 'light' ? (
          <Moon className="h-3.5 w-3.5" />
        ) : (
          <Sun className="h-3.5 w-3.5" />
        )}
        <span>{themeMode === 'light' ? '深色模式' : '浅色模式'}</span>
      </button>
      {(() => {
        const { alternateOrigin, isFallbackSite } = getSiteOrigins(authStatus)
        if (!alternateOrigin) return null
        return (
          <a
            href={buildSwitchedOriginUrl(alternateOrigin)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-1.5 text-[11px] text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300 dark:hover:bg-slate-800"
            title={`切换至 ${alternateOrigin}（共享登录状态）`}
          >
            <span>{isFallbackSite ? '当前：加速线路' : '当前：主线路'}</span>
            <span className="font-medium text-blue-600 dark:text-blue-400">
              {isFallbackSite ? '切回主域' : '切加速域'}
            </span>
          </a>
        )
      })()}
      </div>
    </div>
  )
}
