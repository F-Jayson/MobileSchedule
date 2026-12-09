import type {
  ClassTimetableEntry,
  ClassTimetableSummary,
  ParsedClassTimetableArchive,
} from '../importer/classTimetableJsonlParser.js'
import {
  buildArchiveTermKey,
  convertClassEntryToParsedSchedule,
  formatArchiveTermLabel,
  parseArchiveTermKey,
} from '../importer/classTimetableJsonlParser.js'
import type { CourseArrangement } from '../models/schedule.js'

export interface ForecastTargetOption {
  collegeName: string
  majorName: string
  availableGrades: number[]
}

// ==================== 多学期全校课表库（学期档案）模型 ====================

/** 多学期全校课表库中单个学期的档案概要 */
export interface ClassArchiveTermSummary {
  /** 学期唯一标识，格式 "YYYY-<1|2>"，如 "2026-1" */
  termKey: string
  /** 学年起始年，如 "2026-1" 对应 2026（即 2026-2027 学年） */
  yearStart: number
  /** 学期序号：1=秋季，2=春季 */
  term: 1 | 2
  /** 人类可读学期标签，如 "2026-2027 学年第 1 学期" */
  termLabel: string
  /** 上传来源文件名 */
  sourceName: string | null
  totalClasses: number
  classesWithCourses: number
  colleges: string[]
  grades: number[]
  totalRooms: number
  totalBuildings: number
  /** 落盘时间戳（毫秒） */
  savedAt: number
  /** 是否为当前默认活跃学期 */
  isActive: boolean
}

/** 多学期全校课表库总览 */
export interface ClassArchiveTermsOverview {
  activeTermKey: string | null
  terms: ClassArchiveTermSummary[]
}

/** 可自动复用历史同季节学期推算的前瞻目标学期 */
export interface ForecastTermTarget {
  /** 目标学期标识（未来学期），如 "2027-2" */
  targetTermKey: string
  targetYearStart: number
  targetTerm: 1 | 2
  targetTermLabel: string
  /** 相对当前活跃学期向后偏移的学期数（如 +1 表示下一学期） */
  offsetSemesters: number
  /** 默认绑定的历史同季节参考学期标识，如 "2026-2" */
  defaultReferenceTermKey: string
  defaultReferenceTermLabel: string
  /** 默认届次差（负数，如 -1 表示参考上一届） */
  defaultGradeDelta: number
  /** 该目标学期可选的同季节历史参考学期（按年份倒序，最近的在最前） */
  availableReferenceTerms: Array<{ termKey: string; termLabel: string; gradeDelta: number }>
}

/** 将学期标识解析为 { yearStart, term }；无法解析时返回 null */
export function resolveArchiveTermKey(
  termKey: string | null | undefined,
): { yearStart: number; term: 1 | 2 } | null {
  if (!termKey) return null
  return parseArchiveTermKey(termKey)
}

/** 计算两个学期之间的绝对学期序号（yearStart * 2 + (term - 1)），用于比较新旧与偏移 */
export function archiveTermOrdinal(yearStart: number, term: 1 | 2): number {
  return yearStart * 2 + (term - 1)
}

/** 在学期序号上向后偏移指定学期数，返回新的 { yearStart, term } */
export function shiftArchiveTerm(
  yearStart: number,
  term: 1 | 2,
  offsetSemesters: number,
): { yearStart: number; term: 1 | 2 } {
  const ordinal = archiveTermOrdinal(yearStart, term) + offsetSemesters
  const nextTerm: 1 | 2 = ordinal % 2 === 0 ? 1 : 2
  return { yearStart: Math.floor(ordinal / 2), term: nextTerm }
}

/**
 * 多学期前瞻目标自动推算：
 * 以当前活跃学期（或库中最新学期）T0 为基准，向后推算 horizonSemesters 个未来学期；
 * 对每个未来学期，在已上传的多学期全校课表库中寻找所有「同季节（term 相同）且 yearStart 更早」的历史学期作为参考源，
 * 只要存在至少 1 个候选参考学期，该未来学期即成为可用的前瞻目标学期。
 * 默认绑定最近的同季节历史学期，并自动计算届次差 defaultGradeDelta = -(targetYearStart - refYearStart)。
 */
export function buildForecastTermTargets(
  terms: readonly ClassArchiveTermSummary[],
  activeTermKey: string | null,
  horizonSemesters = 4,
): ForecastTermTarget[] {
  const validTerms = terms
    .filter((item) => Number.isInteger(item.yearStart) && (item.term === 1 || item.term === 2))
    .map((item) => ({
      ...item,
      termKey: item.termKey || buildArchiveTermKey(item.yearStart, item.term),
      ordinal: archiveTermOrdinal(item.yearStart, item.term),
    }))
  if (validTerms.length === 0) return []

  // 基准学期：优先 activeTermKey，其次库中最新学期
  const activeParsed = resolveArchiveTermKey(activeTermKey)
  const base =
    (activeParsed
      ? validTerms.find(
          (item) =>
            item.yearStart === activeParsed.yearStart && item.term === activeParsed.term,
        )
      : undefined) ??
    [...validTerms].sort((a, b) => b.ordinal - a.ordinal)[0]

  const horizon = Math.max(0, Math.min(24, Math.trunc(horizonSemesters)))
  const targets: ForecastTermTarget[] = []

  for (let offset = 1; offset <= horizon; offset += 1) {
    const shifted = shiftArchiveTerm(base.yearStart, base.term, offset)
    const targetTermKey = buildArchiveTermKey(shifted.yearStart, shifted.term)

    // 候选参考学期：同季节（term 相同）且 yearStart < 目标学年起始年
    const candidates = validTerms
      .filter((item) => item.term === shifted.term && item.yearStart < shifted.yearStart)
      .sort((a, b) => b.yearStart - a.yearStart)

    if (candidates.length === 0) continue

    const availableReferenceTerms = candidates.map((item) => ({
      termKey: item.termKey,
      termLabel: item.termLabel || formatArchiveTermLabel(item.yearStart, item.term),
      gradeDelta: -(shifted.yearStart - item.yearStart),
    }))

    // 默认绑定最近的同季节历史学期
    const nearest = candidates[0]
    targets.push({
      targetTermKey,
      targetYearStart: shifted.yearStart,
      targetTerm: shifted.term,
      targetTermLabel: formatArchiveTermLabel(shifted.yearStart, shifted.term),
      offsetSemesters: offset,
      defaultReferenceTermKey: nearest.termKey,
      defaultReferenceTermLabel:
        nearest.termLabel || formatArchiveTermLabel(nearest.yearStart, nearest.term),
      defaultGradeDelta: -(shifted.yearStart - nearest.yearStart),
      availableReferenceTerms,
    })
  }

  return targets
}

export interface ForecastCourseItem {
  arrangement: CourseArrangement
  sourceClassNames: string[]
  matchedClassCount: number
  totalSiblingClasses: number
  isCommonRequired: boolean
}

export interface ForecastScheduleResult {
  targetGrade: number
  referenceGrade: number
  collegeName: string
  majorName: string
  matchMode: 'EXACT_MAJOR' | 'FUZZY_MAJOR' | 'NOT_FOUND'
  referenceClasses: ClassTimetableSummary[]
  selectedReferenceClassKey: string | null
  courses: ForecastCourseItem[]
  notice: string
}

/** 前瞻推算数据源模式：无数据源 / 复用全校课表档案 / 独立历史参考档案 */
export type ForecastSourceMode = 'none' | 'main_archive' | 'custom_reference'

export interface ForecastSourceInfo {
  loaded: boolean
  isCustomReference: boolean
  sourceMode: ForecastSourceMode
  filePath: string | null
  sourceName: string | null
  totalClasses: number
  classesWithCourses: number
  colleges: string[]
  availableGrades: number[]
}

/** 从 gradeId 或 className 提取 4 位入学年份（如 "2024"） */
export function extractGradeYear(gradeId: string, className: string): number | null {
  const fromGrade = /(20\d{2})/.exec(gradeId)
  if (fromGrade) return Number(fromGrade[1])
  const fromName = /(20\d{2})\s*级/.exec(className)
  if (fromName) return Number(fromName[1])
  return null
}

/** 归一化专业名称（去除年级前缀与班号后缀，便于跨届匹配） */
export function normalizeMajorName(majorName: string, className: string): string {
  const base = majorName.trim()
  if (base.length > 0) {
    return base.replace(/\s+/g, '')
  }
  return className
    .replace(/20\d{2}\s*级/, '')
    .replace(/[（(]?\d+[）)]?班?$/u, '')
    .replace(/\s+/g, '')
    .trim()
}

/** 从全校档案汇总所有可供前瞻推算的学院/专业/年级选项 */
export function collectForecastOptions(
  archive: ParsedClassTimetableArchive,
): ForecastTargetOption[] {
  const map = new Map<string, { collegeName: string; majorName: string; grades: Set<number> }>()

  for (const entry of archive.entries) {
    const major = normalizeMajorName(entry.majorName, entry.className)
    const grade = extractGradeYear(entry.gradeId, entry.className)
    if (!major || grade === null) continue

    const key = `${entry.collegeName}||${major}`
    let bucket = map.get(key)
    if (!bucket) {
      bucket = { collegeName: entry.collegeName, majorName: major, grades: new Set() }
      map.set(key, bucket)
    }
    bucket.grades.add(grade)
  }

  return Array.from(map.values())
    .map((item) => ({
      collegeName: item.collegeName,
      majorName: item.majorName,
      availableGrades: Array.from(item.grades).sort((a, b) => b - a),
    }))
    .sort(
      (a, b) =>
        a.collegeName.localeCompare(b.collegeName) || a.majorName.localeCompare(b.majorName),
    )
}

/**
 * 前瞻课表核心推算引擎：
 * 根据学生当前年级（如 2024 级）及专业，查找一年前同专业上一年级（默认 targetGrade - 1，即 2023 级）
 * 的历史排课记录，推算下学期可能课程并标注多班共修概率。
 */
export function buildForecastSchedule(
  archive: ParsedClassTimetableArchive,
  params: {
    collegeName?: string
    majorName: string
    targetGrade: number
    gradeDelta?: number
    selectedReferenceClassKey?: string | null
  },
): ForecastScheduleResult {
  const gradeDelta = params.gradeDelta ?? -1
  const referenceGrade = params.targetGrade + gradeDelta
  const normalizedMajor = normalizeMajorName(params.majorName, '')
  const collegeFilter = params.collegeName?.trim() || ''

  // 空专业名会让下面的过滤退化成「专业名为空的历史班级」，从而凭空算出无关课程，直接按未找到处理。
  if (normalizedMajor.length === 0) {
    return {
      targetGrade: params.targetGrade,
      referenceGrade,
      collegeName: collegeFilter || '全部学院',
      majorName: '',
      matchMode: 'NOT_FOUND',
      referenceClasses: [],
      selectedReferenceClassKey: null,
      courses: [],
      notice: '请先填写专业名称再生成前瞻课表，空专业无法匹配历史班级。',
    }
  }

  // 1. 精确同专业（优先同学院）匹配 referenceGrade 且有课的班级
  let matchedEntries: ClassTimetableEntry[] = archive.entries.filter((entry) => {
    if (entry.courseCount === 0) return false
    const grade = extractGradeYear(entry.gradeId, entry.className)
    if (grade !== referenceGrade) return false
    if (collegeFilter && collegeFilter !== 'ALL' && entry.collegeName !== collegeFilter) {
      return false
    }
    return normalizeMajorName(entry.majorName, entry.className) === normalizedMajor
  })

  let matchMode: ForecastScheduleResult['matchMode'] =
    matchedEntries.length > 0 ? 'EXACT_MAJOR' : 'NOT_FOUND'

  // 2. 若精确匹配为空，放宽至跨学院同专业或专业名称包含匹配
  if (matchedEntries.length === 0 && normalizedMajor.length > 0) {
    matchedEntries = archive.entries.filter((entry) => {
      if (entry.courseCount === 0) return false
      const grade = extractGradeYear(entry.gradeId, entry.className)
      if (grade !== referenceGrade) return false
      const entryMajor = normalizeMajorName(entry.majorName, entry.className)
      return (
        entryMajor === normalizedMajor ||
        entryMajor.includes(normalizedMajor) ||
        normalizedMajor.includes(entryMajor)
      )
    })
    if (matchedEntries.length > 0) {
      matchMode = 'FUZZY_MAJOR'
    }
  }

  const referenceClasses: ClassTimetableSummary[] = matchedEntries.map((e) => ({
    key: e.key,
    classId: e.classId,
    className: e.className,
    gradeId: e.gradeId,
    collegeName: e.collegeName,
    majorName: e.majorName,
    campus: e.campus,
    courseCount: e.courseCount,
  }))

  if (matchedEntries.length === 0) {
    return {
      targetGrade: params.targetGrade,
      referenceGrade,
      collegeName: collegeFilter || '全部学院',
      majorName: normalizedMajor,
      matchMode: 'NOT_FOUND',
      referenceClasses: [],
      selectedReferenceClassKey: null,
      courses: [],
      notice: `当前档案中未找到 ${referenceGrade} 级「${normalizedMajor}」专业有排课的历史班级，可尝试切换参考届次或加载上一学年对应学期的课表档案。`,
    }
  }

  // 若指定了某一个参考班级，仅以该班级推算；否则聚合该专业同届全部班级并统计共修率
  const selectedEntry = params.selectedReferenceClassKey
    ? matchedEntries.find((e) => e.key === params.selectedReferenceClassKey) ?? null
    : null
  const activeEntries = selectedEntry ? [selectedEntry] : matchedEntries
  const totalSiblings = activeEntries.length

  const mergedMap = new Map<
    string,
    {
      arrangement: CourseArrangement
      sourceClassNames: string[]
    }
  >()
  // 合成 id 用负数，避免与真实课程主键（从 1 递增）冲突：
  // 前瞻结果只用于预览，一旦被误当成可导入数据写入数据库，负数 id 也不会覆盖真实课程。
  let nextId = -1

  for (const entry of activeEntries) {
    let parsed
    try {
      parsed = convertClassEntryToParsedSchedule(entry)
    } catch {
      continue
    }
    for (const candidate of parsed.candidates) {
      // 合并键必须带上教师与地点：同一门课由不同教师在不同教室分别开课时是两条独立记录，
      // 只按课程名与节次合并会把它们错误地压成一条。
      const dedupeKey = [
        candidate.draft.name,
        candidate.draft.teacher ?? '',
        candidate.draft.location ?? '',
        candidate.draft.dayOfWeek,
        candidate.draft.startSection,
        candidate.draft.endSection,
        candidate.draft.weeks.join(','),
      ].join('|')
      const existing = mergedMap.get(dedupeKey)
      if (existing) {
        if (!existing.sourceClassNames.includes(entry.className)) {
          existing.sourceClassNames.push(entry.className)
        }
      } else {
        mergedMap.set(dedupeKey, {
          arrangement: {
            id: nextId--,
            semesterId: 0,
            name: candidate.draft.name,
            teacher: candidate.draft.teacher ?? null,
            location: candidate.draft.location ?? null,
            dayOfWeek: candidate.draft.dayOfWeek,
            startSection: candidate.draft.startSection,
            endSection: candidate.draft.endSection,
            weeks: [...candidate.draft.weeks],
            originType: 'SCHOOL_IMPORT',
          },
          sourceClassNames: [entry.className],
        })
      }
    }
  }

  const courses: ForecastCourseItem[] = Array.from(mergedMap.values())
    .map((item) => ({
      arrangement: item.arrangement,
      sourceClassNames: item.sourceClassNames,
      matchedClassCount: item.sourceClassNames.length,
      totalSiblingClasses: totalSiblings,
      isCommonRequired:
        totalSiblings === 1 || item.sourceClassNames.length >= Math.ceil(totalSiblings * 0.6),
    }))
    .sort(
      (a, b) =>
        a.arrangement.dayOfWeek - b.arrangement.dayOfWeek ||
        a.arrangement.startSection - b.arrangement.startSection ||
        a.arrangement.name.localeCompare(b.arrangement.name),
    )

  const resolvedCollege = activeEntries[0]?.collegeName || collegeFilter || '全部学院'
  const modeDesc = matchMode === 'EXACT_MAJOR' ? '精确匹配同专业' : '近似专业名称匹配'
  const scopeDesc = selectedEntry
    ? `参考班级：${selectedEntry.className}`
    : `综合参考 ${referenceGrade} 级同专业 ${matchedEntries.length} 个班级`

  return {
    targetGrade: params.targetGrade,
    referenceGrade,
    collegeName: resolvedCollege,
    majorName: normalizedMajor,
    matchMode,
    referenceClasses,
    selectedReferenceClassKey: selectedEntry?.key ?? null,
    courses,
    notice: `已为 ${params.targetGrade} 级「${normalizedMajor}」生成前瞻参考课表（${modeDesc} · ${scopeDesc}）。推算结果基于一年前 ${referenceGrade} 级历史课表，实际开课与教室请以学校教务系统最终公布为准。`,
  }
}
