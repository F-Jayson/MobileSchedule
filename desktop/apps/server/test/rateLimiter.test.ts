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

  // ---- P2-15：全表清理节流 ----
  it('超过阈值后全表清理按最小间隔节流，不再每请求 O(n) 全扫', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(5, 1000, { pruneIntervalMs: 5_000, maxBuckets: 10_000 })

    // 灌入 600 个不同的键（超过 PRUNE_THRESHOLD = 512），所有请求都在窗口内
    for (let i = 0; i < 600; i += 1) {
      limit(`10.0.0.${i}`)
    }
    const prunesAfterFill = limit.pruneCount
    expect(prunesAfterFill).toBe(1)

    // 紧接着的一批新键仍在 5 秒节流窗口内：不应触发任何新的全表扫描
    for (let i = 0; i < 200; i += 1) {
      limit(`10.1.0.${i}`)
    }
    expect(limit.pruneCount).toBe(prunesAfterFill)
    expect(limit.bucketCount).toBe(800)

    // 跨过 5 秒后再次触发清理
    vi.setSystemTime(new Date('2026-12-09T10:00:06Z'))
    limit('10.2.0.1')
    expect(limit.pruneCount).toBe(prunesAfterFill + 1)
  })

  it('节流期间过期的桶不会污染结果：滑窗判定始终以时间戳为准', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(1, 1000, { pruneIntervalMs: 60_000 })

    expect(limit('5.5.5.5').allowed).toBe(true)
    expect(limit('5.5.5.5').allowed).toBe(false)

    // 窗口滑出：即使清理被节流跳过，该键也应重新放行
    vi.setSystemTime(new Date('2026-12-09T10:00:02Z'))
    expect(limit('5.5.5.5').allowed).toBe(true)
  })

  // ---- P2-15：桶容量硬上限 ----
  it('桶数量触达 maxBuckets 时先清理过期桶，仍超限则淘汰最早条目', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(1, 1_000, {
      maxBuckets: 8,
      pruneIntervalMs: 60_000,
    })

    // 8 个键填满容量（均为窗口内活跃，无法通过过期清理释放）
    for (let i = 0; i < 8; i += 1) {
      limit(`20.0.0.${i}`)
    }
    expect(limit.bucketCount).toBe(8)

    // 第 9 个新键：容量触顶 -> 淘汰最早写入的 20.0.0.0
    expect(limit('20.0.0.8').allowed).toBe(true)
    expect(limit.bucketCount).toBe(8)

    // 被淘汰的旧键当作全新来源处理（配额已被回收）：仍能放行一次
    expect(limit('20.0.0.0').allowed).toBe(true)
    // 这又挤掉了当前最早条目，容量始终不超过硬上限
    expect(limit.bucketCount).toBeLessThanOrEqual(8)
  })

  it('硬上限优先清理已过期桶，活跃桶不会被无谓淘汰', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(1, 1_000, {
      maxBuckets: 4,
      pruneIntervalMs: 60_000,
    })

    // 先写入 2 个马上就会过期的键
    limit('30.0.0.1')
    limit('30.0.0.2')

    // 3 秒后这两个键已完全滑出窗口；再灌入 2 个活跃键 -> 共 4 个桶（未超限）
    vi.setSystemTime(new Date('2026-12-09T10:00:03Z'))
    limit('30.0.0.3')
    limit('30.0.0.4')
    expect(limit.bucketCount).toBe(4)

    // 第 5 个键触发容量兜底：过期桶被清掉，活跃的 .3 / .4 必须保留配额
    expect(limit('30.0.0.5').allowed).toBe(true)
    expect(limit.bucketCount).toBe(3)
    expect(limit('30.0.0.3').allowed).toBe(false)
    expect(limit('30.0.0.4').allowed).toBe(false)
  })

  it('默认上限下的伪造来源洪泛不会让桶表无限膨胀', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const limit = createSlidingRateLimiter(3, 60_000)

    for (let i = 0; i < 6_000; i += 1) {
      // 模拟伪造 X-Forwarded-For 的键空间污染攻击（同一时刻全部活跃）
      limit(`forged-${i}`)
    }
    expect(limit.bucketCount).toBeLessThanOrEqual(4096)
  })
})
