import { readFileSync } from 'node:fs'
import {
  parseClassTimetablesJsonl,
  type ClassArchiveLoadInfo,
  type ClassTimetableEntry,
  type ClassTimetableSummary,
  type ParsedClassTimetableArchive,
} from '@fjnu-schedule/core'

export type { ClassArchiveLoadInfo }

/** 主进程全校班级课表 (.jsonl) 内存索引服务，避免超大文件反复跨 IPC 传输 */
export class ClassTimetableArchiveService {
  private currentFilePath: string | null = null
  private archive: ParsedClassTimetableArchive | null = null
  private byKey = new Map<string, ClassTimetableEntry>()

  loadFromFile(filePath: string): ClassArchiveLoadInfo {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = parseClassTimetablesJsonl(raw)
    this.currentFilePath = filePath
    this.archive = parsed
    this.byKey.clear()
    for (const entry of parsed.entries) {
      this.byKey.set(entry.key, entry)
    }
    return {
      filePath,
      totalClasses: parsed.totalClasses,
      classesWithCourses: parsed.classesWithCourses,
      colleges: parsed.colleges,
    }
  }

  getInfo(): ClassArchiveLoadInfo | null {
    if (!this.archive || !this.currentFilePath) return null
    return {
      filePath: this.currentFilePath,
      totalClasses: this.archive.totalClasses,
      classesWithCourses: this.archive.classesWithCourses,
      colleges: this.archive.colleges,
    }
  }

  search(options: {
    keyword?: string
    college?: string
    onlyWithCourses?: boolean
    limit?: number
  }): ClassTimetableSummary[] {
    if (!this.archive) return []
    const kw = options.keyword?.trim().toLowerCase() ?? ''
    const college = options.college?.trim() ?? 'ALL'
    const onlyWithCourses = options.onlyWithCourses ?? true
    const limit = options.limit ?? 80

    const matched: ClassTimetableSummary[] = []
    for (const entry of this.archive.entries) {
      if (onlyWithCourses && entry.courseCount === 0) continue
      if (college !== 'ALL' && entry.collegeName !== college) continue
      if (kw) {
        const hay =
          `${entry.className} ${entry.majorName} ${entry.collegeName} ${entry.gradeId} ${entry.campus}`.toLowerCase()
        if (!hay.includes(kw)) continue
      }
      matched.push({
        key: entry.key,
        classId: entry.classId,
        className: entry.className,
        gradeId: entry.gradeId,
        collegeName: entry.collegeName,
        majorName: entry.majorName,
        campus: entry.campus,
        courseCount: entry.courseCount,
      })
      if (matched.length >= limit) break
    }
    return matched
  }

  getEntry(classKey: string): ClassTimetableEntry | null {
    return this.byKey.get(classKey) ?? null
  }
}
