import { describe, expect, it } from 'vitest'
import {
  isSafeCloudOrigin,
  normalizeCloudOrigin,
  sanitizeHttpOrigin,
} from '../src/utils/safeOrigin.js'

describe('第 8 轮：站点来源白名单', () => {
  it('接受干净的 https / http 来源', () => {
    expect(sanitizeHttpOrigin('https://kb.fjayson.com')).toBe('https://kb.fjayson.com')
    expect(sanitizeHttpOrigin('  https://cdn-kb.fjayson.com/  ')).toBe('https://cdn-kb.fjayson.com')
    expect(sanitizeHttpOrigin('http://127.0.0.1:5175')).toBe('http://127.0.0.1:5175')
  })

  it('拒绝非 http(s) 协议与带账号信息的来源', () => {
    expect(sanitizeHttpOrigin('javascript:alert(1)')).toBeNull()
    expect(sanitizeHttpOrigin('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(sanitizeHttpOrigin('file:///C:/Windows')).toBeNull()
    expect(sanitizeHttpOrigin('https://user:pass@kb.fjayson.com')).toBeNull()
  })

  it('拒绝相对路径、带路径/查询的来源与空值', () => {
    expect(sanitizeHttpOrigin('/api/health')).toBeNull()
    expect(sanitizeHttpOrigin('https://kb.fjayson.com/api/health')).toBeNull()
    expect(sanitizeHttpOrigin('https://kb.fjayson.com/?x=1')).toBeNull()
    expect(sanitizeHttpOrigin('')).toBeNull()
    expect(sanitizeHttpOrigin(null)).toBeNull()
    expect(sanitizeHttpOrigin(undefined)).toBeNull()
  })
})

describe('云账号服务来源校验（isSafeCloudOrigin / normalizeCloudOrigin）', () => {
  it('接受公网 https 来源与回环地址上的 http 来源', () => {
    expect(isSafeCloudOrigin('https://kb.fjayson.com')).toBe(true)
    expect(isSafeCloudOrigin('  https://cdn-kb.fjayson.com/  ')).toBe(true)
    expect(isSafeCloudOrigin('https://kb.fjayson.com:8443')).toBe(true)
    expect(isSafeCloudOrigin('http://localhost:5175')).toBe(true)
    expect(isSafeCloudOrigin('http://127.0.0.1:8787')).toBe(true)
    expect(isSafeCloudOrigin('http://[::1]:5175')).toBe(true)
  })

  it('拒绝非回环地址上的明文 http 来源', () => {
    expect(isSafeCloudOrigin('http://kb.fjayson.com')).toBe(false)
    expect(isSafeCloudOrigin('http://192.168.1.10:8787')).toBe(false)
    expect(isSafeCloudOrigin('http://localhost.evil.com')).toBe(false)
  })

  it('拒绝非 http(s) 协议、带账号密码与带 hash 的来源', () => {
    expect(isSafeCloudOrigin('javascript:alert(1)')).toBe(false)
    expect(isSafeCloudOrigin('file:///etc/passwd')).toBe(false)
    expect(isSafeCloudOrigin('wss://kb.fjayson.com')).toBe(false)
    expect(isSafeCloudOrigin('https://user:pass@kb.fjayson.com')).toBe(false)
    expect(isSafeCloudOrigin('https://kb.fjayson.com/#/sync')).toBe(false)
  })

  it('拒绝带路径/查询、相对路径与空值', () => {
    expect(isSafeCloudOrigin('/api/sync')).toBe(false)
    expect(isSafeCloudOrigin('https://kb.fjayson.com/api/sync')).toBe(false)
    expect(isSafeCloudOrigin('https://kb.fjayson.com/?x=1')).toBe(false)
    expect(isSafeCloudOrigin('')).toBe(false)
    expect(isSafeCloudOrigin('   ')).toBe(false)
  })

  it('normalizeCloudOrigin 返回去除末尾斜杠的 origin', () => {
    expect(normalizeCloudOrigin('  https://kb.fjayson.com/  ')).toBe('https://kb.fjayson.com')
    expect(normalizeCloudOrigin('https://KB.Fjayson.com')).toBe('https://kb.fjayson.com')
    expect(normalizeCloudOrigin('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787')
    expect(normalizeCloudOrigin('http://[::1]:5175')).toBe('http://[::1]:5175')
  })

  it('normalizeCloudOrigin 校验失败时抛出带中文原因的明确错误', () => {
    expect(() => normalizeCloudOrigin('')).toThrow(/云服务地址不合法：地址不能为空/)
    expect(() => normalizeCloudOrigin('not a url')).toThrow(/不是合法的 URL 地址/)
    expect(() => normalizeCloudOrigin('https://user:pass@kb.fjayson.com')).toThrow(
      /不允许在地址中包含用户名或密码/,
    )
    expect(() => normalizeCloudOrigin('https://kb.fjayson.com/#/sync')).toThrow(
      /不允许包含 # 片段/,
    )
    expect(() => normalizeCloudOrigin('https://kb.fjayson.com/api/sync')).toThrow(
      /只接受根路径/,
    )
    expect(() => normalizeCloudOrigin('http://kb.fjayson.com')).toThrow(
      /只允许 https 协议，或 http 协议的本地回环地址/,
    )
    expect(() => normalizeCloudOrigin('ftp://kb.fjayson.com')).toThrow(
      /只允许 https 协议，或 http 协议的本地回环地址/,
    )
  })
})
