import { renderToStaticMarkup } from 'react-dom/server'
import type { AuthSessionStatus } from '@fjnu-schedule/core'
import { describe, expect, it, vi } from 'vitest'
import { WebLoginActions, WebLoginCard } from '../src/components/WebLoginGate'

function authStatus(patch: Partial<AuthSessionStatus> = {}): AuthSessionStatus {
  return {
    authenticated: false,
    user: null,
    oidcConfigured: true,
    devLoginEnabled: false,
    ...patch,
  } as unknown as AuthSessionStatus
}

function renderActions(patch: Partial<AuthSessionStatus>, overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    <WebLoginActions
      authStatus={authStatus(patch)}
      loginProbing={false}
      devLoginBusy={false}
      onOidcLogin={() => undefined}
      onDevLogin={() => undefined}
      oidcMissingHint={<span>未配置统一账号登录</span>}
      {...overrides}
    />,
  )
}

describe('WebLoginActions', () => {
  it('renders the unified account button and the probing label', () => {
    expect(renderActions({})).toContain('使用 fjayson 统一账号登录')
    expect(renderActions({}, { loginProbing: true })).toContain('正在检测最优登录线路...')
  })

  it('exposes the cdn login line only when a fallback issuer exists', () => {
    expect(renderActions({})).not.toContain('cdn-auth')
    expect(
      renderActions({ fallbackOidcIssuer: 'https://cdn-auth.example.com' } as Partial<AuthSessionStatus>),
    ).toContain('cdn-auth')
  })

  it('shows the missing-oidc hint instead of the login button when unconfigured', () => {
    const markup = renderActions({ oidcConfigured: false })
    expect(markup).toContain('未配置统一账号登录')
    expect(markup).not.toContain('使用 fjayson 统一账号登录')
  })

  it('switches between the two dev-login layouts', () => {
    const grid = renderActions({ devLoginEnabled: true })
    expect(grid).toContain('开发登录（管理员）')
    expect(grid).toContain('开发登录（学生）')

    const stack = renderActions({ devLoginEnabled: true }, { devLoginLayout: 'stack' })
    expect(stack).toContain('本地开发登录（管理员快捷登录）')
    expect(stack).not.toContain('开发登录（学生）')
  })

  it('hides dev-login buttons when the server disables them', () => {
    expect(renderActions({ devLoginEnabled: false })).not.toContain('开发登录')
  })
})

describe('WebLoginCard', () => {
  it('renders title, subtitle and footer without a notice', () => {
    const markup = renderToStaticMarkup(
      <WebLoginCard
        icon={<span>icon</span>}
        title="登录课表"
        subtitle="使用统一账号"
        description="登录后可同步课表"
        authNotice={null}
        onDismissNotice={() => undefined}
        footer={<span>页脚说明</span>}
      >
        <span>操作区</span>
      </WebLoginCard>,
    )
    expect(markup).toContain('登录课表')
    expect(markup).toContain('使用统一账号')
    expect(markup).toContain('页脚说明')
    expect(markup).toContain('操作区')
    expect(markup).not.toContain('关闭登录提示')
  })

  it('renders a dismissible notice with an accessible close button', () => {
    const onDismiss = vi.fn()
    const markup = renderToStaticMarkup(
      <WebLoginCard
        icon={<span>icon</span>}
        title="登录课表"
        subtitle="使用统一账号"
        description="登录后可同步课表"
        authNotice="登录状态已失效，请重新登录后继续操作。"
        onDismissNotice={onDismiss}
        footer={null}
      >
        <span>操作区</span>
      </WebLoginCard>,
    )
    expect(markup).toContain('登录状态已失效，请重新登录后继续操作。')
    expect(markup).toContain('aria-label="关闭登录提示"')
  })
})
