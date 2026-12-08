/**
 * 进程内滑动窗口限流器。
 *
 * 用于无需持久化的轻量防刷场景（登录启动、分享码兑换、公共计算接口）。
 * 说明：桶表会随独立来源键增长，因此在超过阈值时清理已完全过期的键，
 * 避免公网部署下 Map 单调膨胀（历史实现只清理被访问的键）。
 */
export interface SlidingRateLimitResult {
  allowed: boolean
  /** 距离最早一次请求滑出窗口的秒数，供 Retry-After 使用。 */
  retryAfterSeconds: number
}

const PRUNE_THRESHOLD = 512

export function createSlidingRateLimiter(
  maxRequests: number,
  windowMs: number,
): (key: string) => SlidingRateLimitResult {
  const buckets = new Map<string, number[]>()

  const pruneExpired = (cutoff: number): void => {
    for (const [key, list] of buckets) {
      if (list.every((ts) => ts <= cutoff)) {
        buckets.delete(key)
      }
    }
  }

  return (key: string): SlidingRateLimitResult => {
    const now = Date.now()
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
      pruneExpired(cutoff)
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }
}
