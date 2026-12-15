import { describe, expect, it } from 'vitest'
import {
  buildDesktopMirrorUrl,
  compareSemverVersions,
  isForceUpdateNotice,
  isNewerVersion,
  parseGithubReleaseUpdate,
  pickDesktopReleaseAssets,
} from '../src/utils/appUpdate.js'

describe('appUpdate helpers', () => {
  it('compares semantic versions with v prefix and prerelease rules', () => {
    expect(compareSemverVersions('v1.9.2', '1.9.1')).toBe(1)
    expect(compareSemverVersions('1.9.1', 'v1.9.1')).toBe(0)
    expect(compareSemverVersions('v1.9.2-rc.1', '1.9.2')).toBe(-1)
    expect(compareSemverVersions('v1.9.2-rc.2', 'v1.9.2-rc.1')).toBe(1)
    expect(isNewerVersion('v1.9.1', '0.1.0')).toBe(true)
    expect(isNewerVersion('v1.9.1', '1.9.1')).toBe(false)
  })

  it('detects force update markers consistently with Android conventions', () => {
    expect(isForceUpdateNotice('> **【强制更新】本版本必须更新。**')).toBe(true)
    expect(isForceUpdateNotice('Please upgrade [FORCE-UPDATE]')).toBe(true)
    expect(isForceUpdateNotice('必须更新以修复数据库迁移')).toBe(true)
    expect(isForceUpdateNotice('常规性能优化与缺陷修复')).toBe(false)
  })

  it('picks setup, portable, zip and checksums assets from GitHub release payload', () => {
    const picked = pickDesktopReleaseAssets([
      {
        name: 'mobileschedule-v1.9.2-arm64-v8a-release.apk',
        browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/a.apk',
        size: 1000,
      },
      {
        name: 'FJNU-Schedule-Setup-1.9.2-x64.exe',
        browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/setup.exe',
        size: 120000000,
      },
      {
        name: 'FJNU-Schedule-Portable-1.9.2-x64.exe',
        browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/portable.exe',
        size: 110000000,
      },
      {
        name: 'FJNU-Schedule-1.9.2-x64.zip',
        browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/app.zip',
        size: 150000000,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/SHA256SUMS.txt',
        size: 512,
      },
    ])

    expect(picked.setupAsset?.kind).toBe('setup')
    expect(picked.setupAsset?.name).toBe('FJNU-Schedule-Setup-1.9.2-x64.exe')
    expect(picked.portableAsset?.kind).toBe('portable')
    expect(picked.zipAsset?.kind).toBe('zip')
    expect(picked.checksumsAsset?.kind).toBe('checksums')
  })

  it('parses full GitHub release payload and rewrites mirror URLs safely', () => {
    const result = parseGithubReleaseUpdate('1.9.1', {
      tag_name: 'v1.9.2',
      name: '福建师范大学课程表 v1.9.2',
      body: '【强制更新】修复桌面端与手机端同步兼容性。',
      html_url: 'https://github.com/F-Jayson/MobileSchedule/releases/tag/v1.9.2',
      published_at: '2026-12-16T08:00:00Z',
      assets: [
        {
          name: 'FJNU-Schedule-Setup-1.9.2-x64.exe',
          browser_download_url: 'https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/FJNU-Schedule-Setup-1.9.2-x64.exe',
          size: 120866392,
        },
      ],
    })

    expect(result.hasUpdate).toBe(true)
    expect(result.forceUpdate).toBe(true)
    expect(result.latestVersion).toBe('1.9.2')
    expect(buildDesktopMirrorUrl(result.setupAsset!.downloadUrl, 'gh-proxy')).toBe(
      'https://gh-proxy.com/https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/FJNU-Schedule-Setup-1.9.2-x64.exe',
    )
    expect(buildDesktopMirrorUrl(result.setupAsset!.downloadUrl, 'ghproxy-net')).toBe(
      'https://ghproxy.net/https://github.com/F-Jayson/MobileSchedule/releases/download/v1.9.2/FJNU-Schedule-Setup-1.9.2-x64.exe',
    )
    expect(buildDesktopMirrorUrl('javascript:alert(1)', 'gh-proxy')).toBe('javascript:alert(1)')
  })
})
