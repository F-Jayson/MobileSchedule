import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import {
  buildForecastSchedule,
  buildRoomScheduleIndex,
  buildSchoolClassScheduleDetail,
  collectForecastOptions,
  extractGradeYear,
  parseClassTimetablesJsonl,
  type ClassArchiveLoadInfo,
  type ClassTimetableEntry,
  type ClassTimetableSummary,
  type ForecastScheduleResult,
  type ForecastSourceInfo,
  type ForecastTargetOption,
  type IndexedRoomDetail,
  type IndexedRoomSummary,
  type ParsedClassTimetableArchive,
  type RoomIndexOverview,
  type RoomScheduleIndex,
  type SchoolClassScheduleDetail,
} from '@fjnu-schedule/core'

export type { ClassArchiveLoadInfo }

interface ArchiveMeta {
  originalPath: string
  sourceName: string
  savedAt: number
}

function writeAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp`
  writeFileSync(tmpPath, content, 'utf8')
  renameSync(tmpPath, targetPath)
}

function collectArchiveGradeLabels(archive: ParsedClassTimetableArchive): string[] {
  const set = new Set<string>()
  for (const entry of archive.entries) {
    const year = extractGradeYear(entry.gradeId, entry.className)
    if (year !== null) {
      set.add(String(year))
    } else if (entry.gradeId.trim()) {
      set.add(entry.gradeId.trim())
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a))
}

function collectArchiveGradeNumbers(archive: ParsedClassTimetableArchive): number[] {
  const set = new Set<number>()
  for (const entry of archive.entries) {
    const year = extractGradeYear(entry.gradeId, entry.className)
    if (year !== null) set.add(year)
  }
  return Array.from(set).sort((a, b) => b - a)
}

/**
 * 主进程全校班级课表 (.jsonl) 持久化与多维内存索引服务：
 * - 负责全校班级检索与课表预览
 * - 懒构建并缓存教室维度倒排索引（自动合并合班课程）
 * - 支持独立加载或复用全校档案作为前瞻课表推算数据源
 */
export class ClassTimetableArchiveService {
  private readonly storageDir: string | null
  private currentFilePath: string | null = null
  private currentSourceName: string | null = null
  private archive: ParsedClassTimetableArchive | null = null
  private byKey = new Map<string, ClassTimetableEntry>()
  private roomIndex: RoomScheduleIndex | null = null
  private roomByName = new Map<string, IndexedRoomDetail>()

  // 可选的独立前瞻参考档案（例如上一学年春季学期课表）
  private forecastFilePath: string | null = null
  private forecastSourceName: string | null = null
  private forecastArchive: ParsedClassTimetableArchive | null = null
  private forecastByKey = new Map<string, ClassTimetableEntry>()

  constructor(storageDir?: string) {
    this.storageDir = storageDir ?? null
    if (this.storageDir) {
      this.tryHydrateFromDisk()
    }
  }

  private get mainDataPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'active-class-timetables.jsonl') : null
  }

  private get mainMetaPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'active-class-timetables.meta.json') : null
  }

  private get forecastDataPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'forecast-class-timetables.jsonl') : null
  }

  private get forecastMetaPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'forecast-class-timetables.meta.json') : null
  }

  private tryHydrateFromDisk(): void {
    if (this.mainDataPath && existsSync(this.mainDataPath)) {
      try {
        const raw = readFileSync(this.mainDataPath, 'utf8').replace(/^\uFEFF/, '')
        let meta: ArchiveMeta | null = null
        if (this.mainMetaPath && existsSync(this.mainMetaPath)) {
          meta = JSON.parse(
            readFileSync(this.mainMetaPath, 'utf8').replace(/^\uFEFF/, ''),
          ) as ArchiveMeta
        }
        this.applyMainArchive(
          raw,
          meta?.originalPath ?? this.mainDataPath,
          meta?.sourceName ?? basename(this.mainDataPath),
        )
      } catch {
        // 磁盘缓存损坏时静默忽略，等待用户重新选择文件
      }
    }

    if (this.forecastDataPath && existsSync(this.forecastDataPath)) {
      try {
        const raw = readFileSync(this.forecastDataPath, 'utf8').replace(/^\uFEFF/, '')
        let meta: ArchiveMeta | null = null
        if (this.forecastMetaPath && existsSync(this.forecastMetaPath)) {
          meta = JSON.parse(
            readFileSync(this.forecastMetaPath, 'utf8').replace(/^\uFEFF/, ''),
          ) as ArchiveMeta
        }
        this.applyForecastArchive(
          raw,
          meta?.originalPath ?? this.forecastDataPath,
          meta?.sourceName ?? basename(this.forecastDataPath),
        )
      } catch {
        // 忽略损坏的前瞻缓存
      }
    }
  }

  private applyMainArchive(
    rawText: string,
    filePath: string,
    sourceName: string,
  ): ClassArchiveLoadInfo {
    const parsed = parseClassTimetablesJsonl(rawText)
    this.currentFilePath = filePath
    this.currentSourceName = sourceName
    this.archive = parsed
    this.byKey.clear()
    for (const entry of parsed.entries) {
      this.byKey.set(entry.key, entry)
    }
    this.roomIndex = null
    this.roomByName.clear()
    return this.buildLoadInfo(parsed, filePath, sourceName, Boolean(this.storageDir))
  }

  private applyForecastArchive(
    rawText: string,
    filePath: string,
    sourceName: string,
  ): ForecastSourceInfo {
    const parsed = parseClassTimetablesJsonl(rawText)
    this.forecastFilePath = filePath
    this.forecastSourceName = sourceName
    this.forecastArchive = parsed
    this.forecastByKey.clear()
    for (const entry of parsed.entries) {
      this.forecastByKey.set(entry.key, entry)
    }
    return this.getForecastSourceInfo()
  }

  private buildLoadInfo(
    parsed: ParsedClassTimetableArchive,
    filePath: string,
    sourceName: string,
    persisted: boolean,
  ): ClassArchiveLoadInfo {
    return {
      filePath,
      sourceName,
      persisted,
      totalClasses: parsed.totalClasses,
      classesWithCourses: parsed.classesWithCourses,
      colleges: parsed.colleges,
      grades: collectArchiveGradeLabels(parsed),
    }
  }

  loadFromFile(filePath: string): ClassArchiveLoadInfo {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')
    const sourceName = basename(filePath)
    return this.loadFromRawText(raw, sourceName, filePath)
  }

  loadFromRawText(
    rawText: string,
    sourceName = 'uploaded-class-timetables.jsonl',
    displayPath?: string,
  ): ClassArchiveLoadInfo {
    const cleaned = rawText.replace(/^\uFEFF/, '')
    const safeName = basename(sourceName || 'uploaded-class-timetables.jsonl')
    const virtualPath = displayPath ?? safeName
    const info = this.applyMainArchive(cleaned, virtualPath, safeName)
    if (this.storageDir && this.mainDataPath && this.mainMetaPath) {
      mkdirSync(this.storageDir, { recursive: true })
      writeAtomic(this.mainDataPath, cleaned)
      const meta: ArchiveMeta = { originalPath: virtualPath, sourceName: safeName, savedAt: Date.now() }
      writeAtomic(this.mainMetaPath, JSON.stringify(meta, null, 2))
    }
    return info
  }

  getInfo(): ClassArchiveLoadInfo | null {
    if (!this.archive || !this.currentFilePath) return null
    return this.buildLoadInfo(
      this.archive,
      this.currentFilePath,
      this.currentSourceName ?? basename(this.currentFilePath),
      Boolean(this.storageDir),
    )
  }

  /**
   * 清除全校课表主档案：删除磁盘持久化文件并清空内存索引（含教室反建索引缓存）。
   * 独立前瞻参考档案（forecast reference）不受影响，但若其未被单独加载，
   * 前瞻数据源将同步回落为「无数据源」状态。
   */
  clearMainArchive(): void {
    this.archive = null
    this.currentFilePath = null
    this.currentSourceName = null
    this.byKey.clear()
    this.roomIndex = null
    this.roomByName.clear()
    for (const path of [this.mainDataPath, this.mainMetaPath]) {
      if (path && existsSync(path)) {
        unlinkSync(path)
      }
    }
  }

  search(options: {
    keyword?: string
    college?: string
    grade?: string
    onlyWithCourses?: boolean
    limit?: number
  }): ClassTimetableSummary[] {
    if (!this.archive) return []
    const kw = options.keyword?.trim().toLowerCase() ?? ''
    const college = options.college?.trim() ?? 'ALL'
    const grade = options.grade?.trim() ?? 'ALL'
    const onlyWithCourses = options.onlyWithCourses ?? true
    const limit = options.limit ?? 80

    const matched: ClassTimetableSummary[] = []
    for (const entry of this.archive.entries) {
      if (onlyWithCourses && entry.courseCount === 0) continue
      if (college !== 'ALL' && entry.collegeName !== college) continue
      if (grade !== 'ALL') {
        const extracted = extractGradeYear(entry.gradeId, entry.className)
        const gradeText = extracted !== null ? String(extracted) : entry.gradeId.trim()
        if (gradeText !== grade) continue
      }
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
    return this.byKey.get(classKey) ?? this.forecastByKey.get(classKey) ?? null
  }

  getClassSchedule(classKey: string): SchoolClassScheduleDetail | null {
    const entry = this.byKey.get(classKey) ?? this.forecastByKey.get(classKey)
    if (!entry) return null
    return buildSchoolClassScheduleDetail(entry)
  }

  // ---- 教室维度倒排索引 ----

  private ensureRoomIndex(): RoomScheduleIndex | null {
    if (!this.archive) return null
    if (!this.roomIndex) {
      this.roomIndex = buildRoomScheduleIndex(this.archive)
      this.roomByName.clear()
      for (const room of this.roomIndex.rooms) {
        this.roomByName.set(room.roomName, room)
      }
    }
    return this.roomIndex
  }

  getRoomIndexOverview(): RoomIndexOverview {
    const index = this.ensureRoomIndex()
    if (!index) {
      return {
        loaded: false,
        sourceFilePath: null,
        totalRooms: 0,
        campuses: [],
        buildings: [],
      }
    }
    const buildingSet = new Set<string>()
    for (const r of index.rooms) {
      buildingSet.add(r.building)
    }
    return {
      loaded: true,
      sourceFilePath: this.currentFilePath,
      totalRooms: index.totalRooms,
      campuses: index.campuses,
      buildings: Array.from(buildingSet).sort(),
    }
  }

  listIndexedRooms(options: {
    campus?: string
    building?: string
    keyword?: string
    limit?: number
  }): IndexedRoomSummary[] {
    const index = this.ensureRoomIndex()
    if (!index) return []
    const campus = options.campus?.trim() ?? 'ALL'
    const building = options.building?.trim() ?? 'ALL'
    const kw = options.keyword?.trim().toLowerCase() ?? ''
    const limit = options.limit ?? 120

    const result: IndexedRoomSummary[] = []
    for (const room of index.rooms) {
      if (campus !== 'ALL' && room.campus !== campus) continue
      if (building !== 'ALL' && room.building !== building) continue
      if (kw) {
        const hay = `${room.roomName} ${room.building} ${room.campus}`.toLowerCase()
        if (!hay.includes(kw)) continue
      }
      result.push({
        roomName: room.roomName,
        campus: room.campus,
        building: room.building,
        slotCount: room.slotCount,
        courseNamesCount: room.courseNamesCount,
      })
      if (result.length >= limit) break
    }
    return result
  }

  getRoomScheduleDetail(roomName: string): IndexedRoomDetail | null {
    this.ensureRoomIndex()
    return this.roomByName.get(roomName) ?? null
  }

  // ---- 前瞻课表数据源与推算 ----

  private getEffectiveForecastArchive(): ParsedClassTimetableArchive | null {
    return this.forecastArchive ?? this.archive
  }

  loadForecastArchiveFromFile(filePath: string): ForecastSourceInfo {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')
    const sourceName = basename(filePath)
    return this.loadForecastArchiveFromRawText(raw, sourceName, filePath)
  }

  loadForecastArchiveFromRawText(
    rawText: string,
    sourceName = 'uploaded-forecast-timetables.jsonl',
    displayPath?: string,
  ): ForecastSourceInfo {
    const cleaned = rawText.replace(/^\uFEFF/, '')
    const safeName = basename(sourceName || 'uploaded-forecast-timetables.jsonl')
    const virtualPath = displayPath ?? safeName
    const info = this.applyForecastArchive(cleaned, virtualPath, safeName)
    if (this.storageDir && this.forecastDataPath && this.forecastMetaPath) {
      mkdirSync(this.storageDir, { recursive: true })
      writeAtomic(this.forecastDataPath, cleaned)
      const meta: ArchiveMeta = { originalPath: virtualPath, sourceName: safeName, savedAt: Date.now() }
      writeAtomic(this.forecastMetaPath, JSON.stringify(meta, null, 2))
    }
    return info
  }

  clearForecastArchive(): ForecastSourceInfo {
    this.forecastArchive = null
    this.forecastFilePath = null
    this.forecastSourceName = null
    this.forecastByKey.clear()
    if (this.forecastDataPath && existsSync(this.forecastDataPath)) {
      unlinkSync(this.forecastDataPath)
    }
    if (this.forecastMetaPath && existsSync(this.forecastMetaPath)) {
      unlinkSync(this.forecastMetaPath)
    }
    return this.getForecastSourceInfo()
  }

  getForecastSourceInfo(): ForecastSourceInfo {
    const isCustom = Boolean(this.forecastArchive)
    const active = this.getEffectiveForecastArchive()
    if (!active) {
      return {
        loaded: false,
        isCustomReference: false,
        sourceMode: 'none',
        filePath: null,
        sourceName: null,
        totalClasses: 0,
        classesWithCourses: 0,
        colleges: [],
        availableGrades: [],
      }
    }
    const filePath = isCustom ? this.forecastFilePath : this.currentFilePath
    const sourceName = isCustom ? this.forecastSourceName : this.currentSourceName
    return {
      loaded: true,
      isCustomReference: isCustom,
      sourceMode: isCustom ? 'custom_reference' : 'main_archive',
      filePath,
      sourceName: sourceName ?? (filePath ? basename(filePath) : null),
      totalClasses: active.totalClasses,
      classesWithCourses: active.classesWithCourses,
      colleges: active.colleges,
      availableGrades: collectArchiveGradeNumbers(active),
    }
  }

  getForecastOptions(): ForecastTargetOption[] {
    const active = this.getEffectiveForecastArchive()
    if (!active) return []
    return collectForecastOptions(active)
  }

  computeForecast(params: {
    collegeName?: string
    majorName: string
    targetGrade: number
    gradeDelta?: number
    selectedReferenceClassKey?: string | null
  }): ForecastScheduleResult {
    const active = this.getEffectiveForecastArchive()
    if (!active) {
      throw new Error('请先加载全校课表 JSONL 档案或选择历史学期参考档案')
    }
    return buildForecastSchedule(active, params)
  }
}
