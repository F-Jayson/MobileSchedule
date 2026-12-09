import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, SESSION_EXPIRED_EVENT, createWebScheduleApi } from '../src/api/webScheduleApi'
import { installBrowserShim } from './browserShim'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('webScheduleApi 请求收敛', () => {
  it('2xx 返回解析后的 JSON', async () => {
    installBrowserShim()
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true, semesters: [] })))
    const api = createWebScheduleApi()
    await expect(api.getBootstrap()).resolves.toEqual({ ok: true, semesters: [] })
  })

  it('401 广播会话失效事件并抛出 ApiError', async () => {
    const shim = installBrowserShim()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: '请先通过统一账号登录后再访问个人课表' }, 401)),
    )
    const api = createWebScheduleApi()
    await expect(api.getBootstrap()).rejects.toBeInstanceOf(ApiError)

    const expired = shim.events.find((event) => event.type === SESSION_EXPIRED_EVENT)
    expect(expired).toBeDefined()
    expect((expired?.detail as { path: string }).path).toBe('/api/v1/bootstrap')
    expect((expired?.detail as { message: string }).message).toContain('统一账号登录')
  })

  it('其它错误码使用服务端 error 文案', async () => {
    installBrowserShim()
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ error: '服务器内部错误' }, 500)))
    const api = createWebScheduleApi()
    await expect(api.getBootstrap()).rejects.toThrow('服务器内部错误')
  })

  it('网络异常时广播来源故障事件并原样抛出', async () => {
    const shim = installBrowserShim()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    const api = createWebScheduleApi()
    await expect(api.getBootstrap()).rejects.toThrow('Failed to fetch')
    const networkError = shim.events.find((event) => event.type === 'fjnu:origin-network-error')
    expect((networkError?.detail as { reason: string }).reason).toBe('Failed to fetch')
  })
})
