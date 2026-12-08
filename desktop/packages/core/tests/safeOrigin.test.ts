import { describe, expect, it } from 'vitest'
import { sanitizeHttpOrigin } from '../src/utils/safeOrigin.js'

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
