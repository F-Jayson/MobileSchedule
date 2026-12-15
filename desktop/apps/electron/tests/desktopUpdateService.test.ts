import { describe, expect, it } from 'vitest'
import { checkForDesktopUpdate } from '../src/main/services/desktopUpdateService.js'

describe('desktopUpdateService', () => {
  it('parses latest release and desktop installer/portable assets', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.9.2',
          name: '福建师范大学课程表 v1.9.2',
          body: '常规维护更新',
          html_url: 'https://github.com/F-Jayson/MobileSchedule/releases/tag/v1.9.2',
          published_at: '2026-12-16T10:00:00Z',
          assets: [
            {
              name: 'FJNU-Schedule-Setup-1.9.2-x64.exe',
              browser_download_url:
                'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/FJNU-Schedule-Setup-1.9.2-x64.exe',
              size: 120000000,
            },
            {
              name: 'FJNU-Schedule-Portable-1.9.2-x64.exe',
              browser_download_url:
                'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/FJNU-Schedule-Portable-1.9.2-x64.exe',
              size: 110000000,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )

    const result = await checkForDesktopUpdate({
      currentVersion: '0.1.0',
      fetchFn: fakeFetch,
    })
    expect(result.hasUpdate).toBe(true)
    expect(result.latestVersion).toBe('1.9.2')
    expect(result.setupAsset?.name).toBe('FJNU-Schedule-Setup-1.9.2-x64.exe')
    expect(result.portableAsset?.name).toBe('FJNU-Schedule-Portable-1.9.2-x64.exe')
  })

  it('reports friendly error on 404 or server failure', async () => {
    await expect(
      checkForDesktopUpdate({
        currentVersion: '1.9.1',
        fetchFn: async () => new Response('Not Found', { status: 404 }),
      }),
    ).rejects.toThrow('暂无已发布的桌面版本')

    await expect(
      checkForDesktopUpdate({
        currentVersion: '1.9.1',
        fetchFn: async () => new Response('Bad Gateway', { status: 502 }),
      }),
    ).rejects.toThrow('HTTP 502')
  })
})
