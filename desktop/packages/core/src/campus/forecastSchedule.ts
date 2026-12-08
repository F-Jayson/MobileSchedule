import type {
  ClassTimetableEntry,
  ClassTimetableSummary,
  ParsedClassTimetableArchive,
} from '../importer/classTimetableJsonlParser.js'
import { convertClassEntryToParsedSchedule } from '../importer/classTimetableJsonlParser.js'
import type { CourseArrangement } from '../models/schedule.js'

export interface ForecastTargetOption {
  collegeName: string
  majorName: string
  availableGrades: number[]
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
  let nextId = 1

  for (const entry of activeEntries) {
    let parsed
    try {
      parsed = convertClassEntryToParsedSchedule(entry)
    } catch {
      continue
    }
    for (const candidate of parsed.candidates) {
      const dedupeKey = [
        candidate.draft.name,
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
            id: nextId++,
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
