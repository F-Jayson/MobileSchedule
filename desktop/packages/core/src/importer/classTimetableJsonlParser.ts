import type { CourseArrangement } from '../models/schedule.js'
import {
  FJNU_SCHOOL_ID,
  parseZhengfangSectionRange,
  parseZhengfangWeeks,
  type ParsedZhengfangCandidate,
  type ParsedZhengfangSchedule,
  type ZhengfangParseDiagnostic,
} from './zhengfangParser.js'

export const FJNU_CLASS_JSONL_SOURCE_ID = 'fjnu-class-jsonl'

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

/** 解析 zfn_api 生成的全校班级课表 JSONL（每行一个班级对象） */
export function parseClassTimetablesJsonl(rawText: string): ParsedClassTimetableArchive {
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/)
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

  return {
    totalClasses,
    classesWithCourses: entries.filter((e) => e.courseCount > 0).length,
    colleges: Array.from(collegeSet).sort(),
    entries,
  }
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
