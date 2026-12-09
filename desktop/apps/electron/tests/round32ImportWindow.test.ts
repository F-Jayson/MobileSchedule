import { describe, expect, it } from 'vitest'
import { ALLOWED_IMPORT_HOSTS, isAllowedImportNavigation } from '../src/main/utils/importNavigation.js'

describe('教务导入窗口导航白名单', () => {
  it('只放行正方教务站点的 HTTPS 地址', () => {
    expect(isAllowedImportNavigation('https://jwglxt.fjnu.edu.cn/jwglxt/xtgl/login_slogin.html')).toBe(true)
    expect(isAllowedImportNavigation('https://JWGLXT.FJNU.EDU.CN/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151')).toBe(
      true,
    )
  })

  it('拒绝明文 HTTP、其它主机与非 HTTP 协议', () => {
    expect(isAllowedImportNavigation('http://jwglxt.fjnu.edu.cn/jwglxt/xtgl/login_slogin.html')).toBe(false)
    expect(isAllowedImportNavigation('https://evil.example.com/jwglxt/xtgl/login_slogin.html')).toBe(false)
    expect(isAllowedImportNavigation('https://jwglxt.fjnu.edu.cn.evil.example.com/login')).toBe(false)
    expect(isAllowedImportNavigation('javascript:alert(1)')).toBe(false)
    expect(isAllowedImportNavigation('file:///C:/Windows/System32/calc.exe')).toBe(false)
    expect(isAllowedImportNavigation('mobileschedule://auth/callback?ticket=1')).toBe(false)
  })

  it('无法解析的输入一律拒绝', () => {
    expect(isAllowedImportNavigation('')).toBe(false)
    expect(isAllowedImportNavigation('not a url')).toBe(false)
  })

  it('白名单只包含教务站点本身', () => {
    expect([...ALLOWED_IMPORT_HOSTS]).toEqual(['jwglxt.fjnu.edu.cn'])
  })
})
