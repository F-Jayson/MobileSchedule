import type { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type ProtocolHandler = (request: { url: string }) => unknown

interface MockWindowState {
  url: string
  destroyed: boolean
  domHref: string | null
  webContents: EventEmitter & {
    getURL: () => string
    executeJavaScript: (code: string) => Promise<unknown>
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: 'deny' }) => void
  }
  window: EventEmitter & {
    isDestroyed: () => boolean
    close: () => void
    loadURL: (url: string) => Promise<void>
    webContents: MockWindowState['webContents']
  }
}

const mockRuntime = vi.hoisted(() => ({
  lastPartition: '',
  protocolHandlers: new Map<string, ProtocolHandler>(),
  lastWindow: null as MockWindowState | null,
  onLoadUrl: null as ((state: MockWindowState, url: string) => Promise<void> | void) | null,
}))

vi.mock('electron', async () => {
  const { EventEmitter: NodeEventEmitter } = await import('node:events')

  class MockBrowserWindow extends NodeEventEmitter {
    webContents: MockWindowState['webContents']
    private state: MockWindowState

    constructor() {
      super()
      const wc = Object.assign(new NodeEventEmitter(), {
        getURL: () => this.state.url,
        executeJavaScript: async () => this.state.domHref,
        setWindowOpenHandler: () => undefined,
      })
      this.webContents = wc
      this.state = {
        url: '',
        destroyed: false,
        domHref: null,
        webContents: wc,
        window: this as unknown as MockWindowState['window'],
      }
      mockRuntime.lastWindow = this.state
    }

    isDestroyed(): boolean {
      return this.state.destroyed
    }

    close(): void {
      if (this.state.destroyed) return
      this.state.destroyed = true
      this.emit('closed')
    }

    async loadURL(url: string): Promise<void> {
      this.state.url = url
      if (mockRuntime.onLoadUrl) {
        await mockRuntime.onLoadUrl(this.state, url)
      }
    }
  }

  return {
    BrowserWindow: MockBrowserWindow,
    session: {
      fromPartition: (partition: string) => {
        mockRuntime.lastPartition = partition
        return {
          protocol: {
            handle: (scheme: string, handler: ProtocolHandler) => {
              mockRuntime.protocolHandlers.set(scheme, handler)
            },
            unhandle: (scheme: string) => {
              mockRuntime.protocolHandlers.delete(scheme)
            },
          },
          clearStorageData: async () => undefined,
          clearCache: async () => undefined,
        }
      },
    },
  }
})

import {
  CloudLoginWindowManager,
  extractCloudAuthError,
  extractCloudAuthTicket,
  isCloudOidcCallbackPage,
} from '../src/main/services/cloudLoginWindow.js'

describe('CloudLoginWindowManager', () => {
  beforeEach(() => {
    mockRuntime.lastPartition = ''
    mockRuntime.protocolHandlers.clear()
    mockRuntime.lastWindow = null
    mockRuntime.onLoadUrl = null
  })

  it('extracts ticket via session protocol handler and closes window using non-persistent partition', async () => {
    const ticket = 'ticket_protocol_12345678901234567890'
    mockRuntime.onLoadUrl = () => {
      const handler = mockRuntime.protocolHandlers.get('mobileschedule')
      expect(handler).toBeTypeOf('function')
      handler?.({ url: `mobileschedule://auth/callback?ticket=${ticket}` })
    }

    const manager = new CloudLoginWindowManager()
    const res = await manager.openAndWait({
      startUrl: 'https://kb.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=abc',
    })

    expect(mockRuntime.lastPartition.startsWith('persist:')).toBe(false)
    expect(res.ticket).toBe(ticket)
    expect(mockRuntime.lastWindow?.destroyed).toBe(true)
  })

  it('falls back to extracting ticket from /api/auth/oidc/callback DOM when custom-scheme redirect is blocked', async () => {
    const ticket = 'ticket_dom_fallback_1234567890123456'
    mockRuntime.onLoadUrl = (state) => {
      state.url = 'https://kb.fjayson.com/api/auth/oidc/callback?code=abc&state=xyz'
      state.domHref = `mobileschedule://auth/callback?ticket=${ticket}`
      state.webContents.emit('did-finish-load')
    }

    const manager = new CloudLoginWindowManager()
    const res = await manager.openAndWait({
      startUrl: 'https://kb.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=abc',
    })

    expect(res.ticket).toBe(ticket)
    expect(mockRuntime.lastWindow?.destroyed).toBe(true)
  })

  it('rejects immediately with readable message when redirected to authError query', async () => {
    mockRuntime.onLoadUrl = (state) => {
      state.url = 'https://kb.fjayson.com/?authError=expired'
      state.webContents.emit('did-navigate', {}, state.url)
    }

    const manager = new CloudLoginWindowManager()
    await expect(
      manager.openAndWait({
        startUrl: 'https://kb.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=abc',
      }),
    ).rejects.toThrow('登录会话已过期或已使用')
    expect(mockRuntime.lastWindow?.destroyed).toBe(true)
  })

  it('validates pure callback/error URL helpers', () => {
    expect(
      extractCloudAuthTicket('mobileschedule://auth/callback?ticket=abcdefghijklmnopqrstuvwx'),
    ).toBe('abcdefghijklmnopqrstuvwx')
    expect(extractCloudAuthTicket('mobileschedule://auth/callback?ticket=short')).toBeNull()
    expect(isCloudOidcCallbackPage('https://kb.fjayson.com/api/auth/oidc/callback?code=1')).toBe(
      true,
    )
    expect(isCloudOidcCallbackPage('https://kb.fjayson.com/')).toBe(false)
    expect(extractCloudAuthError('https://kb.fjayson.com/?authError=verification_failed')).toContain(
      '身份校验未通过',
    )
  })
})
