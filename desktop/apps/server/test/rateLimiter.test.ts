import { afterEach, describe, expect, it, vi } from 'vitest'

import { createSlidingRateLimiter } from '../src/services/rateLimiter'

afterEach(() => {
  vi.useRealTimers()
})

describe('createSlidingRateLimiter', () => {
  it('在窗口内放行前 maxRequests 次，之后拒绝并给出等待秒数', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(3, 60_000)

    expect(limit('1.1.1.1').allowed).toBe(true)
    expect(limit('1.1.1.1').allowed).toBe(true)
    expect(limit('1.1.1.1').allowed).toBe(true)

    const blocked = limit('1.1.1.1')
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60)
  })

  it('窗口滑过后重新放行', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(1, 30_000)

    expect(limit('2.2.2.2').allowed).toBe(true)
    expect(limit('2.2.2.2').allowed).toBe(false)

    vi.setSystemTime(new Date('2026-12-09T10:00:31Z'))
    expect(limit('2.2.2.2').allowed).toBe(true)
  })

  it('不同来源的配额互不影响', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(1, 60_000)

    expect(limit('3.3.3.3').allowed).toBe(true)
    expect(limit('3.3.3.3').allowed).toBe(false)
    expect(limit('4.4.4.4').allowed).toBe(true)
  })
})
