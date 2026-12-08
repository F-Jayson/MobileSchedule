import type { CourseArrangement } from '../models/schedule.js'
import {
  FJNU_SCHOOL_ID,
  currentZhengfangTerm,
  formatZhengfangTermLabel,
  parseZhengfangSectionRange,
  parseZhengfangWeeks,
  type ParsedZhengfangCandidate,
  type ParsedZhengfangSchedule,
  type ZhengfangParseDiagnostic,
} from './zhengfangParser.js'

export const FJNU_CLASS_JSONL_SOURCE_ID = 'fjnu-class-jsonl'

/**
 * 单文件解析上限：JSONL 会被整份读入内存并逐行建对象，50MB 级文件可轻松膨胀到数百 MB。
 * 超出上限时直接报错并提示拆分，避免主进程/服务端因一次性驻留而 OOM。
 */
export const MAX_CLASS_JSONL_BYTES = 64 * 1024 * 1024
export const MAX_CLASS_JSONL_LINES = 200_000

/** 由 JSONL 内容或文件名推断出的档案学期元信息 */
export interface InferredArchiveTerm {
  /** 学期唯一标识，格式为 "YYYY-<1|2>"，如 "2026-1" */
  termKey: string
  /** 学年起始年，如 "2026-1" 对应 2026（即 2026-2027 学年） */
  yearStart: number
  /** 学期序号：1=秋季学期，2=春季学期 */
  term: 1 | 2
  /** 人类可读学期标签，如 "2026-2027 学年第 1 学期" */
  termLabel: string
}

/** 生成学期唯一标识（如 2026 + 1 => "2026-1"） */
export function buildArchiveTermKey(yearStart: number, term: 1 | 2): string {
  return `${yearStart}-${term}`
}

/** 生成人类可读学期标签（如 "2026-2027 学年第 1 学期"） */
export function formatArchiveTermLabel(yearStart: number, term: 1 | 2): string {
  return formatZhengfangTermLabel({ yearStart, term })
}

/** 解析学期标识（支持 "2026-1" / "2026_1" / "2026-2027-1" / "2026-1学期"） */
export function parseArchiveTermKey(
  termKey: string,
): { yearStart: number; term: 1 | 2 } | null {
  const cleaned = termKey.trim()
  if (!cleaned) return null
  const rangeMatch = /^(\d{4})\s*[-－—_]\s*(\d{4})\s*[-－—_]\s*([12])\s*(?:学期)?$/.exec(cleaned)
  if (rangeMatch) {
    return { yearStart: Number(rangeMatch[1]), term: Number(rangeMatch[3]) as 1 | 2 }
  }
  const singleMatch = /^(\d{4})\s*[-－—_]?\s*([12])\s*(?:学期)?$/.exec(cleaned)
  if (singleMatch) {
    return { yearStart: Number(singleMatch[1]), term: Number(singleMatch[2]) as 1 | 2 }
  }
  return null
}

function buildInferredArchiveTerm(yearStart: number, term: 1 | 2): InferredArchiveTerm {
  return {
    termKey: buildArchiveTermKey(yearStart, term),
    yearStart,
    term,
    termLabel: formatArchiveTermLabel(yearStart, term),
  }
}

/** 兼容正方 xqm：'3' => 秋季(1)、'12' => 春季(2)、'1'/'2' => 1/2 */
function normalizeArchiveTerm(raw: unknown): 1 | 2 | null {
  const text = asCleanText(raw)
  if (!text) return null
  if (text === '3') return 1
  if (text === '12') return 2
  if (text === '1') return 1
  if (text === '2') return 2
  return null
}

function normalizeArchiveYearStart(raw: unknown): number | null {
  const text = asCleanText(raw)
  if (!text) return null
  const matched = /(?:19|20)\d{2}/.exec(text)
  if (matched) {
    const year = Number(matched[0])
    if (Number.isInteger(year) && year >= 1900 && year <= 2098) return year
  }
  return null
}

const ARCHIVE_YEAR_FIELDS = [
  'xnm',
  'academic_year',
  'academicYear',
  'yearStart',
  'year_start',
  'xn',
] as const

const ARCHIVE_TERM_FIELDS = ['xqm', 'term', 'termNo', 'term_no', 'xq'] as const

/** 从 JSONL 记录内容中提取学年/学期（读取前若干行，命中即返回） */
function inferArchiveTermFromContent(rawText: string): { yearStart: number; term: 1 | 2 } | null {
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/)
  let yearStart: number | null = null
  let term: 1 | 2 | null = null
  let scanned = 0

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    scanned += 1
    if (scanned > 400) break
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
    const obj = parsed as Record<string, unknown>

    if (yearStart === null) {
      for (const field of ARCHIVE_YEAR_FIELDS) {
        const candidate = normalizeArchiveYearStart(obj[field])
        if (candidate !== null) {
          yearStart = candidate
          break
        }
      }
    }
    if (term === null) {
      for (const field of ARCHIVE_TERM_FIELDS) {
        const candidate = normalizeArchiveTerm(obj[field])
        if (candidate !== null) {
          term = candidate
          break
        }
      }
    }
    if (yearStart !== null && term !== null) break
  }

  if (yearStart === null || term === null) return null
  return { yearStart, term }
}

/** 从文件名推断学期（如 timetables-2026-1.jsonl、2025-2026-2、2025-2026学年第2学期） */
export function inferArchiveTermFromFileName(
  sourceName: string,
): { yearStart: number; term: 1 | 2 } | null {
  const cleaned = (sourceName || '').replace(/\\/g, '/').split('/').pop() ?? sourceName
  if (!cleaned.trim()) return null

  // 1) 学年区间 + 学期：2025-2026-2 / 2025-2026 学年第 2 学期 / 2025_2026_02
  const rangeStrict =
    /(20\d{2})\s*[-－—_~至]\s*(20\d{2})\s*(?:学年)?\s*[-－—_/\s]*第?\s*([12])\s*学期?/.exec(cleaned)
  if (rangeStrict) {
    return { yearStart: Number(rangeStrict[1]), term: Number(rangeStrict[3]) as 1 | 2 }
  }
  const rangeLoose = /(20\d{2})\s*[-－—_]\s*(20\d{2})\s*[-－—_]\s*([12])(?!\d)/.exec(cleaned)
  if (rangeLoose) {
    return { yearStart: Number(rangeLoose[1]), term: Number(rangeLoose[3]) as 1 | 2 }
  }
  // 2) 单学年 + 学期：timetables-2026-1.jsonl / 2026_2 / 2024学年_第2学期 / 2026年第1学期
  const single =
    /(?:^|[^\d])(20\d{2})\s*(?:学年)?\s*[-－—_]*\s*第?\s*([12])\s*(?:学期)?(?!\d)/.exec(cleaned)
  if (single) {
    return { yearStart: Number(single[1]), term: Number(single[2]) as 1 | 2 }
  }
  return null
}

/**
 * 推断某份全校课表 JSONL 的所属学期：
 * 1. 优先读取记录内的 xnm/academic_year/academicYear 与 xqm/term（兼容正方 3/12/1/2 口径）；
 * 2. 内容缺失时回退到文件名匹配（timetables-2026-1.jsonl、2025-2026-2 等）；
 * 3. 仍无法推断时兜底使用当前正方学期，保证始终返回可用学期元信息。
 */
export function inferArchiveTermFromJsonl(rawText: string, sourceName?: string): InferredArchiveTerm {
  const inferred = tryInferArchiveTermFromJsonl(rawText, sourceName)
  if (inferred) return inferred
  const fallback = currentZhengfangTerm()
  return buildInferredArchiveTerm(fallback.yearStart, fallback.term)
}

/** 与 inferArchiveTermFromJsonl 相同，但无法推断时返回 null（不兜底当前学期，供解析器使用） */
export function tryInferArchiveTermFromJsonl(
  rawText: string,
  sourceName?: string,
): InferredArchiveTerm | null {
  const fromContent = inferArchiveTermFromContent(rawText)
  if (fromContent) return buildInferredArchiveTerm(fromContent.yearStart, fromContent.term)

  if (sourceName) {
    const fromName = inferArchiveTermFromFileName(sourceName)
    if (fromName) return buildInferredArchiveTerm(fromName.yearStart, fromName.term)
  }
  return null
}

export interface ClassTimetableSummary {
  key: string
  classId: string
  className: string
  gradeId: string
  collegeName: string
  majorName: string
  campus: string
  courseCount: number
}

export interface ClassTimetableCourseRaw {
  course_id?: string | null
  title?: string | null
  teacher?: string | null
  class_name?: string | null
  weekday?: number | string | null
  sessions?: string | null
  list_sessions?: number[] | null
  weeks?: string | null
  list_weeks?: number[] | null
  place?: string | null
}

export interface ClassTimetableEntry extends ClassTimetableSummary {
  courses: ClassTimetableCourseRaw[]
}

export interface ParsedClassTimetableArchive {
  totalClasses: number
  classesWithCourses: number
  colleges: string[]
  entries: ClassTimetableEntry[]
  /** 由内容/文件名推断出的档案学期元信息（多学期档案库用于生成 termKey） */
  inferredTerm?: InferredArchiveTerm
}

export interface SchoolClassScheduleDetail {
  summary: ClassTimetableSummary
  courses: CourseArrangement[]
  diagnosticsCount: number
  maxWeek: number
}

function asCleanText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

/**
 * 解析 zfn_api 生成的全校班级课表 JSONL（每行一个班级对象）
 * @param options.sourceName 可选来源文件名，用于内容缺失学期字段时从文件名推断学期
 */
export function parseClassTimetablesJsonl(
  rawText: string,
  options?: { sourceName?: string },
): ParsedClassTimetableArchive {
  if (rawText.length > MAX_CLASS_JSONL_BYTES) {
    const sizeMb = Math.ceil(rawText.length / (1024 * 1024))
    throw new Error(
      `课表文件过大（约 ${sizeMb} MB），单文件上限 ${MAX_CLASS_JSONL_BYTES / (1024 * 1024)} MB，请按学院或年级拆分后再导入`,
    )
  }
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines.length > MAX_CLASS_JSONL_LINES) {
    throw new Error(
      `课表文件行数过多（${lines.length} 行），单文件上限 ${MAX_CLASS_JSONL_LINES} 行，请按学院或年级拆分后再导入`,
    )
  }
  const entries: ClassTimetableEntry[] = []
  const collegeSet = new Set<string>()
  let totalClasses = 0

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue

    const obj = parsed as Record<string, unknown>
    const key = asCleanText(obj['key']) || asCleanText(obj['class_id'])
    const className = asCleanText(obj['class_name'])
    if (!key || !className) continue

    totalClasses += 1
    const rawCourses = Array.isArray(obj['courses'])
      ? (obj['courses'] as ClassTimetableCourseRaw[])
      : []
    const collegeName = asCleanText(obj['college_name']) || '未分类学院'
    if (rawCourses.length > 0) {
      collegeSet.add(collegeName)
    }

    entries.push({
      key,
      classId: asCleanText(obj['class_id']) || key,
      className,
      gradeId: asCleanText(obj['grade_id']),
      collegeName,
      majorName: asCleanText(obj['major_name']),
      campus: asCleanText(obj['campus']),
      courseCount: rawCourses.length,
      courses: rawCourses,
    })
  }

  if (entries.length === 0) {
    throw new Error('未能从 JSONL 文件中识别到任何班级课表记录，请确认选择的是 timetables-*.jsonl 文件')
  }

  entries.sort(
    (a, b) =>
      b.courseCount - a.courseCount ||
      a.collegeName.localeCompare(b.collegeName) ||
      a.className.localeCompare(b.className),
  )

  const archive: ParsedClassTimetableArchive = {
    totalClasses,
    classesWithCourses: entries.filter((e) => e.courseCount > 0).length,
    colleges: Array.from(collegeSet).sort(),
    entries,
  }
  const inferredTerm = tryInferArchiveTermFromJsonl(rawText, options?.sourceName)
  if (inferredTerm) {
    archive.inferredTerm = inferredTerm
  }
  return archive
}

/** 将某个选定班级的 zfn_api 标准化课程列表转换为统一导入结构，直接复用两阶段差异预览与事务落库 */
export function convertClassEntryToParsedSchedule(
  entry: ClassTimetableEntry,
): ParsedZhengfangSchedule {
  if (entry.courses.length === 0) {
    throw new Error(`班级「${entry.className}」暂无排课记录，无法导入`)
  }

  const candidates: ParsedZhengfangCandidate[] = []
  const diagnostics: ZhengfangParseDiagnostic[] = []

  entry.courses.forEach((course, rowIndex) => {
    const title = asCleanText(course.title)
    const weekday = Number(course.weekday)
    if (!title || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      diagnostics.push({
        code: 'MISSING_REQUIRED_FIELD',
        rowIndex,
        message: `第 ${rowIndex + 1} 条课程缺少有效名称或星期，已跳过`,
      })
      return
    }

    let startSection: number | null = null
    let endSection: number | null = null
    if (Array.isArray(course.list_sessions) && course.list_sessions.length > 0) {
      const sorted = Array.from(new Set(course.list_sessions.map(Number)))
        .filter((n) => Number.isInteger(n) && n >= 1)
        .sort((a, b) => a - b)
      if (sorted.length > 0) {
        startSection = sorted[0]
        endSection = sorted[sorted.length - 1]
      }
    } else if (course.sessions) {
      const parsedRange = parseZhengfangSectionRange(course.sessions)
      if (parsedRange) {
        startSection = parsedRange[0]
        endSection = parsedRange[1]
      }
    }

    if (startSection === null || endSection === null) {
      diagnostics.push({
        code: 'INVALID_SECTION_FORMAT',
        rowIndex,
        message: `《${title}》缺少有效节次信息，已跳过`,
      })
      return
    }

    let weeks: number[] | null = null
    if (Array.isArray(course.list_weeks) && course.list_weeks.length > 0) {
      const sorted = Array.from(new Set(course.list_weeks.map(Number)))
        .filter((w) => Number.isInteger(w) && w >= 1 && w <= 60)
        .sort((a, b) => a - b)
      if (sorted.length > 0) weeks = sorted
    } else if (course.weeks) {
      weeks = parseZhengfangWeeks(course.weeks)
    }

    if (!weeks || weeks.length === 0) {
      diagnostics.push({
        code: 'INVALID_WEEK_FORMAT',
        rowIndex,
        message: `《${title}》缺少有效周次信息，已跳过`,
      })
      return
    }

    candidates.push({
      rowIndex,
      sourceEntryId: asCleanText(course.course_id) || asCleanText(course.class_name) || null,
      draft: {
        name: title,
        teacher: asCleanText(course.teacher) || null,
        location: asCleanText(course.place) || null,
        dayOfWeek: weekday,
        startSection,
        endSection,
        weeks,
      },
    })
  })

  if (candidates.length === 0) {
    throw new Error(`班级「${entry.className}」中没有可解析的有效课程记录`)
  }

  return {
    scope: {
      schoolId: FJNU_SCHOOL_ID,
      sourceId: FJNU_CLASS_JSONL_SOURCE_ID,
      sourceTermId: `class=${entry.key}`,
    },
    sourceTermLabel: `${entry.collegeName} · ${entry.className}`,
    reportedRowCount: entry.courses.length,
    candidates,
    diagnostics,
  }
}

/** 将全校课表中的单个班级转换为只读周课表预览结构 */
export function buildSchoolClassScheduleDetail(
  entry: ClassTimetableEntry,
): SchoolClassScheduleDetail {
  const summary: ClassTimetableSummary = {
    key: entry.key,
    classId: entry.classId,
    className: entry.className,
    gradeId: entry.gradeId,
    collegeName: entry.collegeName,
    majorName: entry.majorName,
    campus: entry.campus,
    courseCount: entry.courseCount,
  }
  if (entry.courses.length === 0) {
    return {
      summary,
      courses: [],
      diagnosticsCount: 0,
      maxWeek: 20,
    }
  }
  const parsed = convertClassEntryToParsedSchedule(entry)
  let maxWeek = 20
  const courses: CourseArrangement[] = parsed.candidates.map((candidate, index) => {
    for (const w of candidate.draft.weeks) {
      if (w > maxWeek) maxWeek = w
    }
    return {
      id: index + 1,
      semesterId: 0,
      name: candidate.draft.name,
      teacher: candidate.draft.teacher ?? null,
      location: candidate.draft.location ?? null,
      dayOfWeek: candidate.draft.dayOfWeek,
      startSection: candidate.draft.startSection,
      endSection: candidate.draft.endSection,
      weeks: [...candidate.draft.weeks],
      originType: 'SCHOOL_IMPORT',
      sourceEntryId: candidate.sourceEntryId ?? null,
    }
  })

  return {
    summary,
    courses,
    diagnosticsCount: parsed.diagnostics.length,
    maxWeek,
  }
}
