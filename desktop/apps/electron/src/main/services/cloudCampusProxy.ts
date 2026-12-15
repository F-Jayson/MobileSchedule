import type {
  CampusManifest,
  CampusSnapshot,
  ClassArchiveLoadInfo,
  ClassArchiveTermsOverview,
  DesktopCampusCloudSyncResult,
  ForecastScheduleResult,
  ForecastSourceInfo,
  ForecastTargetOption,
  ForecastTermTarget,
  IndexedRoomDetail,
  IndexedRoomSummary,
  RoomIndexOverview,
  SchoolClassScheduleDetail,
  ClassTimetableSummary,
} from '@fjnu-schedule/core'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'
import type { CampusSnapshotStore } from '../repo/campusSnapshotStore.js'
import type { ClassTimetableArchiveService } from '../services/classTimetableArchiveService.js'
import type { CloudAccountService } from './cloudAccountService.js'

/** 云端快照请求超时：完整校园快照体积较大，单独放宽。 */
const CAMPUS_SNAPSHOT_TIMEOUT_MS = 30_000

export interface CloudCampusProxyDeps {
  cloudAccountService: CloudAccountService
  campusSnapshotStore: CampusSnapshotStore
  classArchiveService: ClassTimetableArchiveService
  changeBus: ScheduleChangeBus
}

/** 把查询参数拼成路径，自动丢弃 undefined / null / 空串。 */
export function buildCampusQueryPath(
  path: string,
  query: Record<string, string | number | boolean | undefined | null>,
): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

/**
 * 校园公共数据集（全校课表档案 / 空教室快照 / 前瞻参考）的云端代理。
 *
 * 设计目标：**本地优先、云端兜底、离线不坏**。
 * - 本地 `ClassTimetableArchiveService` 已导入任意学期档案时，读取类接口一律走本地（含只读查询）；
 * - 本地一个档案都没有且 `autoSyncCampus` 为真时，自动代理到 `${origin}/api/v1/campus/*`（公开只读，无需登录）；
 * - 云端请求任何失败都会安静回退到本地空结果，绝不向界面抛错，纯离线使用不受影响。
 */
export class CloudCampusProxy {
  constructor(private readonly deps: CloudCampusProxyDeps) {}

  private get cloud(): CloudAccountService {
    return this.deps.cloudAccountService
  }

  private get archive(): ClassTimetableArchiveService {
    return this.deps.classArchiveService
  }

  /** 是否允许走云端代理：自动同步开关打开，且本地没有任何学期档案。 */
  shouldUseCloud(termKey?: string): boolean {
    if (!this.cloud.isAutoSyncCampusEnabled()) return false
    try {
      // 指定了 termKey：本地有该学期就用本地，没有才去云端找
      const wanted = termKey?.trim()
      if (wanted) {
        const info = this.archive.getInfo(wanted)
        return info === null
      }
      const overview = this.archive.listTerms()
      return overview.terms.length === 0
    } catch {
      return false
    }
  }

  /** 云端查询：结果为空/失败时返回 fallback。 */
  private async query<T>(path: string, parse: (text: string) => T, fallback: T): Promise<T> {
    if (!this.cloud.isAutoSyncCampusEnabled()) return fallback
    try {
      const value = await this.cloud.publicRequest<T>(path, parse)
      return value === null || value === undefined ? fallback : value
    } catch {
      return fallback
    }
  }

  private parseJson(text: string): unknown {
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  }

  // ==================== 校园共享数据清单与云同步 ====================

  /** 拉取公开的校园共享数据集清单（本地已有数据时也允许用于状态展示）。 */
  async getCampusManifest(): Promise<CampusManifest | null> {
    if (!this.cloud.isAutoSyncCampusEnabled()) return null
    try {
      const text = await this.cloud.publicRequest<string>('/api/v1/campus/manifest', (raw) => raw)
      const parsed = this.parseJson(text)
      return parsed && typeof parsed === 'object' ? (parsed as CampusManifest) : null
    } catch {
      return null
    }
  }

  /** 拉取公开的云端多学期总览。 */
  async getCampusTerms(): Promise<ClassArchiveTermsOverview | null> {
    if (!this.cloud.isAutoSyncCampusEnabled()) return null
    try {
      const text = await this.cloud.publicRequest<string>('/api/v1/campus/terms', (raw) => raw)
      const parsed = this.parseJson(text)
      return parsed && typeof parsed === 'object' ? (parsed as ClassArchiveTermsOverview) : null
    } catch {
      return null
    }
  }

  /**
   * 拉取云端校园共享数据并落盘到本地：
   * 1. `GET /api/v1/campus/snapshot` 空教室快照 → `campusSnapshotStore.saveRawJson` 持久化；
   * 2. `GET /api/v1/campus/terms` 统计学期数（含活跃学期）；
   * 成功后触发 `changeBus.emitChange('settings')`，失败静默回退。
   */
  async syncCampusSnapshot(): Promise<DesktopCampusCloudSyncResult> {
    let snapshotUpdated = false
    let termsCount = 0
    let activeTermKey: string | null = null
    let message = '云端暂未发布校园共享数据'

    try {
      const raw = await this.cloud.publicRequest<string>(
        '/api/v1/campus/snapshot',
        (text) => text,
        { timeoutMs: CAMPUS_SNAPSHOT_TIMEOUT_MS },
      )
      const trimmed = raw.trim()
      if (trimmed && trimmed !== 'null') {
        const saved: CampusSnapshot = this.deps.campusSnapshotStore.saveRawJson(trimmed)
        snapshotUpdated = true
        message = `已从云端同步空教室快照（${saved.academicYear || '未知学年'} 第 ${
          saved.term ?? 1
        } 学期 · ${saved.rooms.length} 间教室）`
      }
    } catch {
      // 云端未发布快照或网络不可用：安静跳过，不破坏离线使用
    }

    const overview = await this.getCampusTerms()
    if (overview) {
      termsCount = Array.isArray(overview.terms) ? overview.terms.length : 0
      activeTermKey = overview.activeTermKey ?? null
      if (termsCount > 0) {
        message = snapshotUpdated
          ? `${message}；云端全校课表库共 ${termsCount} 个学期`
          : `已获取云端全校课表库学期列表（共 ${termsCount} 个学期）`
      }
    }

    if (snapshotUpdated || termsCount > 0) {
      this.deps.changeBus.emitChange('settings')
    }
    return { snapshotUpdated, termsCount, activeTermKey, message }
  }

  // ==================== 本地优先 + 云端兜底的读取接口 ====================

  /** 多学期全校课表库总览：本地有档案用本地，否则代理云端。 */
  async listTerms(): Promise<ClassArchiveTermsOverview> {
    const local = this.archive.listTerms()
    if (!this.shouldUseCloud()) return local
    const remote = await this.getCampusTerms()
    return remote ?? local
  }

  /** 前瞻目标学期列表：本地可推算则用本地，否则代理云端。 */
  async getForecastTermTargets(horizonSemesters?: number): Promise<ForecastTermTarget[]> {
    const local = this.archive.getForecastTermTargets(horizonSemesters)
    if (local.length > 0 || !this.shouldUseCloud()) return local
    return this.query<ForecastTermTarget[]>(
      buildCampusQueryPath('/api/v1/campus/forecast/targets', {
        horizon: horizonSemesters,
      }),
      (text) => {
        const parsed = this.parseJson(text)
        return Array.isArray(parsed) ? (parsed as ForecastTermTarget[]) : []
      },
      [],
    )
  }

  /** 全校班级课表档案信息。 */
  async getClassArchiveInfo(termKey?: string): Promise<ClassArchiveLoadInfo | null> {
    const local = this.archive.getInfo(termKey)
    if (local || !this.shouldUseCloud(termKey)) return local
    return this.query<ClassArchiveLoadInfo | null>(
      buildCampusQueryPath('/api/v1/campus/class-archive/info', { termKey }),
      (text) => {
        const parsed = this.parseJson(text)
        return parsed && typeof parsed === 'object' ? (parsed as ClassArchiveLoadInfo) : null
      },
      null,
    )
  }

  /** 全校班级检索。 */
  async searchClassArchive(
    options: {
      keyword?: string
      college?: string
      grade?: string
      onlyWithCourses?: boolean
      limit?: number
    },
    termKey?: string,
  ): Promise<ClassTimetableSummary[]> {
    const local = this.archive.search(options, termKey)
    if (local.length > 0 || !this.shouldUseCloud(termKey)) return local
    return this.query<ClassTimetableSummary[]>(
      buildCampusQueryPath('/api/v1/campus/class-archive/search', {
        keyword: options.keyword,
        college: options.college,
        grade: options.grade,
        onlyWithCourses: options.onlyWithCourses,
        limit: options.limit,
        termKey,
      }),
      (text) => {
        const parsed = this.parseJson(text)
        return Array.isArray(parsed) ? (parsed as ClassTimetableSummary[]) : []
      },
      [],
    )
  }

  /** 指定班级的完整课表。 */
  async getClassSchedule(
    classKey: string,
    termKey?: string,
  ): Promise<SchoolClassScheduleDetail | null> {
    const local = this.archive.getClassSchedule(classKey, termKey)
    if (local || !this.shouldUseCloud(termKey)) return local
    return this.query<SchoolClassScheduleDetail | null>(
      buildCampusQueryPath(`/api/v1/campus/school-schedule/${encodeURIComponent(classKey)}`, {
        termKey,
      }),
      (text) => {
        const parsed = this.parseJson(text)
        return parsed && typeof parsed === 'object'
          ? (parsed as SchoolClassScheduleDetail)
          : null
      },
      null,
    )
  }

  /** 教室倒排索引总览。 */
  async getRoomOverview(termKey?: string): Promise<RoomIndexOverview> {
    const local = this.archive.getRoomIndexOverview(termKey)
    if (local.loaded || !this.shouldUseCloud(termKey)) return local
    return this.query<RoomIndexOverview>(
      buildCampusQueryPath('/api/v1/campus/rooms/overview', { termKey }),
      (text) => {
        const parsed = this.parseJson(text)
        if (parsed && typeof parsed === 'object') return parsed as RoomIndexOverview
        return local
      },
      local,
    )
  }

  /** 教室列表。 */
  async listRooms(
    options: {
      campus?: string
      building?: string
      keyword?: string
      limit?: number
    },
    termKey?: string,
  ): Promise<IndexedRoomSummary[]> {
    const local = this.archive.listIndexedRooms(options, termKey)
    if (local.length > 0 || !this.shouldUseCloud(termKey)) return local
    return this.query<IndexedRoomSummary[]>(
      buildCampusQueryPath('/api/v1/campus/rooms', {
        campus: options.campus,
        building: options.building,
        keyword: options.keyword,
        limit: options.limit,
        termKey,
      }),
      (text) => {
        const parsed = this.parseJson(text)
        return Array.isArray(parsed) ? (parsed as IndexedRoomSummary[]) : []
      },
      [],
    )
  }

  /** 单间教室的完整课表。 */
  async getRoomDetail(roomName: string, termKey?: string): Promise<IndexedRoomDetail | null> {
    const local = this.archive.getRoomScheduleDetail(roomName, termKey)
    if (local || !this.shouldUseCloud(termKey)) return local
    return this.query<IndexedRoomDetail | null>(
      buildCampusQueryPath('/api/v1/campus/rooms/detail', { roomName, termKey }),
      (text) => {
        const parsed = this.parseJson(text)
        return parsed && typeof parsed === 'object' ? (parsed as IndexedRoomDetail) : null
      },
      null,
    )
  }

  /** 前瞻推算数据源信息。 */
  async getForecastSourceInfo(termKey?: string): Promise<ForecastSourceInfo> {
    const local = this.archive.getForecastSourceInfo(termKey)
    if (local.loaded || !this.shouldUseCloud(termKey)) return local
    return this.query<ForecastSourceInfo>(
      buildCampusQueryPath('/api/v1/campus/forecast/info', { termKey }),
      (text) => {
        const parsed = this.parseJson(text)
        return parsed && typeof parsed === 'object' ? (parsed as ForecastSourceInfo) : local
      },
      local,
    )
  }

  /** 前瞻可选学院/专业/年级。 */
  async getForecastOptions(termKey?: string): Promise<ForecastTargetOption[]> {
    const local = this.archive.getForecastOptions(termKey)
    if (local.length > 0 || !this.shouldUseCloud(termKey)) return local
    return this.query<ForecastTargetOption[]>(
      buildCampusQueryPath('/api/v1/campus/forecast/options', { termKey }),
      (text) => {
        const parsed = this.parseJson(text)
        return Array.isArray(parsed) ? (parsed as ForecastTargetOption[]) : []
      },
      [],
    )
  }

  /** 前瞻推算。本地能算则本地算；本地无数据源时尝试代理云端（限流 429 会安静失败）。 */
  async computeForecast(params: {
    collegeName?: string
    majorName: string
    targetGrade: number
    gradeDelta?: number
    selectedReferenceClassKey?: string | null
    termKey?: string
    targetTermKey?: string
    referenceTermKey?: string
  }): Promise<ForecastScheduleResult> {
    const localLoaded = this.archive.getForecastSourceInfo(params.termKey).loaded
    if (localLoaded || !this.shouldUseCloud(params.termKey)) {
      return this.archive.computeForecast(params)
    }
    try {
      const remote = await this.cloud.publicRequest<ForecastScheduleResult>(
        '/api/v1/campus/forecast/compute',
        (text) => JSON.parse(text) as ForecastScheduleResult,
        { method: 'POST', body: params },
      )
      if (remote && Array.isArray(remote.courses)) return remote
    } catch {
      // 云端不可用或限流：回退到本地（会抛出「请先加载全校课表 JSONL 档案」的明确提示）
    }
    return this.archive.computeForecast(params)
  }
}
