import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, BookOpen, Building2, CalendarDays, Cloud, LogIn, LogOut, Menu, RefreshCw, Shield, ShieldAlert, Smartphone, Ticket } from 'lucide-react'
import {
  formatLocalIsoDate,
  type AuthSessionStatus,
  type CloudSyncMeta,
} from '@fjnu-schedule/core'
import { type NavTab, type ThemeColor, useAppStore } from '@renderer/stores/appStore'
import { useScheduleStore } from '@renderer/stores/scheduleStore'
import { SchedulePage } from '@renderer/pages/SchedulePage'
import { TodayPage } from '@renderer/pages/TodayPage'
import { ImportPage } from '@renderer/pages/ImportPage'
import { TasksPage } from '@renderer/pages/TasksPage'
import { RoomFinderPage } from '@renderer/pages/RoomFinderPage'
import { SettingsPage } from '@renderer/pages/SettingsPage'
import { SchoolSchedulePage } from '@renderer/pages/SchoolSchedulePage'
import { RoomSchedulePage } from '@renderer/pages/RoomSchedulePage'
import { ForecastSchedulePage } from '@renderer/pages/ForecastSchedulePage'
import {
  ORIGIN_NETWORK_ERROR_EVENT,
  SESSION_EXPIRED_EVENT,
  webAuthApi,
  webSyncApi,
} from './api/webScheduleApi'
import { WebComparePage } from './components/WebComparePage'
import { WebLoginActions, WebLoginCard } from './components/WebLoginGate'
import { WebAccountHubSection } from './components/WebAccountHubSection'
import { WebAdminConsole } from './components/WebAdminConsole'
import { WebScheduleShareImportCard } from './components/WebScheduleShareSection'
import { WebSidebar } from './components/WebSidebar'
import { NAV_ITEMS, THEME_PALETTES } from './components/webNavigation'
import {
  buildSwitchedOriginUrl,
  getSiteOrigins,
  probeCorsEndpoint,
  registerFailoverServiceWorker,
  resolveBestAccountCenterUrl,
  resolveBestAuthChannel,
} from './utils/networkFailover'

const VALID_TABS = new Set<NavTab>(NAV_ITEMS.map((item) => item.id))

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  oidc_not_configured: '站点尚未完成统一账号中心（OIDC）配置，请联系管理员。',
  idp_unavailable: '统一账号中心（auth.fjayson.com）暂时无法连接，请稍后重试。',
  expired: '登录会话已过期或已使用，请重新点击登录。',
  verification_failed: '统一账号身份校验未通过，请重新登录。',
}

function readInitialTab(): NavTab {
  const param = new URLSearchParams(window.location.search).get('tab') as NavTab | null
  if (param && VALID_TABS.has(param)) return param
  return 'schedule'
}

function readAuthErrorFromUrl(): string | null {
  const sp = new URLSearchParams(window.location.search)
  const code = sp.get('authError')
  if (!code) return null
  sp.delete('authError')
  const nextQuery = sp.toString()
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`,
  )
  return AUTH_ERROR_MESSAGES[code] ?? `登录失败（${code}），请重试。`
}

/** 云同步方向短标签（顶栏云同步胶囊展示） */
function syncModeShortLabel(mode: CloudSyncMeta['syncMode']): string {
  switch (mode) {
    case 'WEB_TO_MOBILE':
      return '网页→手机'
    case 'BIDIRECTIONAL':
      return '双向同步'
    case 'MOBILE_TO_WEB':
    default:
      return '手机→网页'
  }
}

/** 同步方向被「账号中心」修改后广播的全局事件名 */
const SYNC_MODE_UPDATED_EVENT = 'fjnu:sync-mode-updated'

const ADMIN_PATH = '/admin'

/** 轻量 SPA 路径路由：判断当前路径是否属于管理端 */
function readIsAdminRoute(pathname: string): boolean {
  return pathname === ADMIN_PATH || pathname.startsWith(`${ADMIN_PATH}/`)
}

function readInitialPath(): string {
  return window.location.pathname || '/'
}

/** 使用 pushState 切换路径，不触发页面重载（不引入额外路由依赖） */
function navigateTo(pathname: string, search = ''): void {
  const target = `${pathname}${search}${window.location.hash}`
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` === target) return
  window.history.pushState(null, '', target)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

interface WebAppProps {
  onCapabilityUpdate: (canManageCampusArchive: boolean) => void
}

export function WebApp({ onCapabilityUpdate }: WebAppProps) {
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
  const {
    semesters,
    activeWeek,
    refreshAll,
    loading: scheduleLoading,
    error: scheduleError,
    clearError: clearScheduleError,
  } = useScheduleStore()

  const [authStatus, setAuthStatus] = useState<AuthSessionStatus | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authNotice, setAuthNotice] = useState<string | null>(() => readAuthErrorFromUrl())
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [devLoginBusy, setDevLoginBusy] = useState(false)
  const [syncMeta, setSyncMeta] = useState<CloudSyncMeta | null>(null)
  const [syncRefreshing, setSyncRefreshing] = useState(false)
  const [settingsSubTab, setSettingsSubTab] = useState<'account' | 'general'>('account')
  const [loginProbing, setLoginProbing] = useState(false)
  const [accountCenterOpening, setAccountCenterOpening] = useState(false)
  const [failoverTargetOrigin, setFailoverTargetOrigin] = useState<string | null>(null)
  const [pathname, setPathname] = useState<string>(() => readInitialPath())
  // 「课表导入」页顶部的课表分享码面板；以及未登录门禁页的免登录分享码入口
  const [shareImportOpen, setShareImportOpen] = useState(true)
  const [gateShareOpen, setGateShareOpen] = useState(() => readInitialTab() === 'import')
  const lastRevisionRef = useRef<number | null>(null)
  const failoverProbeInFlightRef = useRef(false)
  const sessionExpiredHandledRef = useRef(false)

  const isAdminRoute = readIsAdminRoute(pathname)

  useEffect(() => {
    // 主/备域名来自服务端下发的登录状态，拿到之前无法判断当前站点是否有备选站点
    if (!authStatus) return
    registerFailoverServiceWorker(authStatus)
  }, [authStatus])

  // 监听浏览器前进/后退与内部 pushState 触发的路径变化
  useEffect(() => {
    const handlePopState = () => setPathname(readInitialPath())
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // 从 URL 读取初始标签页（管理端路由不读取、不写入 ?tab=）
  useEffect(() => {
    if (isAdminRoute) return
    const initial = readInitialTab()
    setActiveTab(initial)
  }, [isAdminRoute, setActiveTab])

  // 同步当前标签页到 URL 查询参数，方便分享直达链接（管理端路由跳过）
  useEffect(() => {
    if (isAdminRoute) return
    const url = new URL(window.location.href)
    if (url.searchParams.get('tab') !== activeTab) {
      url.searchParams.set('tab', activeTab)
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [activeTab, isAdminRoute])

  // 读取本地主题偏好
  useEffect(() => {
    try {
      const savedMode = localStorage.getItem('fjnu-schedule-theme-mode')
      const savedColor = localStorage.getItem('fjnu-schedule-theme-color') as ThemeColor | null
      if (savedMode === 'dark' && themeMode !== 'dark') toggleThemeMode()
      if (savedColor && THEME_PALETTES.some((p) => p.id === savedColor)) {
        setThemeColor(savedColor)
      }
    } catch {
      // ignore storage failure
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', themeMode === 'dark')
    document.documentElement.dataset.themeColor = themeColor
    try {
      localStorage.setItem('fjnu-schedule-theme-mode', themeMode)
      localStorage.setItem('fjnu-schedule-theme-color', themeColor)
    } catch {
      // ignore
    }
  }, [themeMode, themeColor])

  const loadAuthenticatedWorkspace = useCallback(async () => {
    const api = window.scheduleApi
    if (!api) return
    // 三项独立请求用 allSettled 分开结算：任何一项失败都不应连带丢弃另外两项已取回的数据。
    const [infoResult, healthResult, metaResult] = await Promise.allSettled([
      api.getBootstrap(),
      api.checkDatabaseHealth(),
      webSyncApi.getMeta(),
    ])
    if (infoResult.status === 'fulfilled') {
      setBootstrap(infoResult.value)
    } else {
      throw infoResult.reason
    }
    if (healthResult.status === 'fulfilled') {
      setDbHealth(healthResult.value)
    }
    if (metaResult.status === 'fulfilled') {
      setSyncMeta(metaResult.value)
      lastRevisionRef.current = metaResult.value.revision
    }
    // 课表刷新失败由 scheduleStore 自身记录错误，不阻塞壳层加载
    await refreshAll(null)
    setErrorMessage(null)
  }, [refreshAll, setBootstrap, setDbHealth, setErrorMessage])

  const checkCloudSync = useCallback(
    async (forceRefresh = false) => {
      if (!authStatus?.authenticated) return
      if (forceRefresh) setSyncRefreshing(true)
      try {
        const meta = await webSyncApi.getMeta()
        setSyncMeta(meta)
        if (forceRefresh || (lastRevisionRef.current !== null && meta.revision !== lastRevisionRef.current)) {
          lastRevisionRef.current = meta.revision
          await refreshAll()
        } else if (lastRevisionRef.current === null) {
          lastRevisionRef.current = meta.revision
        }
      } catch {
        // 静默忽略偶发网络抖动
      } finally {
        if (forceRefresh) setSyncRefreshing(false)
      }
    },
    [authStatus?.authenticated, refreshAll],
  )

  useEffect(() => {
    if (!authStatus?.authenticated) return
    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkCloudSync(false)
      }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkCloudSync(false)
      }
    }, 30_000)
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleFocus)
    }
  }, [authStatus?.authenticated, checkCloudSync])

  // 账号中心里切换同步方向后立刻刷新顶栏云同步胶囊（不依赖轮询）
  useEffect(() => {
    const handleSyncModeUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ meta?: CloudSyncMeta }>).detail
      if (detail?.meta) {
        setSyncMeta(detail.meta)
        return
      }
      void checkCloudSync(false)
    }
    window.addEventListener(SYNC_MODE_UPDATED_EVENT, handleSyncModeUpdated)
    return () => window.removeEventListener(SYNC_MODE_UPDATED_EVENT, handleSyncModeUpdated)
  }, [checkCloudSync])

  const loadAuthState = useCallback(async () => {
    setAuthLoading(true)
    try {
      const status = await webAuthApi.getSessionStatus()
      setAuthStatus(status)
      onCapabilityUpdate(status.user?.role === 'admin')
      if (status.authenticated) {
        await loadAuthenticatedWorkspace()
      }
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setAuthLoading(false)
    }
  }, [loadAuthenticatedWorkspace, onCapabilityUpdate, setErrorMessage])

  useEffect(() => {
    const api = window.scheduleApi
    if (!api) return
    const unsubscribe = api.onScheduleChanged((event) => {
      setLastBusEvent(event)
      if (authStatus?.authenticated) {
        void refreshAll()
      }
    })
    return unsubscribe
  }, [authStatus?.authenticated, refreshAll, setLastBusEvent])

  useEffect(() => {
    void loadAuthState()
  }, [loadAuthState])

  // 当当前域名的 API 请求出现网络失败或 502/503/504 时，自动探测备选域名并提示一键无感切换
  useEffect(() => {
    const handleOriginError = () => {
      if (failoverProbeInFlightRef.current) return
      const { alternateOrigin } = getSiteOrigins(authStatus)
      if (!alternateOrigin) return
      failoverProbeInFlightRef.current = true
      void probeCorsEndpoint(`${alternateOrigin}/api/health`, 3000)
        .then((healthy) => {
          if (healthy) {
            setFailoverTargetOrigin(alternateOrigin)
          }
        })
        .finally(() => {
          failoverProbeInFlightRef.current = false
        })
    }
    window.addEventListener(ORIGIN_NETWORK_ERROR_EVENT, handleOriginError)
    return () => window.removeEventListener(ORIGIN_NETWORK_ERROR_EVENT, handleOriginError)
  }, [authStatus])

  // 会话过期（任一接口 401）时统一收敛：提示一次并重新拉取登录态，
  // 让界面回到登录门禁，而不是停在各面板的后端错误原文上。
  useEffect(() => {
    const handleSessionExpired = () => {
      if (sessionExpiredHandledRef.current) return
      sessionExpiredHandledRef.current = true
      setAuthNotice('登录状态已失效，请重新登录后继续操作。')
      void loadAuthState()
      window.setTimeout(() => {
        sessionExpiredHandledRef.current = false
      }, 3000)
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
  }, [loadAuthState])

  const handleOidcLogin = async (forcedChannel?: 'primary' | 'cdn') => {
    if (loginProbing) return
    setAuthNotice(null)
    const returnTo = isAdminRoute ? ADMIN_PATH : `/?tab=${encodeURIComponent(activeTab)}`
    if (forcedChannel) {
      webAuthApi.startOidcLogin(returnTo, forcedChannel)
      return
    }
    setLoginProbing(true)
    try {
      const { channel, usedFallback } = await resolveBestAuthChannel(authStatus, 2500)
      if (usedFallback) {
        setAuthNotice('主认证线路暂不可达，已自动切换至加速线路 cdn-auth.fjayson.com 登录...')
      }
      webAuthApi.startOidcLogin(returnTo, channel)
    } catch (err) {
      // 线路探测失败时不能把用户留在「登录中」状态：提示原因并保持按钮可再次点击。
      setAuthNotice(
        err instanceof Error ? err.message : '无法确定登录线路，请稍后重试或使用备用域名登录。',
      )
    } finally {
      setLoginProbing(false)
    }
  }

  const handleOpenAccountCenter = async () => {
    if (accountCenterOpening) return
    setAccountCenterOpening(true)
    try {
      const url = await resolveBestAccountCenterUrl(authStatus, 2500)
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer')
      } else {
        setAuthNotice('账号中心暂时不可达，请稍后重试。')
      }
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : '打开账号中心失败，请稍后重试。')
    } finally {
      setAccountCenterOpening(false)
    }
  }

  const handleDevLogin = async (role: 'admin' | 'user') => {
    setDevLoginBusy(true)
    setAuthNotice(null)
    try {
      await webAuthApi.devLogin({
        subject: role === 'admin' ? 'dev-admin' : 'dev-student',
        nickname: role === 'admin' ? '本地管理员（开发）' : '本地学生测试账号',
        email: role === 'admin' ? 'admin@fjayson.com' : 'student@fjayson.com',
        role,
      })
      await loadAuthState()
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setDevLoginBusy(false)
    }
  }

  const handleLogout = async (global = false) => {
    try {
      const result = await webAuthApi.logout(global)
      onCapabilityUpdate(false)
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false, user: null } : null))
      if (global && result.endSessionUrl) {
        window.location.href = result.endSessionUrl
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0]
  const isAuthenticated = Boolean(authStatus?.authenticated && authStatus.user)
  const needsLoginForCurrentTab = currentNav.requiresAuth && !isAuthenticated
  const isAdminUser = authStatus?.user?.role === 'admin'

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab)
    setMobileMenuOpen(false)
    // 未登录访客点击「课表导入」时，自动展开免登录分享码入口
    if (tab === 'import') setGateShareOpen(true)
  }

  const goToAdminConsole = () => {
    setActiveTab('schedule')
    setMobileMenuOpen(false)
    navigateTo(ADMIN_PATH)
  }

  const goToUserHome = () => {
    setMobileMenuOpen(false)
    navigateTo('/', '?tab=schedule')
    setActiveTab('schedule')
  }

  const renderLoginGate = () => (
    <div className="flex h-full items-start justify-center overflow-y-auto p-6">
      <div className="my-auto w-full max-w-md">
        <WebLoginCard
          icon={<CalendarDays className="h-6 w-6" />}
          title="登录师大课程表云端工作台"
          subtitle="与博客共用统一账号中心（auth.fjayson.com）"
          authNotice={authNotice}
          onDismissNotice={() => setAuthNotice(null)}
          description={
            <>
              <span className="block">
                登录后即可在手机、平板与电脑浏览器之间自动同步你的个人周课表、调休记录、课程备注与待办中心；所有个人数据按账号独立隔离存储。
              </span>
              <span className="mt-3 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                <span className="leading-relaxed">
                  <strong>手机端导入、网页端查看：</strong>在安卓版「师大课程表」设置页使用同一账号登录并一键导入正方教务课表后，课表会自动同步到本网页查看（手机端登录非强制，支持免登录离线使用）。
                </span>
              </span>
            </>
          }
          footer={
            <>
              <div className="mb-2 text-[11px] font-medium text-slate-400">
                无需登录也可直接查询公共数据
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectTab('school-schedule')}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  全校课表
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectTab('rooms')}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  空教室查询
                </button>
              </div>

              {/* 免登录课表分享码入口：未登录访客也可完整预览同学的课表 */}
              <div className="mt-4 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
                <button
                  type="button"
                  onClick={() => setGateShareOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-amber-900 dark:text-amber-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Ticket className="h-3.5 w-3.5" />
                    已有同学的课表分享码？免登录直接预览课表
                  </span>
                  <span className="text-amber-700 dark:text-amber-300">
                    {gateShareOpen ? '收起' : '展开'}
                  </span>
                </button>
                {gateShareOpen && (
                  <div className="mt-3">
                    <WebScheduleShareImportCard
                      isAuthenticated={false}
                      onRequireLogin={() => void handleOidcLogin()}
                      className="bg-white dark:bg-slate-900"
                    />
                  </div>
                )}
              </div>
            </>
          }
        >
          <WebLoginActions
            authStatus={authStatus}
            loginProbing={loginProbing}
            devLoginBusy={devLoginBusy}
            onOidcLogin={(channel) => void handleOidcLogin(channel)}
            onDevLogin={(role) => void handleDevLogin(role)}
            oidcMissingHint={
              <>
                当前环境尚未配置 Keycloak OIDC 环境变量（<code>SCHEDULE_OIDC_ISSUER</code> /{' '}
                <code>SCHEDULE_OIDC_CLIENT_ID</code> / <code>SCHEDULE_OIDC_CLIENT_SECRET</code>）。
              </>
            }
          />
        </WebLoginCard>
      </div>
    </div>
  )

  const renderContent = () => {
    if (authLoading && currentNav.requiresAuth) {
      return (
        <div className="flex h-full items-center justify-center text-xs text-slate-500">
          正在检查统一账号登录状态...
        </div>
      )
    }
    if (needsLoginForCurrentTab) {
      return renderLoginGate()
    }
    const showMobileSyncHint =
      isAuthenticated &&
      (activeTab === 'import' ||
        (activeTab === 'schedule' &&
          (semesters.length === 0 || (activeWeek?.schedule.allArrangements.length ?? 0) === 0)))

    const pageNode = (() => {
      switch (activeTab) {
        case 'schedule':
          return <SchedulePage />
        case 'today':
          return <TodayPage />
        case 'import':
          return (
            <div className="flex h-full flex-col overflow-hidden">
              {/* 顶部：通过课表分享码预览 / 导入他人课表 */}
              <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    <Ticket className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    课表分享码（SC-XXXX-XXXX-XXXX）导入他人课表
                  </span>
                  <button
                    type="button"
                    onClick={() => setShareImportOpen((prev) => !prev)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {shareImportOpen ? '收起分享码面板' : '展开分享码面板'}
                  </button>
                </div>
              </div>
              {shareImportOpen && (
                <div className="shrink-0 overflow-y-auto border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40">
                  <div className="mx-auto max-w-5xl">
                    <WebScheduleShareImportCard
                      isAuthenticated={isAuthenticated}
                      onRequireLogin={() => void handleOidcLogin()}
                      onViewSchedule={() => handleSelectTab('schedule')}
                    />
                  </div>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-hidden">
                <ImportPage />
              </div>
            </div>
          )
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
          return <WebComparePage />
        case 'settings':
          return (
            <div className="flex h-full flex-col overflow-hidden">
              <div className="shrink-0 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
                <div className="mx-auto flex max-w-5xl items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('account')}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                      settingsSubTab === 'account'
                        ? 'text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                    style={
                      settingsSubTab === 'account'
                        ? { backgroundColor: 'var(--brand-primary)' }
                        : undefined
                    }
                  >
                    账号云能力（日历订阅 · 时光机 · 设备）
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('general')}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                      settingsSubTab === 'general'
                        ? 'text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                    style={
                      settingsSubTab === 'general'
                        ? { backgroundColor: 'var(--brand-primary)' }
                        : undefined
                    }
                  >
                    多学期与备份设置
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {settingsSubTab === 'account' ? (
                  <div className="pb-6">
                    <WebAccountHubSection />
                  </div>
                ) : (
                  <SettingsPage />
                )}
              </div>
            </div>
          )
        default:
          return (
            <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
              「{currentNav.label}」模块暂不可用。
            </div>
          )
      }
    })()

    if (!showMobileSyncHint) return pageNode

    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className="shrink-0 border-b border-blue-200/80 bg-blue-50/80 px-4 py-2.5 dark:border-blue-900/60 dark:bg-blue-950/35">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 text-xs text-blue-900 dark:text-blue-200">
            <div className="flex items-start gap-2">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              <span>
                <strong>推荐同步方式：</strong>在安卓版「师大课程表」登录同一个{' '}
                <code>auth.fjayson.com</code>{' '}
                账号并通过手机内置正方教务导入课表，导入完成后会自动同步到本网页直接查看（手机端不强制登录）。
              </span>
            </div>
            <button
              type="button"
              disabled={syncRefreshing}
              onClick={() => void checkCloudSync(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
            >
              <RefreshCw className={`h-3 w-3 ${syncRefreshing ? 'animate-spin' : ''}`} />
              {syncRefreshing ? '同步中...' : '刷新云端课表'}
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">{pageNode}</div>
      </div>
    )
  }

  const renderAdminRoute = () => {
    if (authLoading) {
      return (
        <div className="flex h-full items-center justify-center bg-slate-50 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
          正在检查统一账号登录状态与管理员权限...
        </div>
      )
    }

    if (!isAuthenticated || !authStatus?.user) {
      return (
        <div className="flex h-full items-center justify-center overflow-y-auto bg-slate-50 p-6 dark:bg-slate-950">
          <WebLoginCard
            icon={<Shield className="h-6 w-6" />}
            title="校园课表管理端登录门禁"
            subtitle="仅限管理员账号访问，登录后将返回本页面"
            authNotice={authNotice}
            onDismissNotice={() => setAuthNotice(null)}
            description="管理端用于统一维护全校课表档案、空教室离线快照与前瞻课表参考档案。请使用具备管理员角色的 fjayson 统一账号登录。"
            footer={
              <button
                type="button"
                onClick={goToUserHome}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <CalendarDays className="h-3.5 w-3.5" />
                返回用户端首页
              </button>
            }
          >
            <WebLoginActions
              authStatus={authStatus}
              loginProbing={loginProbing}
              devLoginBusy={devLoginBusy}
              onOidcLogin={(channel) => void handleOidcLogin(channel)}
              onDevLogin={(role) => void handleDevLogin(role)}
              oidcMissingHint="当前环境尚未配置 Keycloak OIDC 环境变量，请配置后重试或使用下方的本地开发登录。"
              devLoginLayout="stack"
            />
          </WebLoginCard>
        </div>
      )
    }

    if (!isAdminUser) {
      return (
        <div className="flex h-full items-center justify-center overflow-y-auto bg-slate-50 p-6 dark:bg-slate-950">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold">403 · 无管理权限</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              当前账号 <strong>{authStatus.user.nickname}</strong>（{authStatus.user.email || authStatus.user.subject}）不是管理员，
              无法访问校园课表管理端。全校课表、空教室快照与前瞻参考档案均由管理员在管理端统一维护与发布。
            </p>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              如需管理权限，请联系站点管理员在统一账号中心为你的账号授予 admin 角色。
            </p>
            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={goToUserHome}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                返回用户端首页
              </button>
              <button
                type="button"
                onClick={() => void handleLogout(false)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <LogOut className="h-3.5 w-3.5" />
                切换其他账号登录
              </button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <WebAdminConsole
        user={authStatus.user}
        onReturnToUser={goToUserHome}
        onLoggedOut={() => void handleLogout(false)}
      />
    )
  }

  if (isAdminRoute) {
    return (
      <div className="h-full w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {renderAdminRoute()}
      </div>
    )
  }

  const sidebarContent = (
    <WebSidebar
      authStatus={authStatus}
      isAuthenticated={isAuthenticated}
      activeTab={activeTab}
      themeColor={themeColor}
      themeMode={themeMode}
      loginProbing={loginProbing}
      devLoginBusy={devLoginBusy}
      accountCenterOpening={accountCenterOpening}
      onCloseMobileMenu={() => setMobileMenuOpen(false)}
      onOpenAccountCenter={() => void handleOpenAccountCenter()}
      onLogout={() => void handleLogout(false)}
      onOpenAdminConsole={goToAdminConsole}
      onOidcLogin={() => void handleOidcLogin()}
      onDevLogin={() => void handleDevLogin('admin')}
      onSelectTab={handleSelectTab}
      onThemeColorChange={setThemeColor}
      onToggleThemeMode={toggleThemeMode}
    />
  )

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* 桌面端固定侧边栏 */}
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white px-3 py-4 md:block dark:border-slate-800 dark:bg-slate-900">
        {sidebarContent}
      </aside>

      {/* 移动端抽屉菜单 */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 bg-white px-3 py-4 shadow-xl dark:bg-slate-900">
            {sidebarContent}
          </aside>
        </div>
      )}

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-white/85 px-4 backdrop-blur md:px-5 dark:border-slate-800 dark:bg-slate-900/85">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="打开导航菜单"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-sm font-semibold">{currentNav.label}</h1>
            <span className="hidden text-xs text-slate-400 sm:inline">{formatLocalIsoDate()}</span>
          </div>

          <div className="flex items-center gap-3">
            {scheduleLoading && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <RefreshCw className="h-3 w-3 animate-spin" />
                同步课表…
              </span>
            )}
            {scheduleError && (
              <span className="inline-flex max-w-xs items-center gap-1 truncate rounded-lg bg-rose-50 px-2 py-1 text-[11px] text-rose-700 md:max-w-md dark:bg-rose-950/50 dark:text-rose-300">
                课表加载失败：{scheduleError}
                <button
                  type="button"
                  onClick={clearScheduleError}
                  className="ml-1 rounded px-1 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900/60"
                  aria-label="关闭课表加载错误提示"
                >
                  ×
                </button>
              </span>
            )}
            {errorMessage && (
              <span className="max-w-xs truncate text-xs text-rose-600 md:max-w-md dark:text-rose-400">
                {errorMessage}
              </span>
            )}
            {isAuthenticated && (
              <button
                type="button"
                disabled={syncRefreshing}
                onClick={() => void checkCloudSync(true)}
                title={`同步方向：${syncModeShortLabel(syncMeta?.syncMode)}（点击立即刷新云端状态）`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span className="hidden items-center gap-1 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 sm:inline-flex dark:bg-blue-950 dark:text-blue-300">
                  {syncModeShortLabel(syncMeta?.syncMode)}
                </span>
                <span className="hidden sm:inline">
                  {syncMeta?.updatedBy === 'android'
                    ? `已与手机同步 · v${syncMeta.revision}`
                    : syncMeta
                      ? `云端已同步 · v${syncMeta.revision}`
                      : '云同步就绪'}
                </span>
                <RefreshCw className={`h-3 w-3 ${syncRefreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
            {activeTab !== 'import' && (
              <button
                type="button"
                onClick={() => handleSelectTab('import')}
                title="输入同学的课表分享码（SC-XXXX-XXXX-XXXX）预览并导入课表"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <Ticket className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">课表分享码</span>
              </button>
            )}
            {!isAuthenticated && authStatus?.oidcConfigured && (
              <button
                type="button"
                disabled={loginProbing}
                onClick={() => void handleOidcLogin()}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white disabled:opacity-70"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <LogIn className="h-3.5 w-3.5" />
                {loginProbing ? '检测中' : '登录'}
              </button>
            )}
          </div>
        </header>
        {failoverTargetOrigin && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              检测到当前线路连接异常，备用线路 <code>{new URL(failoverTargetOrigin).host}</code> 可正常访问（切换后保持登录态）。
            </span>
            <div className="flex items-center gap-2">
              <a
                href={buildSwitchedOriginUrl(failoverTargetOrigin)}
                className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700"
              >
                立即切换线路
              </a>
              <button
                type="button"
                onClick={() => setFailoverTargetOrigin(null)}
                className="rounded-lg px-2 py-1 text-[11px] text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40"
              >
                忽略
              </button>
            </div>
          </div>
        )}
        <section className="min-h-0 flex-1 overflow-hidden">{renderContent()}</section>
      </main>
    </div>
  )
}
