import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WebDavService } from '../src/main/services/webDavService.js'
import { isExternalLinkAllowed } from '../src/main/utils/externalLink.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-round8-electron-'))
  tempDirs.push(dir)
  return dir
}

describe('第 8 轮：外链白名单', () => {
  it('只放行 https 与本机 http', () => {
    expect(isExternalLinkAllowed('https://kb.fjayson.com/help')).toBe(true)
    expect(isExternalLinkAllowed('http://localhost:5175/')).toBe(true)
    expect(isExternalLinkAllowed('http://127.0.0.1:5280/api/health')).toBe(true)
    expect(isExternalLinkAllowed('http://example.com')).toBe(false)
    expect(isExternalLinkAllowed('file:///C:/Windows/System32/calc.exe')).toBe(false)
    expect(isExternalLinkAllowed('javascript:alert(1)')).toBe(false)
    expect(isExternalLinkAllowed('mobileschedule://auth/callback')).toBe(false)
    expect(isExternalLinkAllowed('not a url')).toBe(false)
  })
})

describe('第 8 轮：WebDAV 配置读取与写入', () => {
  it('配置损坏时报告问题而不是静默当成未配置', () => {
    const dir = makeTempDir()
    const configPath = join(dir, 'webdav.json')
    writeFileSync(configPath, '{ this is not json', 'utf8')
    const service = new WebDavService(configPath)

    const config = service.getConfig()
    expect(config.serverUrl).toBe('')
    expect(service.getConfigError()).toContain('已损坏')
    // 原文件保持不动，便于用户或排查者取回
    expect(readFileSync(configPath, 'utf8')).toBe('{ this is not json')
  })

  it('字段类型不符时按格式不正确处理', () => {
    const dir = makeTempDir()
    const configPath = join(dir, 'webdav.json')
    writeFileSync(configPath, JSON.stringify({ serverUrl: 42, username: null }), 'utf8')
    const service = new WebDavService(configPath)

    service.getConfig()
    expect(service.getConfigError()).toContain('格式不正确')
  })

  it('保存配置使用临时文件原子替换，且不留下 .tmp', () => {
    const dir = makeTempDir()
    const configPath = join(dir, 'webdav.json')
    const service = new WebDavService(configPath)

    service.saveConfig({
      serverUrl: 'https://dav.jianguoyun.com/dav/',
      username: 'demo@example.com',
      password: '',
      remoteDir: 'MobileSchedule',
    })

    const saved = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>
    expect(saved.serverUrl).toBe('https://dav.jianguoyun.com/dav')
    expect(saved.remoteDir).toBe('/MobileSchedule/')
    expect(readdirSync(dir)).toEqual(['webdav.json'])

    const reloaded = service.getConfig()
    expect(reloaded.username).toBe('demo@example.com')
    expect(service.getConfigError()).toBeNull()
  })
})
