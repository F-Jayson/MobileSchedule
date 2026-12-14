import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import {
  buildForecastSchedule,
  buildForecastTermTargets,
  buildRoomScheduleIndex,
  buildSchoolClassScheduleDetail,
  collectForecastOptions,
  extractGradeYear,
  formatArchiveTermLabel,
  inferArchiveTermFromJsonl,
  parseArchiveTermKey,
  parseClassTimetablesJsonl,
  MAX_CLASS_JSONL_BYTES,
  type ClassArchiveLoadInfo,
  type ClassArchiveTermSummary,
  type ClassArchiveTermsOverview,
  type ClassTimetableEntry,
  type ClassTimetableSummary,
  type ForecastScheduleResult,
  type ForecastSourceInfo,
  type ForecastTargetOption,
  type ForecastTermTarget,
  type IndexedRoomDetail,
  type IndexedRoomSummary,
  type InferredArchiveTerm,
  type ParsedClassTimetableArchive,
  type RoomIndexOverview,
  type RoomScheduleIndex,
  type SchoolClassScheduleDetail,
} from '@fjnu-schedule/core'

export type { ClassArchiveLoadInfo, ClassArchiveTermSummary, ClassArchiveTermsOverview }

/** 业务错误码白名单：服务端统一错误出口据此映射 `code`（不透出内部 `err.name`）。 */
export type ArchiveServiceErrorCode =
  | 'ARCHIVE_NOT_LOADED'
  | 'TERM_NOT_FOUND'
  | 'INVALID_TERM_KEY'
  | 'FORECAST_REFERENCE_NOT_FOUND'
  | 'FORECAST_TARGET_UNAVAILABLE'
  | 'PAYLOAD_TOO_LARGE'

/**
 * 面向用户的业务错误：自带 `statusCode` 与 `code`，服务端错误出口可直接映射为
 * 404 / 422 等 4xx 响应并保留中文可读提示（生产环境不会被替换成「服务器内部错误」）。
 *
 * 继承 `Error`，因此既有的 `instanceof Error` / `toThrow(/…/)` 断言全部保持兼容。
 */
export class ArchiveServiceError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: ArchiveServiceErrorCode,
  ) {
    super(message)
    this.name = 'ArchiveServiceError'
  }
}

/** 未找到某个学期的全校课表档案（404） */
function termNotFoundError(message: string, code: ArchiveServiceErrorCode = 'TERM_NOT_FOUND') {
  return new ArchiveServiceError(message, 404, code)
}

/** 参数/数据状态不满足推算前置条件（422） */
function unprocessableError(
  message: string,
  code: ArchiveServiceErrorCode = 'FORECAST_TARGET_UNAVAILABLE',
) {
  return new ArchiveServiceError(message, 422, code)
}

interface ArchiveMeta {
  originalPath: string
  sourceName: string
  savedAt: number
}

/** 单个学期档案在内存中的完整运行时状态 */
interface TermArchiveState {
  termKey: string
  yearStart: number
  term: 1 | 2
  termLabel: string
  sourceName: string
  originalPath: string
  savedAt: number
  archive: ParsedClassTimetableArchive
  byKey: Map<string, ClassTimetableEntry>
  roomIndex: RoomScheduleIndex | null
  roomByName: Map<string, IndexedRoomDetail>
}

/** terms/index.json 中记录的单个学期元信息 */
interface TermIndexEntry {
  termKey: string
  yearStart: number
  term: 1 | 2
  termLabel: string
  sourceName: string
  originalPath: string
  savedAt: number
  totalClasses: number
  classesWithCourses: number
  colleges: string[]
  grades: number[]
}

/** terms/index.json 磁盘结构 */
interface TermIndexFile {
  formatVersion: number
  activeTermKey: string | null
  updatedAt: number
  terms: TermIndexEntry[]
}

function writeAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp`
  writeFileSync(tmpPath, content, 'utf8')
  renameSync(tmpPath, targetPath)
}

/**
 * 索引内容签名：只覆盖会真正改变语义的字段，`updatedAt` 不参与比较，
 * 这样「读取一次就回写一次」的场景不会产生新的写盘。
 */
function buildTermsIndexSignature(activeTermKey: string | null, terms: TermIndexEntry[]): string {
  return JSON.stringify({ activeTermKey, terms })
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

function sanitizeTermKeyInput(termKey: string): string | null {
  const parsed = parseArchiveTermKey(termKey)
  if (!parsed) return null
  return `${parsed.yearStart}-${parsed.term}`
}

/**
 * 主进程全校班级课表 (.jsonl) 持久化与多维内存索引服务：
 * - 支持**多学期**全校课表库（terms/index.json + terms/<termKey>.jsonl）
 * - 负责全校班级检索与课表预览（可按 termKey 指定学期，默认活跃学期）
 * - 懒构建并缓存每学期独立的教室维度倒排索引（自动合并合班课程）
 * - 支持独立加载或复用多学期档案作为前瞻课表推算数据源
 * - 自动平滑迁移旧版单档案（active-class-timetables.jsonl / forecast-class-timetables.jsonl）
 */
export class ClassTimetableArchiveService {
  private readonly storageDir: string | null

  /** 多学期档案库：termKey -> 学期运行时状态 */
  private terms = new Map<string, TermArchiveState>()
  private activeTermKey: string | null = null
  /** 已落盘的索引内容签名（不含 updatedAt），用于跳过内容未变的整文件重写 */
  private persistedIndexSignature: string | null = null
  /** termsOverview 内存缓存版本号（写入时自增） */
  private cacheVersion = 0
  private cachedOverview: { version: number; value: ClassArchiveTermsOverview } | null = null

  // 可选的独立前瞻参考档案（例如手工指定上一学年春季学期课表）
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

  // ---- 旧版单档案路径（仅用于平滑迁移与兼容删除） ----

  private get legacyMainDataPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'active-class-timetables.jsonl') : null
  }

  private get legacyMainMetaPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'active-class-timetables.meta.json') : null
  }

  private get legacyForecastDataPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'forecast-class-timetables.jsonl') : null
  }

  private get legacyForecastMetaPath(): string | null {
    return this.storageDir ? join(this.storageDir, 'forecast-class-timetables.meta.json') : null
  }

  // ---- 多学期档案库路径 ----

  private get termsDir(): string | null {
    return this.storageDir ? join(this.storageDir, 'terms') : null
  }

  private get termsIndexPath(): string | null {
    return this.termsDir ? join(this.termsDir, 'index.json') : null
  }

  private termDataPath(termKey: string): string | null {
    return this.termsDir ? join(this.termsDir, `${termKey}.jsonl`) : null
  }

  // ---- 磁盘水合与迁移 ----

  private tryHydrateFromDisk(): void {
    const hydratedTerms = this.hydrateTermsFromDisk()
    if (!hydratedTerms) {
      // 多学期索引不存在：尝试从旧版单档案平滑迁移为多学期库中的活跃学期
      this.migrateLegacyMainIntoTerms()
    }
    // 旧版独立前瞻参考档案：先补登记为多学期库中的历史学期，再保留为 custom_reference 以保证完全向后兼容
    this.migrateLegacyForecastIntoTerms()
    this.hydrateLegacyForecastArchive()
  }

  /** 从 terms/index.json + terms/<termKey>.jsonl 水合多学期库，返回是否成功 */
  private hydrateTermsFromDisk(): boolean {
    const indexPath = this.termsIndexPath
    if (!indexPath || !existsSync(indexPath)) return false
    let index: TermIndexFile
    try {
      index = JSON.parse(readFileSync(indexPath, 'utf8').replace(/^\uFEFF/, '')) as TermIndexFile
    } catch {
      return false
    }
    if (!index || !Array.isArray(index.terms)) return false

    let hydratedAny = false
    for (const item of index.terms) {
      const dataPath = this.termDataPath(item.termKey)
      if (!dataPath || !existsSync(dataPath)) continue
      try {
        const raw = this.readArchiveText(dataPath)
        const parsed = parseClassTimetablesJsonl(raw)
        this.installTermState({
          termKey: item.termKey,
          yearStart: item.yearStart,
          term: item.term,
          termLabel:
            item.termLabel || formatArchiveTermLabel(item.yearStart, item.term),
          sourceName: item.sourceName || basename(dataPath),
          originalPath: item.originalPath || item.sourceName || basename(dataPath),
          savedAt: item.savedAt || Date.now(),
          archive: parsed,
        })
        hydratedAny = true
      } catch {
        // 单个学期数据损坏时跳过，不影响其它学期
      }
    }

    if (!hydratedAny) return false

    const wantedActive = index.activeTermKey
    if (wantedActive && this.terms.has(wantedActive)) {
      this.activeTermKey = wantedActive
    } else {
      this.activeTermKey = this.pickLatestTermKey()
    }
    // 记住已落盘内容，避免「加载后立刻回写」把索引文件整份重写一遍。
    this.persistedIndexSignature = buildTermsIndexSignature(
      this.activeTermKey,
      this.sortedTermIndexEntries(),
    )
    this.cacheVersion += 1
    return true
  }

  /** 按学期倒序生成索引条目（写盘与签名共用） */
  private sortedTermIndexEntries(): TermIndexEntry[] {
    return Array.from(this.terms.values())
      .sort((a, b) => b.yearStart * 2 + b.term - (a.yearStart * 2 + a.term))
      .map((state) => this.buildTermIndexEntry(state))
  }

  /**
   * 旧版 active-class-timetables.jsonl 平滑迁移为多学期库中的活跃学期。
   * 迁移成功后保留旧文件（仅当索引写入成功才删除，避免数据丢失）。
   */
  private migrateLegacyMainIntoTerms(): boolean {
    const dataPath = this.legacyMainDataPath
    if (!dataPath || !existsSync(dataPath)) return false
    let raw = ''
    try {
      raw = readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, '')
    } catch {
      return false
    }
    let meta: ArchiveMeta | null = null
    if (this.legacyMainMetaPath && existsSync(this.legacyMainMetaPath)) {
      try {
        meta = JSON.parse(
          readFileSync(this.legacyMainMetaPath, 'utf8').replace(/^\uFEFF/, ''),
        ) as ArchiveMeta
      } catch {
        meta = null
      }
    }
    const sourceName = meta?.sourceName ?? basename(dataPath)
    const originalPath = meta?.originalPath ?? dataPath
    try {
      const summary = this.upsertTermFromRawText(raw, {
        sourceName,
        setAsActive: true,
        displayPath: originalPath,
      })
      // 迁移成功：清理旧版文件，避免下次启动重复迁移
      for (const path of [this.legacyMainDataPath, this.legacyMainMetaPath]) {
        if (path && existsSync(path)) unlinkSync(path)
      }
      return Boolean(summary.termKey)
    } catch {
      return false
    }
  }

  /**
   * 旧版 forecast-class-timetables.jsonl 平滑迁移为多学期库中的一个历史学期。
   * 迁移是「补登记」：旧文件保留（由 hydrateLegacyForecastArchive 继续作为 custom_reference），
   * 这样既让多学期前瞻目标能识别该历史学期，又 100% 保留旧版行为。
   * 若该学期标识已被多学期库中的档案占用（例如同一文件重复上传），则跳过不覆盖。
   */
  private migrateLegacyForecastIntoTerms(): boolean {
    const dataPath = this.legacyForecastDataPath
    if (!dataPath || !existsSync(dataPath)) return false
    let raw = ''
    try {
      raw = readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, '')
    } catch {
      return false
    }
    let meta: ArchiveMeta | null = null
    if (this.legacyForecastMetaPath && existsSync(this.legacyForecastMetaPath)) {
      try {
        meta = JSON.parse(
          readFileSync(this.legacyForecastMetaPath, 'utf8').replace(/^\uFEFF/, ''),
        ) as ArchiveMeta
      } catch {
        meta = null
      }
    }
    const sourceName = meta?.sourceName ?? basename(dataPath)
    const inferred = inferArchiveTermFromJsonl(raw, sourceName)
    if (this.terms.has(inferred.termKey)) return false
    try {
      this.upsertTermFromRawText(raw, {
        sourceName,
        setAsActive: false,
        displayPath: meta?.originalPath ?? sourceName,
      })
      return true
    } catch {
      return false
    }
  }

  /** 旧版独立前瞻参考档案：若未迁移进多学期库且文件仍在，按兼容方式保留为 custom_reference */
  private hydrateLegacyForecastArchive(): void {
    const dataPath = this.legacyForecastDataPath
    if (!dataPath || !existsSync(dataPath)) return
    try {
      const raw = readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, '')
      let meta: ArchiveMeta | null = null
      if (this.legacyForecastMetaPath && existsSync(this.legacyForecastMetaPath)) {
        meta = JSON.parse(
          readFileSync(this.legacyForecastMetaPath, 'utf8').replace(/^\uFEFF/, ''),
        ) as ArchiveMeta
      }
      this.applyForecastArchive(
        raw,
        meta?.originalPath ?? dataPath,
        meta?.sourceName ?? basename(dataPath),
      )
    } catch {
      // 忽略损坏的前瞻缓存
    }
  }

  // ---- 内部状态维护 ----

  private installTermState(input: {
    termKey: string
    yearStart: number
    term: 1 | 2
    termLabel: string
    sourceName: string
    originalPath: string
    savedAt: number
    archive: ParsedClassTimetableArchive
  }): TermArchiveState {
    const byKey = new Map<string, ClassTimetableEntry>()
    for (const entry of input.archive.entries) {
      byKey.set(entry.key, entry)
    }
    const state: TermArchiveState = {
      termKey: input.termKey,
      yearStart: input.yearStart,
      term: input.term,
      termLabel: input.termLabel,
      sourceName: input.sourceName,
      originalPath: input.originalPath,
      savedAt: input.savedAt,
      archive: input.archive,
      byKey,
      roomIndex: null,
      roomByName: new Map(),
    }
    this.terms.set(input.termKey, state)
    this.cacheVersion += 1
    return state
  }

  private pickLatestTermKey(): string | null {
    const list = Array.from(this.terms.values()).sort(
      (a, b) => b.yearStart * 2 + b.term - (a.yearStart * 2 + a.term),
    )
    return list[0]?.termKey ?? null
  }

  /** 解析查询使用的学期 Key：显式 termKey -> 活跃学期 -> 库中最新学期 */
  private resolveTermKey(termKey?: string | null): string | null {
    const wanted = termKey?.trim()
    if (wanted) {
      // 归一化失败说明输入本身不是合法学期标识，直接视为「未找到」，
      // 不再回退原始字符串（回退值未经验证，新增入口时容易绕过校验）。
      const normalized = sanitizeTermKeyInput(wanted)
      if (normalized && this.terms.has(normalized)) return normalized
      return null
    }
    if (this.activeTermKey && this.terms.has(this.activeTermKey)) return this.activeTermKey
    const latest = this.pickLatestTermKey()
    this.activeTermKey = latest
    return latest
  }

  private getTermState(termKey?: string | null): TermArchiveState | null {
    const key = this.resolveTermKey(termKey)
    if (!key) return null
    return this.terms.get(key) ?? null
  }

  private buildTermSummary(state: TermArchiveState): ClassArchiveTermSummary {
    const index = this.ensureRoomIndexFor(state)
    const buildingSet = new Set<string>()
    for (const room of index?.rooms ?? []) {
      buildingSet.add(room.building)
    }
    return {
      termKey: state.termKey,
      yearStart: state.yearStart,
      term: state.term,
      termLabel: state.termLabel,
      sourceName: state.sourceName || null,
      totalClasses: state.archive.totalClasses,
      classesWithCourses: state.archive.classesWithCourses,
      colleges: state.archive.colleges,
      grades: collectArchiveGradeNumbers(state.archive),
      totalRooms: index?.totalRooms ?? 0,
      totalBuildings: buildingSet.size,
      savedAt: state.savedAt,
      isActive: state.termKey === this.activeTermKey,
    }
  }

  private buildTermIndexEntry(state: TermArchiveState): TermIndexEntry {
    const index = this.ensureRoomIndexFor(state)
    const buildingSet = new Set<string>()
    for (const room of index?.rooms ?? []) {
      buildingSet.add(room.building)
    }
    return {
      termKey: state.termKey,
      yearStart: state.yearStart,
      term: state.term,
      termLabel: state.termLabel,
      sourceName: state.sourceName,
      originalPath: state.originalPath,
      savedAt: state.savedAt,
      totalClasses: state.archive.totalClasses,
      classesWithCourses: state.archive.classesWithCourses,
      colleges: state.archive.colleges,
      grades: collectArchiveGradeNumbers(state.archive),
    }
  }

  /** 将多学期索引写盘（terms/index.json），内容未变化时不重写文件 */
  private persistTermsIndex(): void {
    const indexPath = this.termsIndexPath
    if (!indexPath || !this.termsDir) return
    const terms = this.sortedTermIndexEntries()
    const signature = buildTermsIndexSignature(this.activeTermKey, terms)
    if (signature === this.persistedIndexSignature) {
      // 学期集合与元信息都没有变化（例如只是切换了缓存引用），跳过整文件重写。
      return
    }
    mkdirSync(this.termsDir, { recursive: true })
    const index: TermIndexFile = {
      formatVersion: 1,
      activeTermKey: this.activeTermKey,
      updatedAt: Date.now(),
      terms,
    }
    writeAtomic(indexPath, JSON.stringify(index, null, 2))
    this.persistedIndexSignature = signature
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

  private applyForecastArchive(
    rawText: string,
    filePath: string,
    sourceName: string,
  ): ForecastSourceInfo {
    const parsed = parseClassTimetablesJsonl(rawText, { sourceName })
    this.forecastFilePath = filePath
    this.forecastSourceName = sourceName
    this.forecastArchive = parsed
    this.forecastByKey.clear()
    for (const entry of parsed.entries) {
      this.forecastByKey.set(entry.key, entry)
    }
    return this.getForecastSourceInfo()
  }

  // ==================== 多学期档案库核心 API ====================

  /** 列出多学期全校课表库总览（活跃学期 + 各学期概要，按时间倒序） */
  listTerms(): ClassArchiveTermsOverview {
    if (this.cachedOverview && this.cachedOverview.version === this.cacheVersion) {
      return this.cachedOverview.value
    }
    const sorted = Array.from(this.terms.values()).sort(
      (a, b) => b.yearStart * 2 + b.term - (a.yearStart * 2 + a.term),
    )
    const value: ClassArchiveTermsOverview = {
      activeTermKey: this.activeTermKey,
      terms: sorted.map((state) => this.buildTermSummary(state)),
    }
    this.cachedOverview = { version: this.cacheVersion, value }
    return value
  }

  /** 当前默认活跃学期标识 */
  getActiveTermKey(): string | null {
    return this.activeTermKey
  }

  /**
   * 上传/覆盖某个学期的全校课表。
   * - 未显式传入 yearStart/term/termKey 时，自动从内容或文件名推断学期；
   * - 自动反建该学期教室索引，并更新活跃学期与前瞻可用目标学期；
   * - 落盘到 terms/<termKey>.jsonl 并刷新 terms/index.json。
   */
  upsertTermFromRawText(
    rawText: string,
    options?: {
      sourceName?: string
      yearStart?: number
      term?: 1 | 2
      termKey?: string
      setAsActive?: boolean
      displayPath?: string
    },
  ): ClassArchiveTermSummary {
    const cleaned = rawText.replace(/^\uFEFF/, '')
    const safeName = basename(options?.sourceName || 'uploaded-class-timetables.jsonl')
    const parsed = parseClassTimetablesJsonl(cleaned, { sourceName: safeName })

    const rawTermKey = options?.termKey?.trim()
    const explicitKey = rawTermKey ? sanitizeTermKeyInput(rawTermKey) : null
    if (rawTermKey && !explicitKey) {
      throw unprocessableError(
        `学期标识「${rawTermKey}」格式不正确，请使用形如 2026-1 或 2026-2027-1 的写法`,
        'INVALID_TERM_KEY',
      )
    }
    const keyParsed = parseArchiveTermKey(explicitKey ?? '')

    let inferred: InferredArchiveTerm | null = null
    let yearStart: number
    let term: 1 | 2
    if (keyParsed) {
      yearStart = keyParsed.yearStart
      term = keyParsed.term
    } else if (
      options?.yearStart !== undefined &&
      (options?.term === 1 || options?.term === 2)
    ) {
      yearStart = options.yearStart
      term = options.term
    } else {
      inferred =
        parsed.inferredTerm ?? inferArchiveTermFromJsonl(cleaned, safeName)
      yearStart = inferred.yearStart
      term = inferred.term
    }
    const termKey = `${yearStart}-${term}`
    const termLabel = inferred?.termLabel ?? formatArchiveTermLabel(yearStart, term)
    const virtualPath = options?.displayPath ?? safeName
    const savedAt = Date.now()

    this.installTermState({
      termKey,
      yearStart,
      term,
      termLabel,
      sourceName: safeName,
      originalPath: virtualPath,
      savedAt,
      archive: parsed,
    })

    // 默认行为：上传新学期的课表自动成为活跃学期（与旧版 loadFromRawText 语义一致）
    const setAsActive = options?.setAsActive ?? true
    if (setAsActive || !this.activeTermKey) {
      this.activeTermKey = termKey
    }

    const dataPath = this.termDataPath(termKey)
    if (this.storageDir && this.termsDir && dataPath) {
      mkdirSync(this.termsDir, { recursive: true })
      writeAtomic(dataPath, cleaned)
    }
    this.cacheVersion += 1
    this.persistTermsIndex()

    const state = this.terms.get(termKey)!
    return this.buildTermSummary(state)
  }

  /** 切换默认活跃学期 */
  setActiveTerm(termKey: string): ClassArchiveTermsOverview {
    const normalized = sanitizeTermKeyInput(termKey)
    if (!normalized) {
      throw unprocessableError(
        `学期标识「${termKey}」格式不正确，请使用形如 2026-1 的写法`,
        'INVALID_TERM_KEY',
      )
    }
    if (!this.terms.has(normalized)) {
      throw termNotFoundError(`未找到学期「${termKey}」的全校课表档案，请先上传该学期课表`)
    }
    this.activeTermKey = normalized
    this.cacheVersion += 1
    this.persistTermsIndex()
    return this.listTerms()
  }

  /** 删除指定学期的全校课表档案（若删除的是活跃学期，自动回落为库中最新学期） */
  deleteTerm(termKey: string): ClassArchiveTermsOverview {
    const normalized = sanitizeTermKeyInput(termKey)
    if (!normalized) {
      throw unprocessableError(
        `学期标识「${termKey}」格式不正确，请使用形如 2026-1 的写法`,
        'INVALID_TERM_KEY',
      )
    }
    if (!this.terms.has(normalized)) {
      throw termNotFoundError(`未找到学期「${termKey}」的全校课表档案`)
    }
    this.terms.delete(normalized)
    const dataPath = this.termDataPath(normalized)
    if (dataPath && existsSync(dataPath)) {
      unlinkSync(dataPath)
    }
    if (this.activeTermKey === normalized) {
      this.activeTermKey = this.pickLatestTermKey()
    }
    this.cacheVersion += 1
    if (this.terms.size === 0 && this.storageDir) {
      // 库已空：清理索引文件，避免遗留空 index.json
      if (this.termsIndexPath && existsSync(this.termsIndexPath)) {
        unlinkSync(this.termsIndexPath)
      }
    } else {
      this.persistTermsIndex()
    }
    return this.listTerms()
  }

  /** 可自动复用历史学期推算的前瞻目标学期列表 */
  getForecastTermTargets(horizonSemesters = 4): ForecastTermTarget[] {
    const overview = this.listTerms()
    if (overview.terms.length === 0) return []
    return buildForecastTermTargets(
      overview.terms,
      overview.activeTermKey ?? this.pickLatestTermKey(),
      horizonSemesters,
    )
  }

  /** 依据目标学期标识解析其默认参考学期与届次差 */
  resolveForecastTarget(
    targetTermKey: string,
  ): ForecastTermTarget | null {
    const targets = this.getForecastTermTargets(24)
    const wanted = sanitizeTermKeyInput(targetTermKey)
    if (!wanted) return null
    return targets.find((item) => item.targetTermKey === wanted) ?? null
  }

  // ==================== 旧版单档案 API（100% 向后兼容） ====================

  /**
   * 读取档案文件前先按字节上限预检。
   *
   * `parseClassTimetablesJsonl` 内部也会校验，但那时整份内容已经被读进内存；
   * 误选几百 MB 的文件会先把进程内存打满再报错，因此这里在读取前用 `stat` 拦截。
   */
  private readArchiveText(filePath: string): string {
    const size = statSync(filePath).size
    if (size > MAX_CLASS_JSONL_BYTES) {
      const sizeMb = (size / (1024 * 1024)).toFixed(1)
      throw new ArchiveServiceError(
        `课表文件过大（约 ${sizeMb} MB），单文件上限 ${MAX_CLASS_JSONL_BYTES / (1024 * 1024)} MB，请按学院或年级拆分后再导入`,
        413,
        'PAYLOAD_TOO_LARGE',
      )
    }
    return readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')
  }

  loadFromFile(filePath: string): ClassArchiveLoadInfo {
    const raw = this.readArchiveText(filePath)
    const sourceName = basename(filePath)
    return this.loadFromRawText(raw, sourceName, filePath)
  }

  /**
   * 兼容旧接口：上传全校课表并设为活跃学期。
   * 内部走多学期库 upsertTermFromRawText，学期由内容/文件名自动推断。
   */
  loadFromRawText(
    rawText: string,
    sourceName = 'uploaded-class-timetables.jsonl',
    displayPath?: string,
  ): ClassArchiveLoadInfo {
    const summary = this.upsertTermFromRawText(rawText, {
      sourceName,
      setAsActive: true,
      displayPath,
    })
    const state = this.terms.get(summary.termKey)
    return this.buildLoadInfo(
      state!.archive,
      displayPath ?? summary.sourceName ?? sourceName,
      summary.sourceName ?? basename(sourceName),
      Boolean(this.storageDir),
    )
  }

  /** 兼容旧接口：返回活跃学期档案信息 */
  getInfo(termKey?: string): ClassArchiveLoadInfo | null {
    const state = this.getTermState(termKey)
    if (!state) return null
    return this.buildLoadInfo(
      state.archive,
      state.originalPath,
      state.sourceName,
      Boolean(this.storageDir),
    )
  }

  /**
   * 清除全校课表主档案：删除全部学期档案与磁盘持久化文件（含教室反建索引缓存）。
   * 独立前瞻参考档案（forecast reference）不受影响。
   */
  clearMainArchive(): void {
    this.terms.clear()
    this.activeTermKey = null
    this.cacheVersion += 1
    if (this.termsDir) {
      if (this.termsIndexPath && existsSync(this.termsIndexPath)) unlinkSync(this.termsIndexPath)
      if (existsSync(this.termsDir)) {
        for (const fileName of readdirSync(this.termsDir)) {
          if (fileName.endsWith('.jsonl') || fileName.endsWith('.jsonl.tmp')) {
            try {
              unlinkSync(join(this.termsDir, fileName))
            } catch {
              // 忽略单个文件删除失败
            }
          }
        }
      }
    }
    for (const path of [this.legacyMainDataPath, this.legacyMainMetaPath]) {
      if (path && existsSync(path)) {
        unlinkSync(path)
      }
    }
  }

  search(
    options: {
      keyword?: string
      college?: string
      grade?: string
      onlyWithCourses?: boolean
      limit?: number
    },
    termKey?: string,
  ): ClassTimetableSummary[] {
    const state = this.getTermState(termKey)
    if (!state) return []
    const kw = options.keyword?.trim().toLowerCase() ?? ''
    const college = options.college?.trim() ?? 'ALL'
    const grade = options.grade?.trim() ?? 'ALL'
    const onlyWithCourses = options.onlyWithCourses ?? true
    const limit = options.limit ?? 80

    const matched: ClassTimetableSummary[] = []
    const matchedIndexByKey = new Map<string, number>()
    for (const entry of state.archive.entries) {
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
      const dedupeKey = entry.key || `${entry.classId}|${entry.className}`
      const existingIndex = matchedIndexByKey.get(dedupeKey)
      if (existingIndex !== undefined) {
        if (entry.courseCount > matched[existingIndex]!.courseCount) {
          matched[existingIndex] = summary
        }
        continue
      }
      matchedIndexByKey.set(dedupeKey, matched.length)
      matched.push(summary)
      if (matched.length >= limit) break
    }
    return matched
  }

  /** 在全库（所有学期）中按 classKey 查条目，优先活跃学期 */
  getEntry(classKey: string): ClassTimetableEntry | null {
    const active = this.getTermState()
    const ordered = active
      ? [active, ...Array.from(this.terms.values()).filter((s) => s !== active)]
      : Array.from(this.terms.values())
    for (const state of ordered) {
      const hit = state.byKey.get(classKey)
      if (hit) return hit
    }
    return this.forecastByKey.get(classKey) ?? null
  }

  getClassSchedule(classKey: string, termKey?: string): SchoolClassScheduleDetail | null {
    const state = this.getTermState(termKey)
    const entry = state
      ? state.byKey.get(classKey) ?? null
      : this.getEntry(classKey)
    if (!entry) return null
    return buildSchoolClassScheduleDetail(entry)
  }

  // ---- 教室维度倒排索引 ----

  private ensureRoomIndexFor(state: TermArchiveState): RoomScheduleIndex | null {
    if (!state.archive) return null
    if (!state.roomIndex) {
      state.roomIndex = buildRoomScheduleIndex(state.archive)
      state.roomByName.clear()
      for (const room of state.roomIndex.rooms) {
        state.roomByName.set(room.roomName, room)
      }
    }
    return state.roomIndex
  }

  private ensureRoomIndex(termKey?: string): RoomScheduleIndex | null {
    const state = this.getTermState(termKey)
    if (!state) return null
    return this.ensureRoomIndexFor(state)
  }

  getRoomIndexOverview(termKey?: string): RoomIndexOverview {
    const state = this.getTermState(termKey)
    if (!state) {
      return {
        loaded: false,
        sourceFilePath: null,
        totalRooms: 0,
        campuses: [],
        buildings: [],
      }
    }
    const index = this.ensureRoomIndexFor(state)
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
      sourceFilePath: state.originalPath,
      totalRooms: index.totalRooms,
      campuses: index.campuses,
      buildings: Array.from(buildingSet).sort(),
    }
  }

  listIndexedRooms(
    options: {
      campus?: string
      building?: string
      keyword?: string
      limit?: number
    },
    termKey?: string,
  ): IndexedRoomSummary[] {
    const index = this.ensureRoomIndex(termKey)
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

  getRoomScheduleDetail(roomName: string, termKey?: string): IndexedRoomDetail | null {
    const state = this.getTermState(termKey)
    if (!state) return null
    this.ensureRoomIndexFor(state)
    return state.roomByName.get(roomName) ?? null
  }

  // ---- 前瞻课表数据源与推算 ----

  /** 前瞻数据源优先级：独立参考档案 > 指定 termKey 学期 > 活跃学期 */
  private getEffectiveForecastArchive(termKey?: string): ParsedClassTimetableArchive | null {
    if (!termKey?.trim()) {
      if (this.forecastArchive) return this.forecastArchive
    }
    const state = this.getTermState(termKey)
    return state?.archive ?? this.forecastArchive ?? null
  }

  loadForecastArchiveFromFile(filePath: string): ForecastSourceInfo {
    const raw = this.readArchiveText(filePath)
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
    if (this.storageDir) {
      mkdirSync(this.storageDir, { recursive: true })
      const dataPath = this.legacyForecastDataPath
      const metaPath = this.legacyForecastMetaPath
      if (dataPath && metaPath) {
        writeAtomic(dataPath, cleaned)
        const meta: ArchiveMeta = {
          originalPath: virtualPath,
          sourceName: safeName,
          savedAt: Date.now(),
        }
        writeAtomic(metaPath, JSON.stringify(meta, null, 2))
      }
    }
    return info
  }

  clearForecastArchive(): ForecastSourceInfo {
    this.forecastArchive = null
    this.forecastFilePath = null
    this.forecastSourceName = null
    this.forecastByKey.clear()
    for (const path of [this.legacyForecastDataPath, this.legacyForecastMetaPath]) {
      if (path && existsSync(path)) unlinkSync(path)
    }
    return this.getForecastSourceInfo()
  }

  getForecastSourceInfo(termKey?: string): ForecastSourceInfo {
    const wanted = termKey?.trim()
    const isCustom = !wanted && Boolean(this.forecastArchive)
    const state = this.getTermState(wanted || undefined)
    const active = isCustom ? this.forecastArchive : state?.archive ?? this.forecastArchive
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
    const filePath = isCustom ? this.forecastFilePath : state?.originalPath ?? this.forecastFilePath
    const sourceName = isCustom
      ? this.forecastSourceName
      : state?.sourceName ?? this.forecastSourceName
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

  getForecastOptions(termKey?: string): ForecastTargetOption[] {
    const active = this.getEffectiveForecastArchive(termKey)
    if (!active) return []
    return collectForecastOptions(active)
  }

  /**
   * 前瞻推算核心入口。
   * - 传入 targetTermKey 时自动从 getForecastTermTargets() 解析默认参考学期与届次差；
   * - 传入 referenceTermKey 时显式指定参考学期（优先级高于 targetTermKey 的默认值）；
   * - 都不传时沿用旧行为：独立参考档案优先，否则使用活跃学期。
   */
  computeForecast(params: {
    collegeName?: string
    majorName: string
    targetGrade: number
    gradeDelta?: number
    selectedReferenceClassKey?: string | null
    termKey?: string
    referenceTermKey?: string
    targetTermKey?: string
  }): ForecastScheduleResult {
    let archive: ParsedClassTimetableArchive | null = null
    let gradeDelta = params.gradeDelta

    const referenceTermKey = params.referenceTermKey?.trim() || undefined
    const targetTermKey = params.targetTermKey?.trim() || undefined

    if (referenceTermKey) {
      archive = this.getEffectiveForecastArchive(referenceTermKey)
      if (!archive) {
        throw termNotFoundError(
          `未找到参考学期「${referenceTermKey}」的全校课表档案，请先上传该学期课表`,
          'FORECAST_REFERENCE_NOT_FOUND',
        )
      }
    } else if (targetTermKey) {
      const target = this.resolveForecastTarget(targetTermKey)
      if (!target) {
        throw unprocessableError(
          `未找到目标学期「${targetTermKey}」可用的历史同季节参考学期，请先上传对应季节的历届全校课表`,
        )
      }
      archive = this.getEffectiveForecastArchive(target.defaultReferenceTermKey)
      if (!archive) {
        throw termNotFoundError(
          `未找到目标学期「${targetTermKey}」默认参考学期「${target.defaultReferenceTermKey}」的全校课表档案`,
          'FORECAST_REFERENCE_NOT_FOUND',
        )
      }
      if (gradeDelta === undefined) gradeDelta = target.defaultGradeDelta
    } else {
      archive = this.getEffectiveForecastArchive(params.termKey)
    }

    if (!archive) {
      throw new ArchiveServiceError(
        '请先加载全校课表 JSONL 档案或选择历史学期参考档案',
        404,
        'ARCHIVE_NOT_LOADED',
      )
    }
    // 年级（届次）必须是可识别的四位年份，否则无法定位历史参考班级。
    if (
      !Number.isInteger(params.targetGrade) ||
      params.targetGrade < 2000 ||
      params.targetGrade > 2099
    ) {
      throw unprocessableError(
        `不支持的年级「${String(params.targetGrade)}」，请填写形如 2024 的四位入学年份`,
        'FORECAST_TARGET_UNAVAILABLE',
      )
    }
    if (gradeDelta !== undefined && !Number.isInteger(gradeDelta)) {
      throw unprocessableError('届次差必须为整数', 'FORECAST_TARGET_UNAVAILABLE')
    }
    return buildForecastSchedule(archive, {
      collegeName: params.collegeName,
      majorName: params.majorName,
      targetGrade: params.targetGrade,
      gradeDelta,
      selectedReferenceClassKey: params.selectedReferenceClassKey,
    })
  }
}
