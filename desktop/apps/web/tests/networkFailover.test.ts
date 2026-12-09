import { describe, expect, it } from 'vitest'

import {
  buildSwitchedOriginUrl,
  getSiteOrigins,
  sanitizeHttpOrigin,
} from '../src/utils/networkFailover'
import { installBrowserShim } from './browserShim'

describe('sanitizeHttpOrigin', () => {
  it('只接受 http/https 的纯来源', () => {
    expect(sanitizeHttpOrigin('https://kb.fjayson.com')).toBe('https://kb.fjayson.com')
    expect(sanitizeHttpOrigin('http://127.0.0.1:5175')).toBe('http://127.0.0.1:5175')
    expect(sanitizeHttpOrigin('https://kb.fjayson.com/path')).toBeNull()
    expect(sanitizeHttpOrigin('https://kb.fjayson.com?a=1')).toBeNull()
    expect(sanitizeHttpOrigin('javascript:alert(1)')).toBeNull()
    expect(sanitizeHttpOrigin('data:text/html,hi')).toBeNull()
    expect(sanitizeHttpOrigin('https://user:pass@kb.fjayson.com')).toBeNull()
    expect(sanitizeHttpOrigin(null)).toBeNull()
    expect(sanitizeHttpOrigin('')).toBeNull()
  })
})

describe('getSiteOrigins', () => {
  it('在主域名上把备用域名作为切换目标', () => {
    installBrowserShim('https://kb.fjayson.com/schedule')
    const origins = getSiteOrigins({
      primaryOrigin: 'https://kb.fjayson.com',
      fallbackOrigin: 'https://cdn-kb.fjayson.com',
    } as never)
    expect(origins.primaryOrigin).toBe('https://kb.fjayson.com')
    expect(origins.fallbackOrigin).toBe('https://cdn-kb.fjayson.com')
    expect(origins.alternateOrigin).toBe('https://cdn-kb.fjayson.com')
    expect(origins.isFallbackSite).toBe(false)
  })

  it('在备用域名上把主域名作为切换目标', () => {
    installBrowserShim('https://cdn-kb.fjayson.com/')
    const origins = getSiteOrigins({
      primaryOrigin: 'https://kb.fjayson.com',
      fallbackOrigin: 'https://cdn-kb.fjayson.com',
    } as never)
    expect(origins.alternateOrigin).toBe('https://kb.fjayson.com')
    expect(origins.isFallbackSite).toBe(true)
  })

  it('服务端下发非法来源时回退到默认主域名', () => {
    installBrowserShim('https://kb.fjayson.com/')
    const origins = getSiteOrigins({
      primaryOrigin: 'javascript:alert(1)',
      fallbackOrigin: 'https://cdn-kb.fjayson.com',
    } as never)
    expect(origins.primaryOrigin).toBe('https://kb.fjayson.com')
  })

  it('完全没有状态时按当前域名推断', () => {
    installBrowserShim('https://cdn-kb.fjayson.com/x?y=1')
    const origins = getSiteOrigins(null)
    expect(origins.currentOrigin).toBe('https://cdn-kb.fjayson.com')
    expect(origins.fallbackOrigin).toBe('https://cdn-kb.fjayson.com')
    expect(origins.alternateOrigin).toBe('https://kb.fjayson.com')
  })
})

describe('buildSwitchedOriginUrl', () => {
  it('保留当前路径、查询与片段', () => {
    installBrowserShim('https://kb.fjayson.com/schedule?week=3#top')
    expect(buildSwitchedOriginUrl('https://cdn-kb.fjayson.com')).toBe(
      'https://cdn-kb.fjayson.com/schedule?week=3#top',
    )
  })

  it('非法目标回退到当前来源，避免跳到 javascript: 之类的地址', () => {
    installBrowserShim('https://kb.fjayson.com/schedule?week=3#top')
    expect(buildSwitchedOriginUrl('javascript:alert(1)')).toBe(
      'https://kb.fjayson.com/schedule?week=3#top',
    )
  })
})
