import type { ArrangementDraft, SourceScope } from '../models/schedule.js'

export const FJNU_SCHOOL_ID = 'fjnu'
export const FJNU_SOURCE_ID = 'fjnu-zhengfang-web'
export const FJNU_ZHENGFANG_LOGIN_URL =
  'https://jwglxt.fjnu.edu.cn/jwglxt/xtgl/login_slogin.html'
export const FJNU_ZHENGFANG_SCHEDULE_URL =
  'https://jwglxt.fjnu.edu.cn/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151'

export interface ZhengfangTerm {
  yearStart: number
  term: 1 | 2
}

export type ZhengfangParseErrorCode =
  | 'LOGIN_REQUIRED'
  | 'NON_SCHEDULE_RESPONSE'
  | 'MALFORMED_JSON'
  | 'EMPTY_SCHEDULE'
  | 'SOURCE_TERM_MISMATCH'
  | 'INVALID_SECTION_FORMAT'
  | 'INVALID_WEEK_FORMAT'
  | 'MISSING_REQUIRED_FIELD'

export interface ZhengfangParseDiagnostic {
  code: ZhengfangParseErrorCode
  rowIndex?: number
  field?: string
  message: string
}

export interface ParsedZhengfangCandidate {
  rowIndex: number
  sourceEntryId: string | null
  draft: ArrangementDraft
}

export interface ParsedZhengfangSchedule {
  scope: SourceScope
  sourceTermLabel: string
  reportedRowCount: number
  candidates: ParsedZhengfangCandidate[]
  diagnostics: ZhengfangParseDiagnostic[]
}

export interface ImportPreviewSummary {
  previewId: string
  semesterId: number
  scope: SourceScope
  sourceTermLabel: string
  reportedRowCount: number
  candidateCount: number
  previousImportedCount: number
  preservedManualCount: number
  candidates: ParsedZhengfangCandidate[]
  diagnostics: ZhengfangParseDiagnostic[]
}

export interface ImportCommitReceipt {
  batchId: string
  semesterId: number
  savedCount: number
  removedCount: number
  committedAt: number
  /** 同一教务学期被改绑到新本地学期时，原学期被清理的绑定来源（用于提示用户）。 */
  reboundFromSemesterId?: number
  /** 换绑时从原学期清掉的课程条数（这些课程随旧批次一并删除）。 */
  reboundClearedCourseCount?: number
}

export function zhengfangXqm(term: 1 | 2): number {
  return term === 1 ? 3 : 12
}

export function currentZhengfangTerm(now: Date = new Date()): ZhengfangTerm {
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  if (month === 1) return { yearStart: year - 1, term: 1 }
  if (month >= 2 && month <= 8) return { yearStart: year - 1, term: 2 }
  return { yearStart: year, term: 1 }
}

export function formatZhengfangTermLabel(term: ZhengfangTerm): string {
  return `${term.yearStart}-${term.yearStart + 1} 学年第 ${term.term} 学期`
}

export function buildZhengfangPostBody(term: ZhengfangTerm): string {
  return `xnm=${term.yearStart}&xqm=${zhengfangXqm(term.term)}`
}

export function parseZhengfangSectionRange(raw: string): [number, number] | null {
  const cleaned = raw.trim()
  const rangeMatch = /^(\d+)\s*[-－—~～]\s*(\d+)\s*节?$/.exec(cleaned)
  if (rangeMatch) {
    const start = Number(rangeMatch[1])
    const end = Number(rangeMatch[2])
    if (start >= 1 && end >= start) return [start, end]
    return null
  }
  const singleMatch = /^(\d+)\s*节?$/.exec(cleaned)
  if (singleMatch) {
    const sec = Number(singleMatch[1])
    if (sec >= 1) return [sec, sec]
  }
  return null
}

export function parseZhengfangWeeks(raw: string): number[] | null {
  const tokens = raw
    .split(/[,，、;；]/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) return null

  const weeks = new Set<number>()
  const pattern = /^(\d+)(?:\s*[-－—~～]\s*(\d+))?\s*周?(?:\s*[（(]\s*(单|双)\s*[）)])?$/

  for (const token of tokens) {
    const match = pattern.exec(token)
    if (!match) return null
    const start = Number(match[1])
    const end = match[2] ? Number(match[2]) : start
    const parity = match[3]
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 60) {
      return null
    }
    for (let w = start; w <= end; w += 1) {
      if (parity === '单' && w % 2 === 0) continue
      if (parity === '双' && w % 2 === 1) continue
      weeks.add(w)
    }
  }

  const sorted = Array.from(weeks).sort((a, b) => a - b)
  return sorted.length > 0 ? sorted : null
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

/**
 * 解析福建师范大学正方教务系统 xskbcx_cxXsKb 接口返回的 JSON 响应。
 */
export function parseZhengfangKbListResponse(
  rawJson: string,
  selectedTerm?: ZhengfangTerm,
): ParsedZhengfangSchedule {
  const trimmed = rawJson.trim()
  if (trimmed.startsWith('<') || trimmed.includes('login_slogin')) {
    throw new Error('登录状态已失效，请先在教务窗口完成登录后再读取课表')
  }

  let root: unknown
  try {
    root = JSON.parse(trimmed)
  } catch {
    throw new Error('教务返回内容不是有效的 JSON 格式')
  }

  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('教务响应结构无法识别（缺少课表对象）')
  }

  const record = root as Record<string, unknown>
  const kbList = record['kbList']
  if (!Array.isArray(kbList)) {
    throw new Error('教务响应中未找到 kbList 课表字段，请确认已成功登录教务系统')
  }
  if (kbList.length === 0) {
    throw new Error('当前所选学年学期课表为空，请核对学年与学期选择')
  }

  const xsxx =
    record['xsxx'] && typeof record['xsxx'] === 'object'
      ? (record['xsxx'] as Record<string, unknown>)
      : null

  const echoedXnm = asTrimmedString(xsxx?.['XNM'])
  const echoedXqm = asTrimmedString(xsxx?.['XQM'])
  if (selectedTerm) {
    if (echoedXnm && echoedXnm !== String(selectedTerm.yearStart)) {
      throw new Error(`返回课表学年（${echoedXnm}）与所选学年（${selectedTerm.yearStart}）不一致`)
    }
    if (echoedXqm && echoedXqm !== String(zhengfangXqm(selectedTerm.term))) {
      throw new Error('返回课表学期与所选学期不一致，请重新选择后读取')
    }
  }

  const effectiveXnm = echoedXnm ?? (selectedTerm ? String(selectedTerm.yearStart) : 'unknown')
  const effectiveXqm = echoedXqm ?? (selectedTerm ? String(zhengfangXqm(selectedTerm.term)) : 'unknown')
  const xnmc = asTrimmedString(xsxx?.['XNMC'])
  const xqmmc = asTrimmedString(xsxx?.['XQMMC'])
  const sourceTermLabel =
    xnmc && xqmmc
      ? `${xnmc} 学年第 ${xqmmc} 学期`
      : selectedTerm
        ? formatZhengfangTermLabel(selectedTerm)
        : `学年 ${effectiveXnm} / 学期 ${effectiveXqm}`

  const candidates: ParsedZhengfangCandidate[] = []
  const diagnostics: ZhengfangParseDiagnostic[] = []

  kbList.forEach((rawRow, rowIndex) => {
    if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
      diagnostics.push({
        code: 'MISSING_REQUIRED_FIELD',
        rowIndex,
        message: `第 ${rowIndex + 1} 条课程记录格式异常，已跳过`,
      })
      return
    }
    const row = rawRow as Record<string, unknown>
    const name = asTrimmedString(row['kcmc'])
    const dayRaw = asTrimmedString(row['xqj'])
    const jcRaw = asTrimmedString(row['jc'])
    const zcdRaw = asTrimmedString(row['zcd'])

    if (!name || !dayRaw || !jcRaw || !zcdRaw) {
      diagnostics.push({
        code: 'MISSING_REQUIRED_FIELD',
        rowIndex,
        message: `第 ${rowIndex + 1} 条课程缺少必填字段（课程名/星期/节次/周次）`,
      })
      return
    }

    const dayOfWeek = Number(dayRaw)
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) {
      diagnostics.push({
        code: 'MISSING_REQUIRED_FIELD',
        rowIndex,
        field: 'xqj',
        message: `《${name}》星期字段非法：${dayRaw}`,
      })
      return
    }

    const sections = parseZhengfangSectionRange(jcRaw)
    if (!sections) {
      diagnostics.push({
        code: 'INVALID_SECTION_FORMAT',
        rowIndex,
        field: 'jc',
        message: `《${name}》节次格式无法解析：${jcRaw}`,
      })
      return
    }

    const weeks = parseZhengfangWeeks(zcdRaw)
    if (!weeks) {
      diagnostics.push({
        code: 'INVALID_WEEK_FORMAT',
        rowIndex,
        field: 'zcd',
        message: `《${name}》周次格式无法解析：${zcdRaw}`,
      })
      return
    }

    const sourceEntryId = asTrimmedString(row['jxb_id']) ?? asTrimmedString(row['kch_id'])

    candidates.push({
      rowIndex,
      sourceEntryId,
      draft: {
        name,
        teacher: asTrimmedString(row['xm']),
        location: asTrimmedString(row['cdmc']),
        dayOfWeek,
        startSection: sections[0],
        endSection: sections[1],
        weeks,
      },
    })
  })

  if (candidates.length === 0) {
    throw new Error('未能从正方课表响应中解析出任何有效课程记录')
  }

  return {
    scope: {
      schoolId: FJNU_SCHOOL_ID,
      sourceId: FJNU_SOURCE_ID,
      sourceTermId: `xnm=${effectiveXnm};xqm=${effectiveXqm}`,
    },
    sourceTermLabel,
    reportedRowCount: kbList.length,
    candidates,
    diagnostics,
  }
}
