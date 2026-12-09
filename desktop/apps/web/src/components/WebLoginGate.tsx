import type { ReactNode } from 'react'
import { AlertCircle, LogIn, Shield, UserCheck } from 'lucide-react'
import type { AuthSessionStatus } from '@fjnu-schedule/core'

/**
 * 登录操作区（统一账号登录 / 加速线路 / 开发登录）。
 *
 * 用户端门禁与管理端门禁此前各自复制了一份按钮结构，改一处很容易漏另一处；
 * 这里收敛成单一组件，两个门禁只决定标题、说明与页脚。
 */
export function WebLoginActions({
  authStatus,
  loginProbing,
  devLoginBusy,
  onOidcLogin,
  onDevLogin,
  oidcMissingHint,
  devLoginLayout = 'grid',
}: {
  authStatus: AuthSessionStatus | null
  loginProbing: boolean
  devLoginBusy: boolean
  onOidcLogin: (channel?: 'cdn') => void
  onDevLogin: (role: 'admin' | 'user') => void
  /** 未配置 OIDC 时的提示文案（用户端与管理端说法不同）。 */
  oidcMissingHint: ReactNode
  devLoginLayout?: 'grid' | 'stack'
}) {
  return (
    <div className="mt-5 space-y-2.5">
      {authStatus?.oidcConfigured ? (
        <>
          <button
            type="button"
            disabled={loginProbing}
            onClick={() => onOidcLogin()}
            className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:opacity-95 disabled:opacity-70"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <LogIn className="h-4 w-4" />
            {loginProbing ? '正在检测最优登录线路...' : '使用 fjayson 统一账号登录'}
          </button>
          {authStatus.fallbackOidcIssuer && (
            <button
              type="button"
              disabled={loginProbing}
              onClick={() => onOidcLogin('cdn')}
              className="w-full text-center text-[11px] text-slate-500 underline-offset-2 hover:text-blue-600 hover:underline dark:text-slate-400 dark:hover:text-blue-400"
            >
              主登录页无法访问？手动切换加速登录线路（cdn-auth）
            </button>
          )}
        </>
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {oidcMissingHint}
        </div>
      )}

      {authStatus?.devLoginEnabled &&
        (devLoginLayout === 'grid' ? (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={devLoginBusy}
              onClick={() => onDevLogin('admin')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Shield className="h-3.5 w-3.5 text-amber-600" />
              开发登录（管理员）
            </button>
            <button
              type="button"
              disabled={devLoginBusy}
              onClick={() => onDevLogin('user')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <UserCheck className="h-3.5 w-3.5 text-blue-600" />
              开发登录（学生）
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={devLoginBusy}
            onClick={() => onDevLogin('admin')}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Shield className="h-3.5 w-3.5 text-amber-600" />
            本地开发登录（管理员快捷登录）
          </button>
        ))}
    </div>
  )
}

/** 登录门禁卡片外壳：图标 + 标题 + 说明 + 登录提示 + 操作区 + 页脚。 */
export function WebLoginCard({
  icon,
  title,
  subtitle,
  description,
  authNotice,
  onDismissNotice,
  children,
  footer,
  background = 'bg-white dark:bg-slate-900',
  centered = false,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  description: ReactNode
  authNotice: string | null
  onDismissNotice: () => void
  children: ReactNode
  footer?: ReactNode
  background?: string
  centered?: boolean
}) {
  return (
    <div className={`w-full max-w-md rounded-2xl border border-slate-200 ${background} p-7 shadow-sm dark:border-slate-800`}>
      <div className={`flex items-center gap-3${centered ? ' justify-center text-center' : ''}`}>
        <div
          className="flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-sm"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          {icon}
        </div>
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
        </div>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        {description}
      </p>

      {authNotice && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{authNotice}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            className="rounded px-1 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900/60"
            aria-label="关闭登录提示"
          >
            ×
          </button>
        </div>
      )}

      {children}

      {footer && (
        <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">{footer}</div>
      )}
    </div>
  )
}
