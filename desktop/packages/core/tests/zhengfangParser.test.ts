import { describe, expect, it } from 'vitest'
import {
  buildZhengfangPostBody,
  parseZhengfangKbListResponse,
  parseZhengfangSectionRange,
  parseZhengfangWeeks,
} from '../src/index.js'

describe('ZhengfangScheduleParser (FJNU)', () => {
  it('parses section ranges, odd/even/combined weeks, and post body accurately', () => {
    expect(buildZhengfangPostBody({ yearStart: 2026, term: 1 })).toBe('xnm=2026&xqm=3')
    expect(buildZhengfangPostBody({ yearStart: 2026, term: 2 })).toBe('xnm=2026&xqm=12')

    expect(parseZhengfangSectionRange('1-2节')).toEqual([1, 2])
    expect(parseZhengfangSectionRange('5节')).toEqual([5, 5])
    expect(parseZhengfangSectionRange('bad')).toBeNull()

    expect(parseZhengfangWeeks('1-6周')).toEqual([1, 2, 3, 4, 5, 6])
    expect(parseZhengfangWeeks('1-7周(单)')).toEqual([1, 3, 5, 7])
    expect(parseZhengfangWeeks('2-6周(双),9周,11-12周')).toEqual([2, 4, 6, 9, 11, 12])
  })

  it('parses FJNU kbList JSON and validates term consistency', () => {
    const raw = JSON.stringify({
      xsxx: { XNM: '2026', XQM: '3', XNMC: '2026-2027', XQMMC: '1' },
      kbList: [
        {
          kcmc: '编译原理',
          xm: '陈教授',
          cdmc: '旗山理工2-302',
          xqj: '2',
          jc: '3-4节',
          zcd: '1-16周(双)',
          jxb_id: 'JXB001',
        },
        {
          kcmc: '软件测试',
          xm: '林老师',
          cdmc: '笃行1-105',
          xqj: '4',
          jc: '5-6节',
          zcd: '1-8周,10-12周',
        },
      ],
    })

    const parsed = parseZhengfangKbListResponse(raw, { yearStart: 2026, term: 1 })
    expect(parsed.sourceTermLabel).toBe('2026-2027 学年第 1 学期')
    expect(parsed.scope.sourceTermId).toBe('xnm=2026;xqm=3')
    expect(parsed.candidates).toHaveLength(2)
    expect(parsed.candidates[0].draft.weeks).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
    expect(parsed.candidates[0].sourceEntryId).toBe('JXB001')

    expect(() =>
      parseZhengfangKbListResponse(raw, { yearStart: 2026, term: 2 }),
    ).toThrow('不一致')
    expect(() => parseZhengfangKbListResponse('<html>login_slogin</html>')).toThrow('登录状态已失效')
  })
})
