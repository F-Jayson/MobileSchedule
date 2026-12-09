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

describe('webScheduleApi 覆盖导入', () => {
  it('批量替换按学期投递草稿并广播变更', async () => {
    installBrowserShim()
    const fetchMock = vi.fn(async () =>
      jsonResponse({ courses: [{ id: 1, name: '数据结构' }], replaced: 1 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const api = createWebScheduleApi()

    const drafts = [
      { name: '数据结构', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1, 2] },
    ]
    const result = await api.batchReplaceCourses(7, drafts as never)

    expect(result.replaced).toBe(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/semesters/7/courses/batch-replace')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ drafts })
  })

  it('约束校验失败时保留服务端状态码与文案', async () => {
    installBrowserShim()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: '课程星期或节次不合法：星期必须在 1-7 之间。', code: 'CONSTRAINT_VIOLATION' }, 422),
      ),
    )
    const api = createWebScheduleApi()

    const error = await api.batchReplaceCourses(3, [] as never).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(422)
    expect((error as ApiError).message).toContain('星期或节次不合法')
  })
})
