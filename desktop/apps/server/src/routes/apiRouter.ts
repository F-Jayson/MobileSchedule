import { createHash } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import {
  FJNU_DEFAULT_TOTAL_SECTIONS,
  convertClassEntryToParsedSchedule,
  generateSemesterIcs,
  parseZhengfangKbListResponse,
  type AdminCampusStatus,
  type AppBootstrapInfo,
  type AuthUser,
  type CalendarSubscriptionStatus,
  type CampusAuditAction,
  type CampusDatasetType,
  type CampusManifest,
  type CampusSnapshot,
  type CampusSnapshotSummary,
  type ClassArchiveLoadInfo,
  type ClassArchiveTermsOverview,
  type DatabaseHealthReport,
  type ForecastSourceInfo,
  type ForecastTermTarget,
  type RedeemedScheduleShare,
  type RedeemedShareSchedule,
  type RoomIndexOverview,
  type ScheduleShareCreated,
  type Semester,
  type SharedScheduleCourseItem,
  type SharedScheduleSnapshot,
  type ShareKeyCreated,
} from '@fjnu-schedule/core'
import {
  CampusSnapshotStore,
  ClassTimetableArchiveService,
  DesktopPreferencesSchema,
} from '@fjnu-schedule/storage'
import { z, ZodError } from 'zod'
import { extractRequestToken, resolveAuthCookieNames, resolveRequestOrigin } from '../auth/oidcRouter.js'
import type { ServerConfig } from '../config.js'
import type { AuthDatabase } from '../db/authDatabase.js'
import type { CloudSyncService } from '../services/cloudSyncService.js'
import { CloudSyncConflictError } from '../services/cloudSyncService.js'
import { createSlidingRateLimiter } from '../services/rateLimiter.js'
import { describeConstraintViolation } from './constraintMessages.js'
import { resolvePersistedSecret } from '../services/secretStore.js'
import type { UserWorkspace, UserWorkspaceManager } from '../services/userWorkspaceManager.js'

declare global {
  namespace Express {
    interface Request {
      /**
       * 当前请求的登录用户。
       *
       * 注意：这是一个**懒加载 getter**（见 createApiRouter 中的初始化中间件），
       * 只有真正被读取时才查询一次会话库，并在本次请求内缓存结果。
       * 公开只读接口（`/campus/*`）不读取该字段，因此不会触发同步 SQLite 查询。
       */
      authUser?: AuthUser | null
    }
  }
}

const PositiveIdSchema = z.coerce.number().int().positive()
const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const TimeHmSchema = z.string().regex(/^\d{2}:\d{2}$/)

const SectionTimeSchema = z.object({
  section: z.number().int().min(1).max(20),
  start: TimeHmSchema,
  end: TimeHmSchema,
})

const SemesterConfigDraftSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  firstWeekMonday: IsoDateSchema,
  totalWeeks: z.number().int().min(1).max(60),
  totalSections: z.number().int().min(1).max(20),
  sectionTimes: z.array(SectionTimeSchema).min(1).max(20),
})

const ArrangementDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  teacher: z.string().max(80).nullable().optional(),
  location: z.string().max(120).nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7),
  startSection: z.number().int().min(1).max(20),
  endSection: z.number().int().min(1).max(20),
  weeks: z.array(z.number().int().min(1).max(60)).min(1),
})

const OverrideDraftSchema = z.object({
  semesterId: PositiveIdSchema,
  type: z.enum(['HOLIDAY_OFF', 'MAKEUP_DAY', 'CANCEL_COURSE', 'RESCHEDULE_COURSE']),
  targetCourseId: PositiveIdSchema.nullable().optional(),
  targetWeek: z.number().int().min(1).max(60).nullable().optional(),
  sourceDate: IsoDateSchema.nullable().optional(),
  mappedDate: IsoDateSchema.nullable().optional(),
  overrideLocation: z.string().max(120).nullable().optional(),
  overrideStartSection: z.number().int().min(1).max(20).nullable().optional(),
  overrideEndSection: z.number().int().min(1).max(20).nullable().optional(),
  reason: z.string().max(200).nullable().optional(),
})

const CourseTaskDraftSchema = z.object({
  courseId: PositiveIdSchema,
  title: z.string().trim().min(1).max(160),
  content: z.string().max(2000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']),
})

const CampusTaskDraftSchema = z.object({
  semesterId: PositiveIdSchema,
  title: z.string().trim().min(1).max(160),
  content: z.string().max(2000).nullable().optional(),
  deadlineEpochMillis: z.number().int().positive(),
  type: z.enum(['HOMEWORK', 'EXAM', 'EXPERIMENT', 'CUSTOM']),
})

const ZhengfangTermSchema = z.object({
  yearStart: z.number().int().min(1900).max(2098),
  term: z.union([z.literal(1), z.literal(2)]),
})

const WebDavConfigSchema = z.object({
  serverUrl: z.string().max(300),
  username: z.string().max(160),
  password: z.string().max(300),
  remoteDir: z.string().max(200),
})

function sanitizeClassArchiveInfo(info: ClassArchiveLoadInfo | null): ClassArchiveLoadInfo | null {
  if (!info) return null
  const label = info.sourceName || 'campus-timetables.jsonl'
  return {
    ...info,
    filePath: label,
    sourceName: label,
  }
}

function sanitizeRoomOverview(overview: RoomIndexOverview): RoomIndexOverview {
  return {
    ...overview,
    sourceFilePath: overview.loaded ? '校园共享全校课表档案' : null,
  }
}

function sanitizeForecastInfo(info: ForecastSourceInfo): ForecastSourceInfo {
  const label = info.sourceName || (info.loaded ? 'campus-forecast.jsonl' : null)
  return {
    ...info,
    filePath: label,
    sourceName: label,
  }
}

/** 多学期档案库总览脱敏：仅保留来源文件名，不含服务器本地路径 */
function sanitizeTermsOverview(overview: ClassArchiveTermsOverview): ClassArchiveTermsOverview {
  return {
    activeTermKey: overview.activeTermKey,
    terms: overview.terms.map((item) => ({
      ...item,
      sourceName: item.sourceName || null,
    })),
  }
}

const SemesterTermKeyParamSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-[12]$/, 'termKey 必须为 "YYYY-1" 或 "YYYY-2" 格式')

/** 生成对外可见的空教室快照概要（不含服务器本地路径） */
function buildSnapshotSummary(snapshot: CampusSnapshot | null): CampusSnapshotSummary {
  if (!snapshot) {
    return {
      loaded: false,
      academicYear: '',
      term: 0,
      roomCount: 0,
      sourceName: null,
      generatedAt: null,
      digest: null,
    }
  }
  // 快照若自带 sourceDigest（Android CampusSnapshotCodec 生成的内容摘要），优先透传给客户端，
  // 这样 Android 端可以直接与本地快照的 sourceDigest 精准比对，避免重复下载大文件。
  const rawRecord = snapshot as unknown as Record<string, unknown>
  const rawSourceDigest = typeof rawRecord.sourceDigest === 'string' ? rawRecord.sourceDigest.trim() : ''
  const rawGeneratedAt = typeof rawRecord.generatedAt === 'string' ? rawRecord.generatedAt.trim() : ''
  const digest = rawSourceDigest.length > 0
    ? rawSourceDigest
    : createHash('sha256').update(JSON.stringify(snapshot)).digest('hex').slice(0, 16)
  return {
    loaded: true,
    academicYear: snapshot.academicYear ?? '',
    term: Number(snapshot.term ?? 1),
    roomCount: snapshot.rooms.length,
    sourceName: 'campus-snapshot.json',
    generatedAt: rawGeneratedAt.length > 0 ? rawGeneratedAt : null,
    digest,
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** 可选的对外错误类别（白名单形态，如 `SYNC_REVISION_CONFLICT`） */
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export interface ErrorResponsePayload {
  status: number
  error: string
  code: string
}

/**
 * 统一错误映射（供 apiRouter 与 app 全局错误出口共用，保证两层语义完全一致）。
 *
 * 分类优先级（从具体到一般）：
 * 1. `ZodError` → 400 `VALIDATION_ERROR`（含首条 issue 的字段路径）；
 * 2. body-parser `entity.too.large` / 413 → 413 `PAYLOAD_TOO_LARGE`；
 * 3. body-parser `entity.parse.failed` → 400 `INVALID_JSON`；
 * 4. `HttpError` → 其 `status` 与可读中文 `message`；
 * 5. 其它带合法 4xx `status`/`statusCode` 的业务错误（如存储层 `ArchiveServiceError`）
 *    → 对应 4xx 且**保留**业务可读提示（生产环境同样不替换为通用 500 文案）；
 * 6. SQLite 约束失败 → 422/409 `CONSTRAINT_VIOLATION`；
 * 7. 其余未知异常 → 500 `INTERNAL_ERROR`（非生产环境透出原始消息便于联调）。
 *
 * `code` 始终取自白名单：`HttpError.code`、固定类别常量或 `HTTP_<status>`，
 * 绝不直接把内部 `err.name` 透出。
 */
export function mapErrorToHttpResponse(
  err: unknown,
  options: { nodeEnv: string; maxUploadMb: number },
): ErrorResponsePayload {
  if (err instanceof ZodError) {
    const first = err.issues[0]
    const fieldPath = first ? first.path.filter((seg) => String(seg).length > 0).join('.') : ''
    return {
      status: 400,
      error: `参数校验失败（${fieldPath || 'body'}）：${first?.message ?? '参数格式不正确'}`,
      code: 'VALIDATION_ERROR',
    }
  }

  const statusBearing = typeof err === 'object' && err !== null ? (err as StatusBearingError) : null
  const errorType = typeof statusBearing?.type === 'string' ? statusBearing.type : ''
  const clientStatus = readClientErrorStatus(err)

  if (errorType === 'entity.too.large' || clientStatus === 413) {
    return {
      status: 413,
      error: `上传内容过大：单次请求上限 ${options.maxUploadMb} MB，请压缩或拆分后再上传`,
      code: 'PAYLOAD_TOO_LARGE',
    }
  }
  if (errorType === 'entity.parse.failed') {
    return {
      status: 400,
      error: '请求体不是合法的 JSON，请检查字段格式（如多余逗号、未闭合的引号）后重试',
      code: 'INVALID_JSON',
    }
  }

  if (err instanceof HttpError) {
    return {
      status: err.status,
      error: err.message,
      code: readBusinessCode(err) ?? `HTTP_${err.status}`,
    }
  }

  if (clientStatus !== null) {
    const message = err instanceof Error && err.message ? err.message : '请求未被接受，请检查后重试'
    return {
      status: clientStatus,
      error: message,
      code: readBusinessCode(err) ?? `HTTP_${clientStatus}`,
    }
  }

  const constraint = describeConstraintViolation(err)
  if (constraint) {
    return { status: constraint.status, error: constraint.message, code: 'CONSTRAINT_VIOLATION' }
  }

  const isErrorObj = err instanceof Error
  return {
    status: 500,
    error:
      isErrorObj && options.nodeEnv !== 'production'
        ? err.message || '请求处理失败'
        : '服务器内部错误，请稍后重试',
    code: 'INTERNAL_ERROR',
  }
}

/** 带 4xx 语义的业务错误（`HttpError` / 存储层 `ArchiveServiceError` / body-parser 错误） */
interface StatusBearingError {
  status?: unknown
  statusCode?: unknown
  code?: unknown
  type?: unknown
}

/** 读取错误对象上合法的 4xx 状态码；500+ 与非法值一律返回 null（按未知异常处理） */
function readClientErrorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null
  const candidate = err as StatusBearingError
  for (const raw of [candidate.status, candidate.statusCode]) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 400 && raw <= 499) {
      return raw
    }
    // body-parser 的 `status` 一定是数字；这里不解析字符串，避免畸形输入干扰分类。
  }
  return null
}

/** 业务错误自带的 `code`：只接受全大写标识符形态，其余（如内部堆栈名）丢弃 */
function readBusinessCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null
  const raw = (err as StatusBearingError).code
  if (typeof raw !== 'string' || !/^[A-Z][A-Z0-9_]{2,63}$/.test(raw)) return null
  return raw
}

export function createApiRouter(options: {
  config: ServerConfig
  authDb: AuthDatabase
  workspaces: UserWorkspaceManager
  cloudSync: CloudSyncService
  campusSnapshotStore: CampusSnapshotStore
  classArchiveService: ClassTimetableArchiveService
}) {
  const { config, authDb, workspaces, cloudSync, campusSnapshotStore, classArchiveService } = options
  const router = Router()
  const cookieNames = resolveAuthCookieNames(config)
  // 日历订阅 token 的静态加密种子：显式配置优先，否则用落盘的随机密钥，
  // 不能用 dataDir 之类可推导的值（拿到 auth.sqlite 即可还原订阅 token）。
  const calendarSecretSeed = resolvePersistedSecret(
    config.dataDir,
    '.calendar-secret',
    config.webDavEncryptionKey || config.oidc?.clientSecret || null,
  )

  // 限时密钥兑换防暴力破解限流（每 IP 5 分钟最多 25 次）
  const redeemRateLimiter = createSlidingRateLimiter(25, 5 * 60 * 1000)
  const checkRedeemRateLimit = (ip: string): boolean => redeemRateLimiter(ip).allowed

  // 前瞻课表计算是纯 CPU 重活且无需登录，按 IP 限流避免被匿名请求打满
  const forecastRateLimiter = createSlidingRateLimiter(20, 5 * 60 * 1000)

  /**
   * 上传文本的显式字符上限（P2-17）。
   *
   * express 的 `limit: '<N>mb'` 校验的是**整个请求体字节数**，一旦超限只会抛
   * `entity.too.large`，客户端拿不到「哪个字段超标」。因此在 Zod 层补一道与
   * `maxUploadMb` 对齐的显式 `.max()`：UTF-8 下每个字符至少占 1 字节，
   * 超长的字符串必然先在这里被拦下并给出字段级中文提示。
   */
  const maxUploadChars = Math.max(1024, Math.floor(config.maxUploadMb * 1024 * 1024))
  const uploadTooLongMessage = `内容超出单次上传上限（${config.maxUploadMb} MB），请压缩或拆分后再上传`

  /** 管理员上传：空教室快照 / 课表备份等 JSON 字符串载荷 */
  const RawUploadJsonSchema = z
    .string()
    .min(2, '内容不能为空')
    .max(maxUploadChars, uploadTooLongMessage)
  /** 管理员上传：全校课表 JSONL 文本载荷 */
  const RawUploadTextSchema = z
    .string()
    .min(2, '内容不能为空')
    .max(maxUploadChars, uploadTooLongMessage)


  // 会话解析采用**懒加载 + 单请求缓存**（P2-16）：
  // 公开只读接口（/campus/terms、/campus/manifest、/campus/snapshot、/campus/class-archive/*、
  // /campus/rooms/*、/campus/forecast/* …）完全不需要用户态，不应为每个请求都执行一次
  // 同步 SQLite 会话查询。因此这里把 `authUser` 定义为 getter：首次读取才查库，
  // 之后命中本次请求内的闭包缓存；`/auth/me` 与所有 requireAuth/requireAdmin 路由
  // 读取方式不变，行为与原先「每个请求都查一次」完全一致（同一 token → 同一结果）。
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    let resolved = false
    let cachedUser: AuthUser | null = null
    let cachedToken: string | null | undefined
    Object.defineProperty(req, 'authUser', {
      configurable: true,
      enumerable: true,
      get(): AuthUser | null {
        const token = extractRequestToken(req, cookieNames.sessionCookie)
        if (resolved && cachedToken === token) {
          return cachedUser
        }
        cachedToken = token
        cachedUser = token ? authDb.findUserBySessionToken(token) : null
        resolved = true
        return cachedUser
      },
      set(value: AuthUser | null | undefined) {
        // 兼容既有赋值点（如测试或未来中间件直接写入用户态）
        cachedUser = value ?? null
        cachedToken = undefined
        resolved = true
      },
    })
    next()
  })

  const requireAuth = (req: Request, _res: Response, next: NextFunction) => {
    if (!req.authUser) {
      next(new HttpError(401, '请先通过统一账号登录后再访问个人课表'))
      return
    }
    next()
  }

  const requireAdmin = (req: Request, _res: Response, next: NextFunction) => {
    if (!req.authUser) {
      next(new HttpError(401, '请先登录'))
      return
    }
    if (req.authUser.role !== 'admin') {
      next(new HttpError(403, '仅管理员可更新全校共享课表与空教室数据'))
      return
    }
    next()
  }

  const getUserWorkspace = async (req: Request): Promise<UserWorkspace> => {
    if (!req.authUser) {
      throw new HttpError(401, '请先登录')
    }
    return workspaces.getForUser(req.authUser.id)
  }

  // ==================== 管理端校园数据集状态与公开清单 ====================

  const buildTermsOverview = (): ClassArchiveTermsOverview =>
    sanitizeTermsOverview(classArchiveService.listTerms())

  const buildForecastTargets = (): ForecastTermTarget[] => classArchiveService.getForecastTermTargets()

  const buildAdminCampusStatus = (): AdminCampusStatus => ({
    classArchive: sanitizeClassArchiveInfo(classArchiveService.getInfo()),
    roomIndex: sanitizeRoomOverview(classArchiveService.getRoomIndexOverview()),
    snapshot: buildSnapshotSummary(campusSnapshotStore.load()),
    forecastReference: sanitizeForecastInfo(classArchiveService.getForecastSourceInfo()),
    auditLogs: authDb.listCampusAuditLogs(50),
    termsOverview: buildTermsOverview(),
    forecastTargets: buildForecastTargets(),
  })

  const buildCampusManifest = (): CampusManifest => {
    const archiveInfo = classArchiveService.getInfo()
    const roomOverview = classArchiveService.getRoomIndexOverview()
    const forecastInfo = classArchiveService.getForecastSourceInfo()
    const snapshot = campusSnapshotStore.load()
    const latestLog = authDb.listCampusAuditLogs(1)[0] ?? null
    return {
      updatedAt: latestLog ? latestLog.createdAt : 0,
      classArchive: archiveInfo
        ? {
            loaded: true,
            sourceName: archiveInfo.sourceName ?? null,
            totalClasses: archiveInfo.totalClasses,
            classesWithCourses: archiveInfo.classesWithCourses,
            collegeCount: archiveInfo.colleges.length,
            totalRooms: roomOverview.loaded ? roomOverview.totalRooms : 0,
            totalBuildings: roomOverview.loaded ? roomOverview.buildings.length : 0,
          }
        : null,
      snapshot: buildSnapshotSummary(snapshot),
      forecastReference: {
        loaded: forecastInfo.loaded,
        sourceName: forecastInfo.sourceName ?? null,
        sourceMode: forecastInfo.sourceMode,
        totalClasses: forecastInfo.totalClasses,
        classesWithCourses: forecastInfo.classesWithCourses,
        availableGrades: forecastInfo.availableGrades,
      },
      termsOverview: buildTermsOverview(),
      forecastTargets: buildForecastTargets(),
    }
  }

  const recordCampusAudit = (
    req: Request,
    input: {
      action: CampusAuditAction
      datasetType: CampusDatasetType
      sourceName?: string | null
      summary: string
    },
  ): void => {
    const operator = req.authUser
    if (!operator) return
    authDb.appendCampusAuditLog({
      operatorUserId: operator.id,
      operatorNickname: operator.nickname,
      action: input.action,
      datasetType: input.datasetType,
      sourceName: input.sourceName ?? null,
      summary: input.summary,
    })
  }

  // ==================== 公共校园查询（访客与登录用户均可用） ====================

  router.get('/campus/manifest', (_req, res) => {
    res.json(buildCampusManifest())
  })

  router.get('/campus/snapshot', (_req, res) => {
    res.json(campusSnapshotStore.load())
  })

  /** 多学期全校课表库总览（公开只读，脱敏） */
  router.get('/campus/terms', (_req, res) => {
    res.json(buildTermsOverview())
  })

  /** 可自动复用历史同季节学期推算的前瞻目标学期列表 */
  router.get('/campus/forecast/targets', (req, res) => {
    const { horizon } = z
      .object({ horizon: z.coerce.number().int().min(1).max(24).optional() })
      .parse(req.query)
    res.json(
      horizon ? classArchiveService.getForecastTermTargets(horizon) : buildForecastTargets(),
    )
  })

  router.get('/campus/class-archive/info', (req, res) => {
    const { termKey } = z.object({ termKey: SemesterTermKeyParamSchema.optional() }).parse(req.query)
    res.json(sanitizeClassArchiveInfo(classArchiveService.getInfo(termKey)))
  })

  router.get('/campus/class-archive/search', (req, res) => {
    const query = z
      .object({
        keyword: z.string().optional(),
        college: z.string().optional(),
        grade: z.string().optional(),
        onlyWithCourses: z
          .enum(['true', 'false', '1', '0'])
          .transform((v) => v === 'true' || v === '1')
          .optional(),
        limit: z.coerce.number().int().min(1).max(300).optional(),
        termKey: SemesterTermKeyParamSchema.optional(),
      })
      .parse(req.query)
    const { termKey, ...searchOptions } = query
    res.json(classArchiveService.search(searchOptions, termKey))
  })

  router.get('/campus/school-schedule/:classKey', (req, res) => {
    const classKey = z.string().min(1).parse(req.params.classKey)
    const { termKey } = z.object({ termKey: SemesterTermKeyParamSchema.optional() }).parse(req.query)
    res.json(classArchiveService.getClassSchedule(classKey, termKey))
  })

  router.get('/campus/rooms/overview', (req, res) => {
    const { termKey } = z.object({ termKey: SemesterTermKeyParamSchema.optional() }).parse(req.query)
    res.json(sanitizeRoomOverview(classArchiveService.getRoomIndexOverview(termKey)))
  })

  router.get('/campus/rooms', (req, res) => {
    const query = z
      .object({
        campus: z.string().optional(),
        building: z.string().optional(),
        keyword: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(300).optional(),
        termKey: SemesterTermKeyParamSchema.optional(),
      })
      .parse(req.query)
    const { termKey, ...listOptions } = query
    res.json(classArchiveService.listIndexedRooms(listOptions, termKey))
  })

  router.get('/campus/rooms/detail', (req, res) => {
    const { roomName, termKey } = z
      .object({ roomName: z.string().min(1), termKey: SemesterTermKeyParamSchema.optional() })
      .parse(req.query)
    res.json(classArchiveService.getRoomScheduleDetail(roomName, termKey))
  })

  router.get('/campus/forecast/info', (req, res) => {
    const { termKey } = z.object({ termKey: SemesterTermKeyParamSchema.optional() }).parse(req.query)
    res.json(sanitizeForecastInfo(classArchiveService.getForecastSourceInfo(termKey)))
  })

  router.get('/campus/forecast/options', (req, res) => {
    const { termKey } = z.object({ termKey: SemesterTermKeyParamSchema.optional() }).parse(req.query)
    res.json(classArchiveService.getForecastOptions(termKey))
  })

  router.post('/campus/forecast/compute', (req, res) => {
    if (!forecastRateLimiter(req.ip || 'unknown').allowed) {
      throw new HttpError(429, '前瞻课表计算请求过于频繁，请稍后再试')
    }
    const input = z
      .object({
        collegeName: z.string().optional(),
        majorName: z.string().trim().min(1),
        targetGrade: z.number().int().min(2000).max(2099),
        gradeDelta: z.number().int().min(-4).max(4).optional(),
        selectedReferenceClassKey: z.string().nullable().optional(),
        termKey: SemesterTermKeyParamSchema.optional(),
        referenceTermKey: SemesterTermKeyParamSchema.optional(),
        targetTermKey: SemesterTermKeyParamSchema.optional(),
      })
      .parse(req.body)
    res.json(classArchiveService.computeForecast(input))
  })

  // ==================== 管理员公共校园档案上传与清理 ====================
  // 说明：以下 /campus/* 写接口为历史兼容入口，保留原响应格式，同时写入审计日志。

  router.post('/campus/snapshot', requireAdmin, (req, res) => {
    const parsed = z
      .object({ rawJson: RawUploadJsonSchema, sourceName: z.string().max(180).optional() })
      .parse(req.body)
    const saved: CampusSnapshot = campusSnapshotStore.saveRawJson(parsed.rawJson)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'campus_snapshot',
      sourceName: parsed.sourceName ?? null,
      summary: `上传空教室快照：${saved.academicYear || '未知学年'} 第 ${saved.term ?? 1} 学期，共 ${saved.rooms.length} 间教室`,
    })
    res.json(saved)
  })

  router.delete('/campus/snapshot', requireAdmin, (req, res) => {
    campusSnapshotStore.clear()
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'campus_snapshot',
      summary: '清空空教室快照',
    })
    res.json({ ok: true })
  })

  router.post('/campus/class-archive', requireAdmin, (req, res) => {
    const { rawText, sourceName } = z
      .object({
        rawText: RawUploadTextSchema,
        sourceName: z.string().max(180).optional(),
      })
      .parse(req.body)
    const info = classArchiveService.loadFromRawText(rawText, sourceName)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'class_archive',
      sourceName: info.sourceName ?? sourceName ?? null,
      summary: `上传全校课表档案：${info.totalClasses} 个班级，其中 ${info.classesWithCourses} 个班有课，反建教室 ${
        classArchiveService.getRoomIndexOverview().totalRooms
      } 间`,
    })
    res.json(sanitizeClassArchiveInfo(info))
  })

  router.post('/campus/forecast/reference', requireAdmin, (req, res) => {
    const { rawText, sourceName } = z
      .object({
        rawText: RawUploadTextSchema,
        sourceName: z.string().max(180).optional(),
      })
      .parse(req.body)
    const info = classArchiveService.loadForecastArchiveFromRawText(rawText, sourceName)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'forecast_reference',
      sourceName: info.sourceName ?? sourceName ?? null,
      summary: `上传前瞻参考档案：${info.totalClasses} 个班级，其中 ${info.classesWithCourses} 个班有课`,
    })
    res.json(sanitizeForecastInfo(info))
  })

  router.delete('/campus/forecast/reference', requireAdmin, (req, res) => {
    const info = classArchiveService.clearForecastArchive()
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'forecast_reference',
      summary: '清除独立前瞻参考档案',
    })
    res.json(sanitizeForecastInfo(info))
  })

  // ==================== 管理端校园数据集（统一状态 + 审计） ====================

  router.get('/admin/campus/status', requireAdmin, (_req, res) => {
    res.json(buildAdminCampusStatus())
  })

  router.post('/admin/campus/class-archive', requireAdmin, (req, res) => {
    const { rawText, sourceName } = z
      .object({
        rawText: RawUploadTextSchema,
        sourceName: z.string().max(180).optional(),
      })
      .parse(req.body)
    const info = classArchiveService.loadFromRawText(rawText, sourceName)
    const roomOverview = classArchiveService.getRoomIndexOverview()
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'class_archive',
      sourceName: info.sourceName ?? sourceName ?? null,
      summary: `上传全校课表档案：${info.totalClasses} 个班级，其中 ${info.classesWithCourses} 个班有课，反建教室 ${roomOverview.totalRooms} 间`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.delete('/admin/campus/class-archive', requireAdmin, (req, res) => {
    classArchiveService.clearMainArchive()
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'class_archive',
      summary: '清除全校课表档案与教室反建索引',
    })
    res.json(buildAdminCampusStatus())
  })

  router.post('/admin/campus/snapshot', requireAdmin, (req, res) => {
    const parsed = z
      .object({ rawJson: RawUploadJsonSchema, sourceName: z.string().max(180).optional() })
      .parse(req.body)
    const saved = campusSnapshotStore.saveRawJson(parsed.rawJson)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'campus_snapshot',
      sourceName: parsed.sourceName ?? null,
      summary: `上传空教室快照：${saved.academicYear || '未知学年'} 第 ${saved.term ?? 1} 学期，共 ${saved.rooms.length} 间教室`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.delete('/admin/campus/snapshot', requireAdmin, (req, res) => {
    campusSnapshotStore.clear()
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'campus_snapshot',
      summary: '清空空教室快照',
    })
    res.json(buildAdminCampusStatus())
  })

  router.post('/admin/campus/forecast-reference', requireAdmin, (req, res) => {
    const { rawText, sourceName } = z
      .object({
        rawText: RawUploadTextSchema,
        sourceName: z.string().max(180).optional(),
      })
      .parse(req.body)
    const info = classArchiveService.loadForecastArchiveFromRawText(rawText, sourceName)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'forecast_reference',
      sourceName: info.sourceName ?? sourceName ?? null,
      summary: `上传前瞻参考档案：${info.totalClasses} 个班级，其中 ${info.classesWithCourses} 个班有课`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.delete('/admin/campus/forecast-reference', requireAdmin, (req, res) => {
    classArchiveService.clearForecastArchive()
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'forecast_reference',
      summary: '清除独立前瞻参考档案',
    })
    res.json(buildAdminCampusStatus())
  })

  // ---- 多学期全校课表库管理（上传/覆盖、切换活跃学期、删除单学期） ----

  router.post('/admin/campus/terms', requireAdmin, (req, res) => {
    const parsed = z
      .object({
        rawText: RawUploadTextSchema,
        sourceName: z.string().max(180).optional(),
        yearStart: z.number().int().min(1900).max(2098).optional(),
        term: z.union([z.literal(1), z.literal(2)]).optional(),
        termKey: SemesterTermKeyParamSchema.optional(),
        setAsActive: z.boolean().optional(),
      })
      .parse(req.body)

    const summary = classArchiveService.upsertTermFromRawText(parsed.rawText, {
      sourceName: parsed.sourceName,
      yearStart: parsed.yearStart,
      term: parsed.term,
      termKey: parsed.termKey,
      setAsActive: parsed.setAsActive ?? true,
    })
    const roomOverview = classArchiveService.getRoomIndexOverview(summary.termKey)
    const targets = classArchiveService.getForecastTermTargets()
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'class_archive',
      sourceName: summary.sourceName ?? parsed.sourceName ?? null,
      summary: `上传 ${summary.termLabel}（${summary.termKey}）全校课表档案：${summary.totalClasses} 个班级，其中 ${summary.classesWithCourses} 个班有课，反建教室 ${roomOverview.totalRooms} 间；当前可用前瞻目标学期 ${targets.length} 个`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.post('/admin/campus/terms/:termKey/activate', requireAdmin, (req, res, next) => {
    const termKey = SemesterTermKeyParamSchema.parse(req.params.termKey)
    let overview: ClassArchiveTermsOverview
    try {
      overview = classArchiveService.setActiveTerm(termKey)
    } catch (err) {
      next(new HttpError(404, err instanceof Error ? err.message : `未找到学期「${termKey}」`))
      return
    }
    const activeSummary = overview.terms.find((item) => item.termKey === termKey)
    recordCampusAudit(req, {
      action: 'upload',
      datasetType: 'class_archive',
      sourceName: activeSummary?.sourceName ?? null,
      summary: `切换默认活跃学期为 ${activeSummary?.termLabel ?? termKey}（${termKey}）`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.delete('/admin/campus/terms/:termKey', requireAdmin, (req, res, next) => {
    const termKey = SemesterTermKeyParamSchema.parse(req.params.termKey)
    const before = classArchiveService.listTerms().terms.find((item) => item.termKey === termKey)
    try {
      classArchiveService.deleteTerm(termKey)
    } catch (err) {
      next(new HttpError(404, err instanceof Error ? err.message : `未找到学期「${termKey}」`))
      return
    }
    recordCampusAudit(req, {
      action: 'clear',
      datasetType: 'class_archive',
      sourceName: before?.sourceName ?? null,
      summary: `删除 ${before?.termLabel ?? termKey}（${termKey}）全校课表档案`,
    })
    res.json(buildAdminCampusStatus())
  })

  router.get('/admin/campus/audit-logs', requireAdmin, (req, res) => {
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(200).optional() })
      .parse(req.query)
    res.json(authDb.listCampusAuditLogs(limit ?? 50))
  })

  // ==================== 个人工作区（按登录用户严格隔离） ====================

  router.get('/bootstrap', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const info: AppBootstrapInfo = {
      appName: '福建师范大学课程表 Web',
      appVersion: '1.6.0-web',
      platform: 'web',
      electronVersion: 'web',
      nodeVersion: process.versions.node,
      chromeVersion: 'browser',
      sqliteEngine: ws.db.engine,
      databasePath:
        req.authUser?.role === 'admin' ? ws.db.databasePath : 'cloud://isolated-user-store',
      schemaVersion: ws.db.getSchemaVersion(),
      activeSemesterCount: ws.db.countSemesters(),
      defaultSectionCount: FJNU_DEFAULT_TOTAL_SECTIONS,
    }
    res.json(info)
  })

  router.get('/db/health', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const report: DatabaseHealthReport = ws.db.healthCheck()
    res.json({
      ...report,
      databasePath:
        req.authUser?.role === 'admin' ? report.databasePath : 'cloud://isolated-user-store',
    })
  })

  // ---- 跨端云同步（Android <-> Web 自动双向同步） ----
  router.get('/sync/meta', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(cloudSync.getMeta(ws))
  })

  router.get('/sync/snapshot', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(cloudSync.exportSnapshot(ws))
  })

  router.put('/sync/snapshot', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    try {
      res.json(cloudSync.applySnapshot(ws, req.body))
    } catch (error) {
      if (error instanceof CloudSyncConflictError) {
        // 面向用户的文案与排查细节分开：客户端只展示 error，日志与技术支持看 detail。
        res.status(409).json({
          error: error.message,
          code: error.code,
          reason: error.reason,
          detail: error.detail,
          meta: error.currentMeta,
        })
        return
      }
      throw error
    }
  })

  // 云端同步方向设置：MOBILE_TO_WEB（默认）/ WEB_TO_MOBILE / BIDIRECTIONAL
  router.put('/sync/settings', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const { syncMode } = z
      .object({ syncMode: z.enum(['MOBILE_TO_WEB', 'WEB_TO_MOBILE', 'BIDIRECTIONAL']) })
      .parse(req.body ?? {})
    res.json(cloudSync.setSyncMode(ws, syncMode))
  })

  // ==================== 限时隐私比对密钥（不暴露账号/邮箱） ====================

  router.get('/share-keys', requireAuth, (req, res) => {
    res.json(authDb.listShareKeys(req.authUser!.id))
  })

  router.post('/share-keys', requireAuth, async (req, res) => {
    const input = z
      .object({
        label: z.string().trim().max(40).optional(),
        ttlMinutes: z.number().int().min(5).max(10080).default(60),
        privacyMode: z.enum(['BUSY_ONLY', 'FULL_SCHEDULE']).default('BUSY_ONLY'),
        maxUses: z.number().int().min(1).max(50).nullable().optional(),
      })
      .parse(req.body ?? {})

    const ws = await getUserWorkspace(req)
    const activeSem = ws.repository.getActiveSemester()
    if (!activeSem || !activeSem.config) {
      throw new HttpError(400, '当前云端尚无已配置的活动学期，请先在手机或网页导入课表后再生成比对密钥')
    }
    const courses = ws.repository.listSemesterCourses(activeSem.id)
    if (courses.length === 0) {
      throw new HttpError(400, '当前活动学期暂无课程，无法生成比对密钥')
    }

    const label = input.label?.trim() || req.authUser!.nickname || '同学'
    const created = authDb.createShareKey({
      ownerUserId: req.authUser!.id,
      label,
      privacyMode: input.privacyMode,
      ttlMs: input.ttlMinutes * 60 * 1000,
      maxUses: input.maxUses ?? null,
    })
    const payload: ShareKeyCreated = {
      ...created.summary,
      key: created.key,
    }
    res.status(201).json(payload)
  })

  router.delete('/share-keys/:shareKeyId', requireAuth, (req, res) => {
    const shareKeyId = PositiveIdSchema.parse(req.params.shareKeyId)
    const ok = authDb.revokeShareKey(req.authUser!.id, shareKeyId)
    if (!ok) {
      throw new HttpError(404, '该比对密钥不存在')
    }
    res.json({ ok: true })
  })

  // 支持登录用户及未登录离线手机端凭对方限时密钥兑换比对课表
  router.post('/compare/redeem', async (req, res) => {
    const ip = req.ip || 'unknown'
    if (!checkRedeemRateLimit(ip)) {
      throw new HttpError(429, '密钥尝试过于频繁，请 5 分钟后再试')
    }
    const { key } = z.object({ key: z.string().trim().min(8).max(40) }).parse(req.body ?? {})
    // 先只读校验对方状态，再扣减配额：对方暂时没有活动学期时不应消耗用户的使用次数。
    const preview = authDb.peekShareKey(key)
    if (!preview) {
      throw new HttpError(404, '密钥无效、已过期、已达到使用次数上限或已被对方作废')
    }

    const ownerWs = await workspaces.getForUser(preview.owner.id)
    const activeSem = ownerWs.repository.getActiveSemester()
    if (!activeSem || !activeSem.config) {
      throw new HttpError(404, '对方当前暂无可比对的活动学期课表')
    }

    const redeemed = authDb.redeemShareKey(key)
    if (!redeemed) {
      throw new HttpError(404, '密钥无效、已过期、已达到使用次数上限或已被对方作废')
    }
    const rawCourses = ownerWs.repository.listSemesterCourses(activeSem.id)
    const arrangements =
      redeemed.privacyMode === 'BUSY_ONLY'
        ? rawCourses.map((c, idx) => ({
            id: idx + 1,
            semesterId: 0,
            name: '已排课',
            teacher: null,
            location: null,
            dayOfWeek: c.dayOfWeek,
            startSection: c.startSection,
            endSection: c.endSection,
            weeks: c.weeks,
            originType: 'MANUAL' as const,
          }))
        : rawCourses.map((c, idx) => ({
            ...c,
            id: idx + 1,
            semesterId: 0,
          }))

    const payload: RedeemedShareSchedule = {
      ownerLabel: redeemed.label,
      semesterName: activeSem.displayName,
      privacyMode: redeemed.privacyMode,
      totalWeeks: activeSem.config.totalWeeks,
      totalSections: activeSem.config.totalSections,
      arrangements,
      expiresAt: redeemed.expiresAt,
    }
    res.json(payload)
  })

  // ==================== 课表分享码（SC-XXXX-XXXX-XXXX，登录生成 / 未登录可兑换） ====================

  const SharedScheduleCourseSchema = z.object({
    name: z.string().trim().min(1).max(120),
    teacher: z.string().max(80).nullable().optional(),
    location: z.string().max(120).nullable().optional(),
    dayOfWeek: z.number().int().min(1).max(7),
    startSection: z.number().int().min(1).max(20),
    endSection: z.number().int().min(1).max(20),
    weeks: z.array(z.number().int().min(1).max(60)).min(1),
    colorIndex: z.number().int().min(0).max(63).nullable().optional(),
  })

  const SharedScheduleSnapshotSchema = z.object({
    semesterName: z.string().trim().min(1).max(80),
    firstWeekMonday: IsoDateSchema,
    totalWeeks: z.number().int().min(1).max(60),
    totalSections: z.number().int().min(1).max(20),
    sectionTimes: z.array(SectionTimeSchema).min(1).max(20),
    courses: z.array(SharedScheduleCourseSchema).max(500),
  })

  const CreateScheduleShareSchema = z.object({
    semesterId: PositiveIdSchema.optional(),
    snapshot: SharedScheduleSnapshotSchema.optional(),
    label: z.string().trim().max(40).optional(),
    ttlMinutes: z.number().int().min(15).max(10080).default(1440),
    maxUses: z.number().int().min(1).max(200).nullable().optional(),
  })

  /** 从分享方云端工作区导出指定/活跃学期的课表快照（仅保留课表所需字段） */
  const buildSnapshotFromWorkspace = (
    ws: UserWorkspace,
    semesterId: number | null,
  ): { semesterName: string; snapshot: SharedScheduleSnapshot } => {
    let semester: Semester | null
    if (semesterId !== null) {
      semester = ws.repository.getSemester(semesterId)
      if (!semester) {
        throw new HttpError(404, '指定的学期不存在')
      }
    } else {
      semester = ws.repository.getActiveSemester()
      if (!semester) {
        throw new HttpError(400, '当前云端尚无活动学期，请先导入或指定学期后再生成课表分享码')
      }
    }
    if (!semester.config) {
      throw new HttpError(400, '该学期还没有配置周次与节次，无法生成课表分享码')
    }
    const courses = ws.repository.listSemesterCourses(semester.id)
    if (courses.length === 0) {
      throw new HttpError(400, '该学期暂无课程，无法生成课表分享码')
    }
    const snapshot: SharedScheduleSnapshot = {
      semesterName: semester.displayName,
      firstWeekMonday: semester.config.firstWeekMonday,
      totalWeeks: semester.config.totalWeeks,
      totalSections: semester.config.totalSections,
      sectionTimes: semester.config.sectionTimes.map((slot) => ({
        section: slot.section,
        start: slot.start,
        end: slot.end,
      })),
      courses: courses.map<SharedScheduleCourseItem>((course) => ({
        name: course.name,
        teacher: course.teacher ?? null,
        location: course.location ?? null,
        dayOfWeek: course.dayOfWeek,
        startSection: course.startSection,
        endSection: course.endSection,
        weeks: [...course.weeks].sort((a, b) => a - b),
      })),
    }
    return { semesterName: semester.displayName, snapshot }
  }

  router.get('/schedule-shares', requireAuth, (req, res) => {
    res.json(authDb.listScheduleSharesByOwner(req.authUser!.id))
  })

  router.post('/schedule-shares', requireAuth, async (req, res) => {
    const input = CreateScheduleShareSchema.parse(req.body ?? {})
    const owner = req.authUser!

    let snapshot: SharedScheduleSnapshot
    if (input.snapshot) {
      // Android 端可直接上传本地已校验的快照，无需依赖云端工作区
      const raw = input.snapshot
      if (raw.courses.length === 0) {
        throw new HttpError(400, '课表快照中没有课程，无法生成分享码')
      }
      const invalidSection = raw.sectionTimes.find(
        (slot) => slot.section < 1 || slot.section > raw.totalSections,
      )
      if (invalidSection) {
        throw new HttpError(400, '课表快照的节次时间超出总节数范围')
      }
      const invalidCourse = raw.courses.find(
        (course) =>
          course.endSection < course.startSection ||
          course.endSection > raw.totalSections ||
          course.weeks.some((week) => week < 1 || week > raw.totalWeeks),
      )
      if (invalidCourse) {
        throw new HttpError(400, '课表快照中存在节次或周次越界的课程')
      }
      snapshot = {
        semesterName: raw.semesterName,
        firstWeekMonday: raw.firstWeekMonday,
        totalWeeks: raw.totalWeeks,
        totalSections: raw.totalSections,
        sectionTimes: raw.sectionTimes.map((slot) => ({
          section: slot.section,
          start: slot.start,
          end: slot.end,
        })),
        courses: raw.courses.map((course) => ({
          name: course.name,
          teacher: course.teacher ?? null,
          location: course.location ?? null,
          dayOfWeek: course.dayOfWeek,
          startSection: course.startSection,
          endSection: course.endSection,
          weeks: [...course.weeks].sort((a, b) => a - b),
          colorIndex: course.colorIndex ?? null,
        })),
      }
    } else {
      const ws = await getUserWorkspace(req)
      snapshot = buildSnapshotFromWorkspace(ws, input.semesterId ?? null).snapshot
    }

    const label = input.label?.trim() || snapshot.semesterName
    const created = authDb.createScheduleShare({
      ownerUserId: owner.id,
      ownerNickname: owner.nickname,
      label,
      snapshot,
      ttlMs: input.ttlMinutes * 60 * 1000,
      maxUses: input.maxUses ?? null,
    })
    const payload: ScheduleShareCreated = { ...created.summary, code: created.code }
    res.status(201).json(payload)
  })

  router.delete('/schedule-shares/:shareId', requireAuth, (req, res) => {
    const shareId = PositiveIdSchema.parse(req.params.shareId)
    const ok = authDb.revokeScheduleShare(req.authUser!.id, shareId)
    if (!ok) {
      throw new HttpError(404, '该课表分享码不存在或无权作废')
    }
    res.json({ ok: true })
  })

  // 无需登录即可兑换课表分享码（沿用按 IP 防爆破限流）
  router.post('/schedule-shares/redeem', async (req, res) => {
    const ip = req.ip || 'unknown'
    if (!checkRedeemRateLimit(ip)) {
      throw new HttpError(429, '分享码尝试过于频繁，请 5 分钟后再试')
    }
    const { code } = z.object({ code: z.string().trim().min(6).max(40) }).parse(req.body ?? {})
    const redeemed: RedeemedScheduleShare | null = authDb.redeemScheduleShare(code)
    if (!redeemed) {
      throw new HttpError(404, '分享码无效、已过期、已达到使用次数上限或已被分享人作废')
    }
    res.json(redeemed)
  })

  // ==================== 动态个人日历订阅（Webcal ICS） ====================

  const buildCalendarStatus = (req: Request, userId: number): CalendarSubscriptionStatus => {
    const sub = authDb.getCalendarSubscription(userId, calendarSecretSeed)
    const origin = resolveRequestOrigin(req, config).origin
    return {
      enabled: sub.enabled,
      subscriptionUrl: sub.enabled && sub.token ? `${origin}/api/v1/calendar/sub/${sub.token}.ics` : null,
      updatedAt: sub.updatedAt,
    }
  }

  router.get('/account/calendar-subscription', requireAuth, (req, res) => {
    res.json(buildCalendarStatus(req, req.authUser!.id))
  })

  router.post('/account/calendar-subscription/enable', requireAuth, (req, res) => {
    authDb.enableOrRotateCalendarSubscription(req.authUser!.id, calendarSecretSeed, false)
    res.json(buildCalendarStatus(req, req.authUser!.id))
  })

  router.post('/account/calendar-subscription/rotate', requireAuth, (req, res) => {
    authDb.enableOrRotateCalendarSubscription(req.authUser!.id, calendarSecretSeed, true)
    res.json(buildCalendarStatus(req, req.authUser!.id))
  })

  router.delete('/account/calendar-subscription', requireAuth, (req, res) => {
    authDb.disableCalendarSubscription(req.authUser!.id)
    res.json({ enabled: false, subscriptionUrl: null, updatedAt: null })
  })

  router.get('/calendar/sub/:tokenFile', async (req, res) => {
    const rawParam = String(req.params.tokenFile || '')
    const token = rawParam.endsWith('.ics') ? rawParam.slice(0, -4) : rawParam
    const userId = authDb.findUserIdByCalendarToken(token)
    if (!userId) {
      res.status(404).type('text/plain').send('Calendar subscription not found or revoked')
      return
    }
    const ws = await workspaces.getForUser(userId)
    const activeSem = ws.repository.getActiveSemester()
    if (!activeSem || !activeSem.config) {
      res
        .status(200)
        .set({
          'Content-Type': 'text/calendar; charset=utf-8',
          'Cache-Control': 'no-cache, max-age=300',
        })
        .send('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//FJNU MobileSchedule Web//CN\r\nEND:VCALENDAR\r\n')
      return
    }
    const courses = ws.repository.listSemesterCourses(activeSem.id)
    const overrides = ws.repository.listOverrides(activeSem.id)
    let ics: string
    try {
      ics = generateSemesterIcs(activeSem, courses, overrides, 15)
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : '日历导出失败')
    }
    res
      .status(200)
      .set({
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="fjnu-schedule.ics"',
        'Cache-Control': 'no-cache, max-age=300',
      })
      .send(ics)
  })

  // ==================== 云端课表时光机（历史版本快照与回滚） ====================

  router.get('/account/snapshots', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(cloudSync.listHistorySnapshots(ws))
  })

  router.post('/account/snapshots', requireAuth, async (req, res) => {
    const { label } = z.object({ label: z.string().trim().max(60).optional() }).parse(req.body ?? {})
    const ws = await getUserWorkspace(req)
    res.status(201).json(cloudSync.createManualSnapshot(ws, label))
  })

  router.post('/account/snapshots/:snapshotId/restore', requireAuth, async (req, res) => {
    const snapshotId = PositiveIdSchema.parse(req.params.snapshotId)
    const ws = await getUserWorkspace(req)
    res.json(cloudSync.restoreHistorySnapshot(ws, snapshotId))
  })

  // ==================== 多端活跃会话管理 ====================

  router.get('/account/sessions', requireAuth, (req, res) => {
    const currentToken = extractRequestToken(req, cookieNames.sessionCookie)
    res.json(authDb.listUserSessions(req.authUser!.id, currentToken))
  })

  router.delete('/account/sessions/:sessionId', requireAuth, (req, res) => {
    const sessionId = z.string().trim().min(16).max(16).parse(req.params.sessionId)
    const ok = authDb.revokeUserSessionById(req.authUser!.id, sessionId)
    if (!ok) {
      throw new HttpError(404, '目标会话不存在或已失效')
    }
    res.json({ ok: true })
  })

  router.post('/account/sessions/revoke-others', requireAuth, (req, res) => {
    const currentToken = extractRequestToken(req, cookieNames.sessionCookie)
    const revoked = authDb.revokeOtherSessions(req.authUser!.id, currentToken)
    res.json({ ok: true, revoked })
  })

  // ---- 学期 CRUD ----
  router.get('/semesters', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(ws.repository.listSemesters())
  })

  router.get('/semesters/active', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(ws.repository.getActiveSemester())
  })

  router.post('/semesters', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const input = z
      .object({
        draft: SemesterConfigDraftSchema,
        activate: z.boolean().optional(),
      })
      .parse(req.body)
    res.status(201).json(ws.repository.createSemester(input.draft, input.activate ?? true))
  })

  router.put('/semesters/:semesterId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const input = z
      .object({
        expectedRevision: z.number().int().nonnegative(),
        draft: SemesterConfigDraftSchema,
      })
      .parse(req.body)
    res.json(ws.repository.saveSemesterConfig(semesterId, input.expectedRevision, input.draft))
  })

  router.post('/semesters/:semesterId/activate', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    ws.repository.setActiveSemester(semesterId)
    res.json({ ok: true })
  })

  router.delete('/semesters/:semesterId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    ws.repository.deleteSemester(semesterId)
    res.json({ ok: true })
  })

  router.post('/semesters/:semesterId/clear-courses', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const removed = ws.repository.clearSemesterCourses(semesterId)
    res.json({ removed })
  })

  /**
   * 覆盖导入：用一个请求把整学期的课程表整体替换掉。
   *
   * Web 端原先「先 clear-courses、再逐条 createCourse」，中途任何一次失败都会留下
   * 学期被清空或只导入一半的状态。这里在服务端单事务内完成校验、清空与写入，
   * 失败时既有课程不受影响。
   */
  router.post('/semesters/:semesterId/courses/batch-replace', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const { drafts } = z
      .object({ drafts: z.array(ArrangementDraftSchema).min(1).max(500) })
      .parse(req.body)
    try {
      const courses = ws.repository.replaceSemesterCourses(semesterId, drafts)
      res.json({ courses, replaced: courses.length })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/校验未通过|学期不存在|尚未完成基础配置/.test(message)) {
        res.status(400).json({ error: message })
        return
      }
      throw error
    }
  })

  // ---- 有效周课表 / 今日课程 ----
  router.get('/schedule/active-week', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const query = z
      .object({
        week: z.coerce.number().int().min(1).max(60).optional(),
        todayIso: IsoDateSchema.optional(),
      })
      .parse(req.query)
    res.json(ws.effectiveSchedule.getActiveWeek(query.week ?? null, query.todayIso))
  })

  router.get('/schedule/today', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const query = z
      .object({
        todayIso: IsoDateSchema.optional(),
        nowHm: TimeHmSchema.optional(),
      })
      .parse(req.query)
    res.json(ws.effectiveSchedule.getTodaySchedule(query.todayIso, query.nowHm))
  })

  // ---- 课程 CRUD 与冲突检测 ----
  router.get('/semesters/:semesterId/courses', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    res.json(ws.repository.listSemesterCourses(semesterId))
  })

  router.post('/semesters/:semesterId/courses', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const { draft } = z.object({ draft: ArrangementDraftSchema }).parse(req.body)
    res.status(201).json(ws.repository.createCourse(semesterId, draft))
  })

  router.put('/courses/:arrangementId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const arrangementId = PositiveIdSchema.parse(req.params.arrangementId)
    const { draft } = z.object({ draft: ArrangementDraftSchema }).parse(req.body)
    res.json(ws.repository.updateCourse(arrangementId, draft))
  })

  router.delete('/courses/:arrangementId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const arrangementId = PositiveIdSchema.parse(req.params.arrangementId)
    ws.repository.deleteCourse(arrangementId)
    res.json({ ok: true })
  })

  router.post('/semesters/:semesterId/courses/check-conflicts', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const input = z
      .object({
        draft: ArrangementDraftSchema,
        excludingArrangementId: PositiveIdSchema.nullable().optional(),
      })
      .parse(req.body)
    res.json(ws.repository.checkConflicts(semesterId, input.draft, input.excludingArrangementId))
  })

  // ---- 调休覆盖 ----
  router.get('/semesters/:semesterId/overrides', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    res.json(ws.repository.listOverrides(semesterId))
  })

  router.post('/overrides', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const draft = OverrideDraftSchema.parse(req.body)
    res.status(201).json(ws.repository.createOverride(draft))
  })

  router.delete('/overrides/:overrideId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const overrideId = PositiveIdSchema.parse(req.params.overrideId)
    ws.repository.deleteOverride(overrideId)
    res.json({ ok: true })
  })

  // ---- 课程备注与自定义配色 ----
  router.get('/semesters/:semesterId/notes', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    res.json(ws.repository.listCourseNotes(semesterId))
  })

  router.put('/semesters/:semesterId/notes', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const input = z
      .object({
        courseName: z.string().trim().min(1),
        noteText: z.string(),
        customColorIndex: z.number().int().min(0).max(7).nullable().optional(),
      })
      .parse(req.body)
    res.json(
      ws.repository.saveCourseNote(
        semesterId,
        input.courseName,
        input.noteText,
        input.customColorIndex,
      ),
    )
  })

  // ---- 待办任务 ----
  router.get('/semesters/:semesterId/course-tasks', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const unfinishedOnly = req.query.unfinishedOnly === 'true' || req.query.unfinishedOnly === '1'
    res.json(ws.repository.listCourseTasksForSemester(semesterId, unfinishedOnly))
  })

  router.post('/course-tasks', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const draft = CourseTaskDraftSchema.parse(req.body)
    res.status(201).json(ws.repository.createCourseTask(draft))
  })

  router.patch('/course-tasks/:taskId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const taskId = PositiveIdSchema.parse(req.params.taskId)
    const { isCompleted } = z.object({ isCompleted: z.boolean() }).parse(req.body)
    ws.repository.toggleCourseTask(taskId, isCompleted)
    res.json({ ok: true })
  })

  router.delete('/course-tasks/:taskId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const taskId = PositiveIdSchema.parse(req.params.taskId)
    ws.repository.deleteCourseTask(taskId)
    res.json({ ok: true })
  })

  router.get('/semesters/:semesterId/campus-tasks', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    res.json(ws.repository.listCampusTasks(semesterId))
  })

  router.post('/campus-tasks', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const draft = CampusTaskDraftSchema.parse(req.body)
    res.status(201).json(ws.repository.createCampusTask(draft))
  })

  router.patch('/campus-tasks/:taskId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const taskId = PositiveIdSchema.parse(req.params.taskId)
    const { isCompleted } = z.object({ isCompleted: z.boolean() }).parse(req.body)
    ws.repository.toggleCampusTask(taskId, isCompleted)
    res.json({ ok: true })
  })

  router.delete('/campus-tasks/:taskId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const taskId = PositiveIdSchema.parse(req.params.taskId)
    ws.repository.deleteCampusTask(taskId)
    res.json({ ok: true })
  })

  // ---- JSON 备份 & ICS 导出 ----
  router.get('/semesters/:semesterId/backup', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const json = ws.repository.exportSemesterBackupJson(semesterId)
    res.json({ json })
  })

  router.post('/backup/import', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const input = z
      .object({
        rawJson: RawUploadJsonSchema,
        activate: z.boolean().optional(),
      })
      .parse(req.body)
    res.json(ws.repository.importSemesterBackupJson(input.rawJson, input.activate ?? true))
  })

  router.get('/semesters/:semesterId/ics', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const semesterId = PositiveIdSchema.parse(req.params.semesterId)
    const reminderMinutes = z.coerce.number().int().min(0).max(120).optional().parse(req.query.reminderMinutes)
    const semester = ws.repository.getSemester(semesterId)
    if (!semester) {
      throw new HttpError(404, '目标学期不存在')
    }
    const courses = ws.repository.listSemesterCourses(semesterId)
    const overrides = ws.repository.listOverrides(semesterId)
    let ics: string
    try {
      ics = generateSemesterIcs(semester, courses, overrides, reminderMinutes ?? 15)
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : '日历导出失败')
    }
    res.json({ ics })
  })

  // ---- 两阶段导入（正方离线 JSON & 全校班级 JSONL） ----
  router.post('/import/zhengfang-json', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        rawJson: RawUploadJsonSchema,
        term: ZhengfangTermSchema.optional(),
      })
      .parse(req.body)
    const parsed = parseZhengfangKbListResponse(input.rawJson, input.term)
    res.json(ws.importCoordinator.preparePreview(input.semesterId, parsed))
  })

  router.post('/import/class-jsonl', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const input = z
      .object({
        semesterId: PositiveIdSchema,
        classKey: z.string().min(1),
      })
      .parse(req.body)
    const entry = classArchiveService.getEntry(input.classKey)
    if (!entry) {
      throw new HttpError(404, '未找到对应班级，请确认全校课表档案已加载')
    }
    const parsed = convertClassEntryToParsedSchedule(entry)
    res.json(ws.importCoordinator.preparePreview(input.semesterId, parsed))
  })

  router.post('/import/previews/:previewId/commit', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const previewId = z.string().min(1).parse(req.params.previewId)
    res.json(ws.importCoordinator.commitPreview(previewId))
  })

  router.delete('/import/previews/:previewId', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const previewId = z.string().min(1).parse(req.params.previewId)
    ws.importCoordinator.discardPreview(previewId)
    res.json({ ok: true })
  })

  // ---- 偏好设置 ----
  router.get('/preferences', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(ws.settingsStore.getPreferences())
  })

  router.patch('/preferences', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const patch = DesktopPreferencesSchema.partial().parse(req.body ?? {})
    res.json(ws.settingsStore.updatePreferences(patch))
  })

  // ---- WebDAV 云备份中转（免浏览器 CORS，服务端加密存储凭据） ----
  router.get('/webdav/config', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(ws.webDavService.getConfig())
  })

  router.put('/webdav/config', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const cfg = WebDavConfigSchema.parse(req.body)
    res.json(ws.webDavService.saveConfig(cfg))
  })

  router.post('/webdav/test', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const cfg = WebDavConfigSchema.partial().optional().parse(req.body)
    res.json(await ws.webDavService.testConnection(cfg))
  })

  router.get('/webdav/backups', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    res.json(await ws.webDavService.listBackups())
  })

  router.post('/webdav/backups', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const { semesterId } = z.object({ semesterId: PositiveIdSchema }).parse(req.body)
    const semester = ws.repository.getSemester(semesterId)
    if (!semester) {
      throw new HttpError(404, '目标学期不存在')
    }
    const backupJson = ws.repository.exportSemesterBackupJson(semesterId)
    res.json(await ws.webDavService.uploadBackup(semester.displayName, backupJson))
  })

  router.post('/webdav/restore', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const { fileName } = z.object({ fileName: z.string().min(1) }).parse(req.body)
    const rawJson = await ws.webDavService.downloadBackup(fileName)
    res.json(ws.repository.importSemesterBackupJson(rawJson, true))
  })

  router.delete('/webdav/backups/:fileName', requireAuth, async (req, res) => {
    const ws = await getUserWorkspace(req)
    const fileName = z.string().min(1).parse(req.params.fileName)
    await ws.webDavService.deleteBackup(fileName)
    res.json({ ok: true })
  })

  // 统一 JSON 错误处理：与 app 全局错误出口共用同一套分类映射，
  // 保证 /api/v1 与 /api/auth、静态资源等路径的错误语义完全一致。
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const mapped = mapErrorToHttpResponse(err, {
      nodeEnv: config.nodeEnv,
      maxUploadMb: config.maxUploadMb,
    })
    if (mapped.status >= 500) {
      console.error('[api] 未处理的请求异常', err)
    }
    res.status(mapped.status).json({ error: mapped.error, code: mapped.code })
  })

  return router
}
