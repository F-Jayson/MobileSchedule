import { vi } from 'vitest'

export interface DispatchedEvent {
  type: string
  detail: unknown
}

export interface BrowserShim {
  events: DispatchedEvent[]
  location: URL
}

/**
 * 给纯逻辑测试注入最小 window 实现。
 *
 * 工程内没有 jsdom（离线环境装不了），而 `networkFailover` 与 `webScheduleApi`
 * 只用到 `window.location`、`window.setTimeout/clearTimeout` 和 `dispatchEvent`，
 * 因此这里手写一个够用的替身，避免为几条断言引入整套 DOM。
 */
export function installBrowserShim(origin = 'https://kb.fjayson.com/'): BrowserShim {
  const location = new URL(origin)
  const events: DispatchedEvent[] = []
  const listeners = new Map<string, Set<(event: Event) => void>>()

  const target = {
    location,
    setTimeout: (handler: () => void, timeout?: number) => setTimeout(handler, timeout) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
    addEventListener: (type: string, listener: (event: Event) => void) => {
      const bucket = listeners.get(type) ?? new Set()
      bucket.add(listener)
      listeners.set(type, bucket)
    },
    removeEventListener: (type: string, listener: (event: Event) => void) => {
      listeners.get(type)?.delete(listener)
    },
    dispatchEvent: (event: Event & { detail?: unknown }) => {
      events.push({ type: event.type, detail: event.detail })
      listeners.get(event.type)?.forEach((listener) => listener(event))
      return true
    },
  }

  vi.stubGlobal('window', target)
  return { events, location }
}
