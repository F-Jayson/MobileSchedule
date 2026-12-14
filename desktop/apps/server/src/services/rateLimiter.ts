/**
 * 进程内滑动窗口限流器。
 *
 * 用于无需持久化的轻量防刷场景（登录启动、分享码兑换、公共计算接口）。
 *
 * 抗键空间污染设计（P2-15）：
 * - 桶表会随独立来源键增长，因此超过阈值后清理已完全过期的键；
 * - 全表扫描受 `pruneIntervalMs`（默认 5s）节流，避免超阈值后「每个请求都 O(n) 全扫」；
 * - 桶数量存在硬上限 `maxBuckets`（默认 4096，可配置）：触顶时无条件全扫一次过期桶，
 *   若仍然超限则按 Map 迭代序淘汰最早写入的条目，防止伪造 `X-Forwarded-For` 打爆内存与 CPU。
 */
export interface SlidingRateLimitResult {
  allowed: boolean
  /** 距离最早一次请求滑出窗口的秒数，供 Retry-After 使用。 */
  retryAfterSeconds: number
}

export interface SlidingRateLimiter {
  (key: string): SlidingRateLimitResult
  /** 当前桶数量（运维观测与测试断言用） */
  readonly bucketCount: number
  /** 已执行的全表清理次数（运维观测与测试断言用） */
  readonly pruneCount: number
}

export interface SlidingRateLimiterOptions {
  /** 桶数量硬上限，默认 4096；达到上限时清理过期桶并淘汰最早条目 */
  maxBuckets?: number
  /** 全表清理的最小间隔（毫秒），默认 5000；0 表示不节流 */
  pruneIntervalMs?: number
  /** 可注入的时钟，便于测试 */
  now?: () => number
}

const PRUNE_THRESHOLD = 512
const DEFAULT_MAX_BUCKETS = 4096
const DEFAULT_PRUNE_INTERVAL_MS = 5_000

export function createSlidingRateLimiter(
  maxRequests: number,
  windowMs: number,
  options: SlidingRateLimiterOptions = {},
): SlidingRateLimiter {
  const maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? DEFAULT_MAX_BUCKETS))
  const pruneIntervalMs = Math.max(0, options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS)
  const readClock = options.now ?? Date.now

  const buckets = new Map<string, number[]>()
  let lastPruneAt = Number.NEGATIVE_INFINITY
  let pruneCount = 0

  /** 全表清理：删除所有请求都已滑出窗口的桶 */
  const pruneExpired = (cutoff: number): void => {
    pruneCount += 1
    for (const [key, list] of buckets) {
      if (list.every((ts) => ts <= cutoff)) {
        buckets.delete(key)
      }
    }
  }

  /** 节流后的全表清理：最小间隔内不重复全扫 */
  const pruneExpiredThrottled = (cutoff: number, now: number): void => {
    if (now - lastPruneAt < pruneIntervalMs) {
      return
    }
    lastPruneAt = now
    pruneExpired(cutoff)
  }

  /**
   * 桶容量硬上限兜底：先无条件清理过期桶（此处不受节流限制，属于安全兜底），
   * 仍然超限时按 Map 迭代序淘汰最早写入的条目。
   *
   * 保护当前键：不淘汰「本次请求所属的键」，否则攻击者可以用自己的新键把自己挤出桶表，
   * 从而无限重置配额（限流形同虚设）。
   */
  const enforceCapacity = (cutoff: number, now: number, protectedKey: string): void => {
    if (buckets.size <= maxBuckets) return
    lastPruneAt = now
    pruneExpired(cutoff)
    while (buckets.size > maxBuckets) {
      let victim: string | null = null
      for (const candidate of buckets.keys()) {
        if (candidate !== protectedKey) {
          victim = candidate
          break
        }
      }
      if (victim === null) break
      buckets.delete(victim)
    }
  }

  const limiter = (key: string): SlidingRateLimitResult => {
    const now = readClock()
    const cutoff = now - windowMs
    const list = (buckets.get(key) ?? []).filter((ts) => ts > cutoff)
    if (list.length >= maxRequests) {
      const oldest = list[0] ?? now
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000))
      buckets.set(key, list)
      return { allowed: false, retryAfterSeconds }
    }
    list.push(now)
    buckets.set(key, list)
    if (buckets.size > PRUNE_THRESHOLD) {
      pruneExpiredThrottled(cutoff, now)
    }
    if (buckets.size > maxBuckets) {
      enforceCapacity(cutoff, now, key)
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }

  Object.defineProperties(limiter, {
    bucketCount: { get: () => buckets.size, enumerable: false },
    pruneCount: { get: () => pruneCount, enumerable: false },
  })

  return limiter as SlidingRateLimiter
}
