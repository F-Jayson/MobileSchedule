import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import {
  normalizeCloudOrigin,
  type AdminCampusStatus,
  type AuthSessionStatus,
  type AuthUser,
  type CalendarSubscriptionStatus,
  type CampusAuditLogEntry,
  type CloudHistorySnapshotItem,
  type CloudSyncMeta,
  type CloudSyncMode,
  type CloudSyncSnapshotPayload,
  type DesktopCloudConfig,
  type DesktopCloudStatus,
  type DesktopCloudSyncResult,
  type RedeemedScheduleShare,
  type RedeemedShareSchedule,
  type ScheduleShareCreated,
  type ScheduleShareSummary,
  type Semester,
  type ShareKeyCreated,
  type ShareKeyPrivacyMode,
  type ShareKeySummary,
  type UserSessionSummary,
} from '@fjnu-schedule/core'
import {
  exportLocalCloudSnapshot,
  replaceLocalWithCloudSnapshot,
  type LocalCloudSnapshot,
} from '@fjnu-schedule/storage'
import type { DesktopDatabase } from '../db/database.js'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'
import type { ScheduleRepository } from '../repo/scheduleRepository.js'
import type { CampusSnapshotStore } from '../repo/campusSnapshotStore.js'
import { isExternalLinkAllowed } from '../utils/externalLink.js'

/** 默认主源：不带 cdn- 前缀的主域名。 */
export const DEFAULT_CLOUD_PRIMARY_ORIGIN = 'https://kb.fjayson.com'
/** 默认备用源：CDN 加速域名。 */
export const DEFAULT_CLOUD_FALLBACK_ORIGIN = 'https://cdn-kb.fjayson.com'

/** 普通请求超时（毫秒）。 */
const DEFAULT_TIMEOUT_MS = 15_000
/** 上传类请求超时（毫秒）。 */
const UPLOAD_TIMEOUT_MS = 30_000

/** 故障转移后的粘滞窗口：窗口内继续优先走已恢复可用的节点，避免每次都重新等超时。 */
const STICKY_FAILOVER_TTL_MS = 15 * 60 * 1000

/**
 * 仅这些状态码会触发主备故障转移。
 * 401/403/404/409/422 等 4xx 属于「请求本身有问题」，换节点也不会变，绝不能转移。
 */
const FAILOVER_STATUS_CODES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526])

/** 登录会话失效的统一中文提示。 */
export const CLOUD_SESSION_EXPIRED_MESSAGE = '登录会话已失效，请重新登录'

/** 双向同步下本地与云端均有改动时的冲突提示。 */
export const CLOUD_SYNC_CONFLICT_MESSAGE =
  '本地与云端课表均有改动，请选择“拉取云端覆盖本地”或“上传本地覆盖云端”'

/** 公开的云账号服务错误（消息可直接展示给用户）。 */
export class CloudAccountError extends Error {
  constructor(
    message: string,
    readonly code: string = 'CLOUD_ERROR',
    readonly status?: number,
  ) {
    super(message)
    this.name = 'CloudAccountError'
  }
}

/** 云端课表版本冲突（HTTP 409 / `SYNC_REVISION_CONFLICT`）。 */
export class CloudSyncConflictError extends CloudAccountError {
  constructor(
    message: string,
    readonly remoteRevision: number,
    readonly remoteMeta: CloudSyncMeta | null,
  ) {
    super(message, 'SYNC_REVISION_CONFLICT', 409)
    this.name = 'CloudSyncConflictError'
  }
}

// ==================== 持久化模型 ====================

const PersistedCloudConfigSchema = z.object({
  serverOrigin: z.string(),
  fallbackOrigin: z.string(),
  autoSyncCampus: z.boolean().default(true),
  sessionTokenEncryptedBase64: z.string().nullable().default(null),
  user: z
    .object({
      id: z.number().int().nonnegative(),
      issuer: z.string(),
      subject: z.string(),
      nickname: z.string(),
      email: z.string().nullable(),
      role: z.enum(['user', 'admin']),
      createdAt: z.number().int(),
      lastLoginAt: z.number().int(),
    })
    .nullable()
    .default(null),
  lastSyncedRevision: z.number().int().nonnegative().nullable().default(null),
  lastSyncedHash: z.string().nullable().default(null),
  lastSyncedAt: z.number().int().nonnegative().nullable().default(null),
})

type PersistedCloudConfig = z.infer<typeof PersistedCloudConfigSchema>

// ==================== 可注入依赖（便于单测） ====================

/** 仅取用到的 safeStorage 能力，方便测试注入假实现。 */
export interface CloudSafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

/** 登录窗口返回值。 */
export interface CloudLoginWindowResult {
  ticket: string
  callbackUrl: string
}

/** 打开登录窗口的可注入实现。 */
export type OpenCloudLoginWindow = (options: {
  startUrl: string
  parent?: unknown
  timeoutMs?: number
}) => Promise<CloudLoginWindowResult>

export interface CloudAccountServiceOptions {
  db: DesktopDatabase
  repository: ScheduleRepository
  changeBus: ScheduleChangeBus
  campusSnapshotStore: CampusSnapshotStore
  /** 配置文件路径：`join(userDataDir, 'cloud-account-config.json')`。 */
  configFilePath: string
  /** 可选注入：Electron safeStorage（DPAPI / Keychain）。 */
  safeStorage?: CloudSafeStorageLike | null
  /** 可选注入：fetch 实现（默认使用全局 fetch）。 */
  fetch?: typeof fetch
  /** 可选注入：OIDC 登录窗口打开器。 */
  openLoginWindow?: OpenCloudLoginWindow
  /** 可选注入：打开系统浏览器（全局登出跳转 IdP 登出页）。 */
  openExternal?: (url: string) => Promise<void>
  /** 可选注入：当前时间（毫秒），便于测试时间相关逻辑。 */
  now?: () => number
}

interface RequestOptions {
  method?: string
  body?: unknown
  /** 需要登录鉴权（附带 Authorization: Bearer）。 */
  auth?: boolean
  /** 公开接口：未登录也可用，且未登录时不附带 Authorization。 */
  public?: boolean
  timeoutMs?: number
}

type RequestOutcome =
  | { kind: 'ok'; text: string; status: number; origin: string }
  | { kind: 'retryable'; error: Error }
  | { kind: 'terminal'; error: Error }

/** 生成 PKCE codeVerifier（64 字节随机，base64url 编码）。 */
export function generatePkceVerifier(): string {
  return randomBytes(64).toString('base64url')
}

/** 由 codeVerifier 计算 S256 codeChallenge（SHA-256 base64url）。 */
export function computePkceChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'ascii').digest('base64url')
}

/** 从响应文本里尽量解析出可读错误消息。 */
function parseErrorMessage(text: string, fallback: string): string {
  if (!text) return fallback
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      const message = record['error'] ?? record['message']
      if (typeof message === 'string' && message.trim()) return message.trim()
    }
  } catch {
    // 非 JSON 响应（如网关 HTML 错误页）直接用兜底文案
  }
  return fallback
}

/** 从响应体 / Set-Cookie 中提取会话令牌。 */
function extractSessionToken(
  bodyText: string,
  setCookieHeaders: string[],
): string | null {
  try {
    const parsed: unknown = JSON.parse(bodyText || '{}')
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      const token = record['token']
      if (typeof token === 'string' && token.trim().length >= 16) {
        return token.trim()
      }
    }
  } catch {
    // 响应体不是 JSON：继续尝试从 Set-Cookie 提取
  }
  for (const raw of setCookieHeaders) {
    // 只需值部分：`__Host-schedule-session=<token>; Path=/; HttpOnly`
    const firstPair = raw.split(';')[0] ?? ''
    const eqIndex = firstPair.indexOf('=')
    if (eqIndex <= 0) continue
    const name = firstPair.slice(0, eqIndex).trim()
    const value = firstPair.slice(eqIndex + 1).trim()
    if (!/(session|token)/i.test(name)) continue
    if (value.length >= 16) return value
  }
  return null
}

/**
 * 云账号与课表云同步服务（主进程直连，无浏览器 CORS 限制）。
 *
 * 关键约定：
 * - 会话令牌只经 Electron safeStorage 加密落盘；系统加密不可用时不写明文，仅保留在内存中（本次会话可用）；
 * - 所有请求附带 Bearer 令牌与超时，遇到网络异常或 502/503/504 自动切换备用源并粘滞，
 *   但 401/403/404/409/422 绝不故障转移（避免把有效性错误误当成节点故障反复重试）；
 * - 401 时清空本地无效令牌并给出「登录会话已失效，请重新登录」；
 * - 同步动作严格区分 pull / push / noop / conflict，绝不静默覆盖或丢弃数据。
 */
export class CloudAccountService {
  private config: DesktopCloudConfig = {
    serverOrigin: DEFAULT_CLOUD_PRIMARY_ORIGIN,
    fallbackOrigin: DEFAULT_CLOUD_FALLBACK_ORIGIN,
    autoSyncCampus: true,
  }
  private user: AuthUser | null = null
  private sessionToken: string | null = null
  private persistedTokenSecurely = false
  private tokenError: string | null = null
  private lastSyncedRevision: number | null = null
  private lastSyncedHash: string | null = null
  private lastSyncedAt: number | null = null
  private remoteAuthStatus: AuthSessionStatus | null = null
  private stickyOrigin: string | null = null
  private stickyExpiresAt = 0
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: CloudAccountServiceOptions) {
    this.fetchImpl =
      options.fetch ??
      ((input, init) => {
        return globalThis.fetch(input, init)
      })
    this.loadConfigFile()
  }

  // ==================== 配置读写 ====================

  private safeStorage(): CloudSafeStorageLike | null {
    const injected = this.options.safeStorage
    if (injected === undefined) {
      // 未显式注入时返回 null：调用方（main/index.ts）应注入 Electron safeStorage。
      return null
    }
    return injected
  }

  private canUseSafeStorage(): boolean {
    const storage = this.safeStorage()
    if (!storage) return false
    try {
      return Boolean(storage.isEncryptionAvailable())
    } catch {
      return false
    }
  }

  private loadConfigFile(): void {
    if (!existsSync(this.options.configFilePath)) return
    try {
      const parsed = PersistedCloudConfigSchema.safeParse(
        JSON.parse(readFileSync(this.options.configFilePath, 'utf8')),
      )
      if (!parsed.success) {
        this.tokenError = '云账号配置文件格式不正确，已按默认配置启动'
        return
      }
      const raw = parsed.data
      this.config = {
        serverOrigin: this.safeNormalizeOrigin(raw.serverOrigin, DEFAULT_CLOUD_PRIMARY_ORIGIN),
        fallbackOrigin: this.safeNormalizeOrigin(raw.fallbackOrigin, DEFAULT_CLOUD_FALLBACK_ORIGIN),
        autoSyncCampus: raw.autoSyncCampus,
      }
      this.user = raw.user
      this.lastSyncedRevision = raw.lastSyncedRevision
      this.lastSyncedHash = raw.lastSyncedHash
      this.lastSyncedAt = raw.lastSyncedAt

      if (raw.sessionTokenEncryptedBase64) {
        if (!this.canUseSafeStorage()) {
          this.tokenError = '系统安全存储不可用，已保存的登录令牌无法解密，请重新登录'
          return
        }
        try {
          const storage = this.safeStorage()
          if (!storage) return
          this.sessionToken = storage.decryptString(
            Buffer.from(raw.sessionTokenEncryptedBase64, 'base64'),
          )
          this.persistedTokenSecurely = true
        } catch {
          this.tokenError = '登录令牌无法用系统密钥解密，请重新登录'
        }
      }
    } catch {
      this.tokenError = '云账号配置文件已损坏，已按默认配置启动'
    }
  }

  private safeNormalizeOrigin(raw: string, fallback: string): string {
    try {
      return normalizeCloudOrigin(raw)
    } catch {
      return fallback
    }
  }

  private persistConfig(): void {
    const storage = this.safeStorage()
    let encrypted: string | null = null
    if (this.sessionToken && this.canUseSafeStorage() && storage) {
      encrypted = storage.encryptString(this.sessionToken).toString('base64')
    }
    const payload: PersistedCloudConfig = {
      serverOrigin: this.config.serverOrigin,
      fallbackOrigin: this.config.fallbackOrigin,
      autoSyncCampus: this.config.autoSyncCampus,
      // 明文令牌绝不落盘：加密不可用时只能处于内存态（本次会话可用，重启即失效）。
      sessionTokenEncryptedBase64: encrypted,
      user: this.user,
      lastSyncedRevision: this.lastSyncedRevision,
      lastSyncedHash: this.lastSyncedHash,
      lastSyncedAt: this.lastSyncedAt,
    }
    mkdirSync(dirname(this.options.configFilePath), { recursive: true })
    const tempPath = `${this.options.configFilePath}.tmp`
    try {
      writeFileSync(tempPath, JSON.stringify(payload, null, 2), 'utf8')
      renameSync(tempPath, this.options.configFilePath)
    } catch (error) {
      rmSync(tempPath, { force: true })
      throw new Error(
        `云账号配置保存失败：${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  getConfig(): DesktopCloudConfig {
    return { ...this.config }
  }

  /** 保存云账号基础配置（服务地址与校园数据自动同步开关）。 */
  saveConfig(patch: Partial<DesktopCloudConfig>): DesktopCloudConfig {
    const nextServerOrigin =
      patch.serverOrigin !== undefined
        ? normalizeCloudOrigin(patch.serverOrigin)
        : this.config.serverOrigin
    const nextFallbackOrigin =
      patch.fallbackOrigin !== undefined
        ? normalizeCloudOrigin(patch.fallbackOrigin)
        : this.config.fallbackOrigin
    this.config = {
      serverOrigin: nextServerOrigin,
      fallbackOrigin: nextFallbackOrigin,
      autoSyncCampus: patch.autoSyncCampus ?? this.config.autoSyncCampus,
    }
    // 服务地址变化后粘滞路由失效，重新从主源开始。
    this.clearStickyOrigin()
    this.persistConfig()
    this.options.changeBus.emitChange('settings')
    return this.getConfig()
  }

  // ==================== 会话与状态 ====================

  private getToken(): string | null {
    return this.sessionToken
  }

  private applySession(token: string, user: AuthUser | null): void {
    this.sessionToken = token
    this.user = user
    this.tokenError = null
    this.persistedTokenSecurely = false
    if (this.canUseSafeStorage()) {
      try {
        const storage = this.safeStorage()
        if (storage) {
          storage.encryptString(token)
          this.persistedTokenSecurely = true
        }
      } catch (error) {
        this.tokenError = `登录令牌无法写入系统安全存储：${
          error instanceof Error ? error.message : String(error)
        }，本次会话仍可正常使用，重启后需重新登录`
      }
    } else {
      this.tokenError =
        '系统安全存储不可用，登录令牌未落盘，本次会话可正常使用，重启后需重新登录'
    }
    try {
      this.persistConfig()
    } catch (error) {
      this.tokenError = error instanceof Error ? error.message : String(error)
    }
  }

  private clearSession(): void {
    this.sessionToken = null
    this.user = null
    this.persistedTokenSecurely = false
    if (this.remoteAuthStatus) {
      this.remoteAuthStatus = { ...this.remoteAuthStatus, authenticated: false, user: null }
    }
    try {
      this.persistConfig()
    } catch {
      // 清空令牌阶段写盘失败不应阻断流程
    }
  }

  getStatus(): DesktopCloudStatus {
    const authenticated = Boolean(this.sessionToken)
    const authStatus: AuthSessionStatus | null = this.remoteAuthStatus
      ? {
          ...this.remoteAuthStatus,
          authenticated,
          user: authenticated ? (this.user ?? this.remoteAuthStatus.user) : null,
        }
      : authenticated
        ? {
            authenticated: true,
            user: this.user,
            oidcConfigured: true,
            oidcIssuer: null,
            accountCenterUrl: null,
            devLoginEnabled: false,
          }
        : null
    return {
      serverOrigin: this.config.serverOrigin,
      fallbackOrigin: this.config.fallbackOrigin,
      authenticated,
      persistedTokenSecurely: this.persistedTokenSecurely,
      tokenError: this.tokenError,
      authStatus,
      lastSyncedRevision: this.lastSyncedRevision,
      lastSyncedHash: this.lastSyncedHash,
      lastSyncedAt: this.lastSyncedAt,
    }
  }

  /** 读取当前云账号状态；`refreshRemote` 为真时向服务端 `/api/auth/me` 同步服务端能力与会话有效性。 */
  async fetchStatus(refreshRemote = false): Promise<DesktopCloudStatus> {
    if (!refreshRemote) {
      return this.getStatus()
    }
    try {
      const remote = await this.request<AuthSessionStatus>('/api/auth/me', {
        auth: false,
        timeoutMs: 8_000,
        parse: (text) => this.parseJson<AuthSessionStatus>(text),
      })
      this.remoteAuthStatus = remote
      if (this.sessionToken && !remote.authenticated) {
        this.clearSession()
        this.tokenError = '登录会话已失效，请重新登录'
        this.options.changeBus.emitChange('settings')
      } else if (remote.authenticated && remote.user) {
        this.user = remote.user
        try {
          this.persistConfig()
        } catch {
          // 忽略非关键资料缓存写盘失败
        }
      }
    } catch {
      // 网络离线时静默保留本地离线状态
    }
    return this.getStatus()
  }

  // ==================== 主备故障转移 ====================

  private candidateOrigins(): string[] {
    const primaries = [this.config.serverOrigin, this.config.fallbackOrigin].filter(Boolean)
    const unique = Array.from(new Set(primaries))
    const now = this.now()
    if (this.stickyOrigin && now < this.stickyExpiresAt && unique.includes(this.stickyOrigin)) {
      return [this.stickyOrigin, ...unique.filter((origin) => origin !== this.stickyOrigin)]
    }
    return unique
  }

  private rememberStickyOrigin(origin: string): void {
    this.stickyOrigin = origin
    this.stickyExpiresAt = this.now() + STICKY_FAILOVER_TTL_MS
  }

  private clearStickyOrigin(): void {
    this.stickyOrigin = null
    this.stickyExpiresAt = 0
  }

  /** 当前实际优先使用的来源（供 UI 展示与测试断言）。 */
  getActiveOrigin(): string {
    return this.candidateOrigins()[0] ?? this.config.serverOrigin
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now()
  }

  private async requestOnce(
    origin: string,
    path: string,
    options: RequestOptions,
  ): Promise<{ status: number; text: string; setCookie: string[] }> {
    const method = options.method ?? 'GET'
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Cache-Control': 'no-store',
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
    }
    const token = this.getToken()
    if (options.auth && token) {
      headers['Authorization'] = `Bearer ${token}`
    } else if (!options.public && token && options.auth !== false) {
      headers['Authorization'] = `Bearer ${token}`
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await this.fetchImpl(`${origin}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      })
      const text = await res.text()
      const setCookie =
        typeof res.headers?.getSetCookie === 'function'
          ? res.headers.getSetCookie()
          : res.headers?.get?.('set-cookie')
            ? [res.headers.get('set-cookie') as string]
            : []
      return { status: res.status, text, setCookie }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 统一请求器：自动附带 Bearer 令牌、超时与主备故障转移。
   * 网络异常与 502/503/504 才切换节点；其余 4xx 一律直接失败。
   */
  private async request<T>(
    path: string,
    options: RequestOptions & { parse: (text: string, status: number) => T },
  ): Promise<T> {
    const candidates = this.candidateOrigins()
    let lastError: Error | null = null
    for (let index = 0; index < candidates.length; index += 1) {
      const origin = candidates[index]
      let response: { status: number; text: string; setCookie: string[] }
      try {
        response = await this.requestOnce(origin, path, options)
      } catch (error) {
        lastError = new Error(
          `云服务网络异常（${origin}）：${error instanceof Error ? error.message : String(error)}`,
        )
        // 网络层失败：清掉陈旧粘滞记录后尝试下一个节点
        if (this.stickyOrigin === origin) this.clearStickyOrigin()
        continue
      }

      const outcome = this.classifyResponse(origin, response)
      if (outcome.kind === 'ok') {
        if (index > 0) {
          this.rememberStickyOrigin(origin)
        } else if (this.stickyOrigin && this.stickyOrigin !== origin) {
          this.clearStickyOrigin()
        }
        return options.parse(outcome.text, outcome.status)
      }
      if (outcome.kind === 'retryable') {
        lastError = outcome.error
        if (this.stickyOrigin === origin) this.clearStickyOrigin()
        continue
      }
      // terminal：4xx（除 401 已单独清令牌）不转移
      throw outcome.error
    }
    throw lastError ?? new CloudAccountError('云端服务暂不可达，请检查网络后重试')
  }

  private classifyResponse(
    origin: string,
    response: { status: number; text: string; setCookie: string[] },
  ): RequestOutcome {
    const { status, text } = response
    if (status >= 200 && status < 300) {
      return { kind: 'ok', text, status, origin }
    }
    if (status === 401) {
      // 401 说明令牌无效：清空本地令牌并报明确中文提示，绝不故障转移。
      this.clearSession()
      const message = parseErrorMessage(text, CLOUD_SESSION_EXPIRED_MESSAGE)
      return { kind: 'terminal', error: new CloudAccountError(message, 'CLOUD_UNAUTHORIZED', 401) }
    }
    if (status === 409) {
      let meta: CloudSyncMeta | null = null
      let remoteRevision = 0
      let code = ''
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>
        const rawMeta = parsed['meta']
        if (rawMeta && typeof rawMeta === 'object') {
          const record = rawMeta as Record<string, unknown>
          remoteRevision = Number(record['revision'] ?? 0)
          meta = {
            revision: remoteRevision,
            updatedAt: Number(record['updatedAt'] ?? 0),
            updatedBy: String(record['updatedBy'] ?? ''),
            contentHash: String(record['contentHash'] ?? ''),
            semesterCount: Number(record['semesterCount'] ?? 0),
            totalCourses: Number(record['totalCourses'] ?? 0),
            syncMode: record['syncMode'] as CloudSyncMode | undefined,
          }
        }
        code = String(parsed['code'] ?? '')
      } catch {
        // 畸形 409 响应：仍按冲突处理
      }
      const message = parseErrorMessage(
        text,
        '云端课表已在其它设备更新，本次上传已取消，请刷新后重试',
      )
      return {
        kind: 'terminal',
        error: new CloudSyncConflictError(
          code === 'SYNC_REVISION_CONFLICT' ? message : message,
          remoteRevision,
          meta,
        ),
      }
    }
    if (FAILOVER_STATUS_CODES.has(status)) {
      const message = parseErrorMessage(text, `云端节点暂时不可用（HTTP ${status}）`)
      return { kind: 'retryable', error: new CloudAccountError(message, `HTTP_${status}`, status) }
    }
    // 其余 4xx / 5xx：明确失败，不转移。
    const message = parseErrorMessage(text, `云端请求失败（HTTP ${status}）`)
    return { kind: 'terminal', error: new CloudAccountError(message, `HTTP_${status}`, status) }
  }

  private parseJson<T>(text: string, fallbackMessage = '服务器返回了无效的 JSON 响应'): T {
    try {
      return JSON.parse(text) as T
    } catch {
      throw new CloudAccountError(fallbackMessage)
    }
  }

  // ==================== 登录 / 登出 ====================

  private async resolveLoginOrigin(authChannel: 'primary' | 'cdn'): Promise<string> {
    // 主/备源与认证中心线路互不影响：auth=cdn 时优先尝试备用源（其通常绑定 cdn-auth 认证中心）。
    if (authChannel === 'cdn') {
      const candidates = this.candidateOrigins()
      const fallback = candidates.find((origin) => origin === this.config.fallbackOrigin)
      return fallback ?? this.config.fallbackOrigin ?? this.config.serverOrigin
    }
    return this.candidateOrigins()[0] ?? this.config.serverOrigin
  }

  /**
   * 统一账号 OIDC + PKCE 登录：打开隔离窗口 → 拦截 `mobileschedule://auth/callback?ticket=...`
   * → `POST /api/auth/oidc/mobile/exchange` 换取会话令牌。
   */
  async loginWithOidc(authChannel: 'primary' | 'cdn' = 'primary'): Promise<DesktopCloudStatus> {
    const openLoginWindow = this.options.openLoginWindow
    if (!openLoginWindow) {
      throw new CloudAccountError('当前运行环境不支持打开云账号登录窗口', 'LOGIN_WINDOW_UNSUPPORTED')
    }
    const codeVerifier = generatePkceVerifier()
    const codeChallenge = computePkceChallenge(codeVerifier)
    const origin = await this.resolveLoginOrigin(authChannel)
    const authQuery = authChannel === 'cdn' ? '&auth=cdn' : ''
    const startUrl = `${origin}/api/auth/oidc/start?mode=mobile&code_challenge=${encodeURIComponent(
      codeChallenge,
    )}${authQuery}`

    const { ticket } = await openLoginWindow({ startUrl })
    return this.exchangeTicket(origin, ticket, codeVerifier)
  }

  private async exchangeTicket(
    origin: string,
    ticket: string,
    codeVerifier: string,
  ): Promise<DesktopCloudStatus> {
    const candidates = this.candidateOrigins()
    const ordered = [origin, ...candidates.filter((item) => item !== origin)]
    let lastError: Error | null = null
    for (const candidate of ordered) {
      let response: { status: number; text: string; setCookie: string[] }
      try {
        response = await this.requestOnce(candidate, '/api/auth/oidc/mobile/exchange', {
          method: 'POST',
          body: { ticket, codeVerifier },
          auth: false,
        })
      } catch (error) {
        lastError = new Error(
          `换取登录会话失败：${error instanceof Error ? error.message : String(error)}`,
        )
        continue
      }
      if (response.status >= 200 && response.status < 300) {
        const body = this.parseJson<{
          token?: unknown
          user?: AuthUser
        }>(response.text, '登录换票响应格式不正确')
        const token =
          typeof body.token === 'string' && body.token.trim().length >= 16
            ? body.token.trim()
            : extractSessionToken(response.text, response.setCookie)
        if (!token) {
          throw new CloudAccountError('登录换票响应缺少会话令牌', 'LOGIN_NO_TOKEN')
        }
        const user = body.user ?? null
        this.applySession(token, user)
        this.options.changeBus.emitChange('settings')
        return this.getStatus()
      }
      if (FAILOVER_STATUS_CODES.has(response.status)) {
        lastError = new CloudAccountError(
          parseErrorMessage(
            response.text,
            `云端节点暂时不可用（HTTP ${response.status}）`,
          ),
          `HTTP_${response.status}`,
          response.status,
        )
        continue
      }
      throw new CloudAccountError(
        parseErrorMessage(
          response.text,
          response.status === 401
            ? '登录票据无效、已过期或 PKCE 校验失败，请重新登录'
            : `登录换票失败（HTTP ${response.status}）`,
        ),
        `HTTP_${response.status}`,
        response.status,
      )
    }
    throw lastError ?? new CloudAccountError('登录换票失败，请检查网络后重试')
  }

  /**
   * 本地开发服务测试用登录：`POST /api/auth/dev-login`。
   * 令牌优先从响应体 `token` 取，其次从 `Set-Cookie` 提取。
   */
  async loginWithDev(input: {
    subject?: string
    nickname?: string
    email?: string
    role?: 'user' | 'admin'
  } = {}): Promise<DesktopCloudStatus> {
    const origin = this.candidateOrigins()[0] ?? this.config.serverOrigin
    const response = await this.requestOnce(origin, '/api/auth/dev-login', {
      method: 'POST',
      body: {
        subject: input.subject,
        nickname: input.nickname,
        email: input.email,
        role: input.role,
      },
      auth: false,
    })
    if (!(response.status >= 200 && response.status < 300)) {
      throw new CloudAccountError(
        parseErrorMessage(
          response.text,
          response.status === 404
            ? '当前服务未开启开发登录（dev-login），请使用统一账号登录'
            : `开发登录失败（HTTP ${response.status}）`,
        ),
        `HTTP_${response.status}`,
        response.status,
      )
    }
    const token = extractSessionToken(response.text, response.setCookie)
    if (!token) {
      throw new CloudAccountError('开发登录响应缺少会话令牌', 'LOGIN_NO_TOKEN')
    }
    let user: AuthUser | null = null
    try {
      const parsed = JSON.parse(response.text) as { user?: AuthUser }
      user = parsed.user ?? null
    } catch {
      user = null
    }
    this.applySession(token, user)
    this.options.changeBus.emitChange('settings')
    return this.getStatus()
  }

  /**
   * 退出登录：调用 `POST /api/auth/logout` 撤销服务端会话并清空本地令牌。
   * `global` 为真且服务端返回 `endSessionUrl` 时，用系统浏览器打开 IdP 登出页（仅放行安全外链）。
   */
  async logout(global = false): Promise<DesktopCloudStatus> {
    const token = this.getToken()
    let endSessionUrl: string | null = null
    if (token) {
      try {
        const text = await this.request<string>('/api/auth/logout', {
          method: 'POST',
          auth: true,
          body: { global },
          parse: (raw) => raw,
        })
        try {
          const parsed = JSON.parse(text) as { endSessionUrl?: unknown }
          if (typeof parsed.endSessionUrl === 'string' && parsed.endSessionUrl) {
            endSessionUrl = parsed.endSessionUrl
          }
        } catch {
          endSessionUrl = null
        }
      } catch {
        // 服务端撤销失败也必须清掉本地令牌，避免用户卡在“退不出去”的状态。
      }
    }
    this.clearSession()
    this.options.changeBus.emitChange('settings')
    if (global && endSessionUrl && isExternalLinkAllowed(endSessionUrl)) {
      try {
        await this.options.openExternal?.(endSessionUrl)
      } catch {
        // 打开外部浏览器失败不影响本地已完成的退出
      }
    }
    return this.getStatus()
  }

  // ==================== 课表云同步 ====================

  /** 拉取云端课表元信息（供设置页展示与同步前决策）。 */
  async getSyncMeta(): Promise<CloudSyncMeta> {
    this.assertAuthenticated()
    return this.request<CloudSyncMeta>('/api/v1/sync/meta', {
      auth: true,
      parse: (text) => this.parseSyncMeta(this.parseJson<Record<string, unknown>>(text)),
    })
  }

  private parseSyncMeta(raw: Record<string, unknown>): CloudSyncMeta {
    const syncModeRaw = typeof raw['syncMode'] === 'string' ? raw['syncMode'] : ''
    const syncMode: CloudSyncMode =
      syncModeRaw === 'WEB_TO_MOBILE' || syncModeRaw === 'BIDIRECTIONAL'
        ? syncModeRaw
        : 'MOBILE_TO_WEB'
    return {
      revision: Number(raw['revision'] ?? 0),
      updatedAt: Number(raw['updatedAt'] ?? 0),
      updatedBy: String(raw['updatedBy'] ?? ''),
      contentHash: String(raw['contentHash'] ?? ''),
      semesterCount: Number(raw['semesterCount'] ?? 0),
      totalCourses: Number(raw['totalCourses'] ?? 0),
      syncMode,
    }
  }

  /** 更新云端同步方向（`PUT /api/v1/sync/settings`）。 */
  async updateSyncMode(syncMode: CloudSyncMode): Promise<CloudSyncMeta> {
    this.assertAuthenticated()
    return this.request<CloudSyncMeta>('/api/v1/sync/settings', {
      method: 'PUT',
      auth: true,
      body: { syncMode },
      parse: (text) => this.parseSyncMeta(this.parseJson<Record<string, unknown>>(text)),
    })
  }

  private assertAuthenticated(): void {
    if (!this.getToken()) {
      throw new CloudAccountError('请先登录统一账号后再使用云端同步', 'NOT_AUTHENTICATED', 401)
    }
  }

  /**
   * 课表云同步。
   *
   * @param strategy `auto`（默认，按云端 syncMode 与基线判断）/ `pull`（强制拉取覆盖本地）/ `push`（强制上传覆盖云端）
   */
  async syncNow(strategy: 'auto' | 'pull' | 'push' = 'auto'): Promise<DesktopCloudSyncResult> {
    this.assertAuthenticated()
    const local = exportLocalCloudSnapshot(this.options.db)
    const meta = await this.getSyncMeta()
    const syncMode: CloudSyncMode = meta.syncMode ?? 'MOBILE_TO_WEB'

    if (strategy === 'pull') {
      return this.pullFromCloud(meta, syncMode)
    }
    if (strategy === 'push') {
      return this.pushToCloud(local, meta, syncMode)
    }

    // auto：按云端同步方向决定
    if (syncMode === 'WEB_TO_MOBILE') {
      if (meta.revision === 0 || meta.semesterCount === 0) {
        return this.noopResult(local, meta, syncMode, '云端暂无课表；仅网页 → 桌面模式下不会上传本地课表覆盖云端')
      }
      return this.pullFromCloud(meta, syncMode)
    }
    if (syncMode === 'MOBILE_TO_WEB') {
      // 云端为空或本地为空（且云端有数据）时按需拉取；否则仅上传。
      if (local.semesterCount === 0 && meta.revision > 0 && meta.semesterCount > 0) {
        return this.pullFromCloud(meta, syncMode)
      }
      if (meta.revision === 0 || meta.semesterCount === 0) {
        if (local.semesterCount === 0) {
          return this.noopResult(local, meta, syncMode, '本地与云端均暂无课表')
        }
        return this.pushToCloud(local, meta, syncMode)
      }
      return this.pushToCloud(local, meta, syncMode)
    }

    // BIDIRECTIONAL：基于 revision / contentHash 基线判断
    return this.syncBidirectional(local, meta, syncMode)
  }

  private noopResult(
    local: LocalCloudSnapshot,
    meta: CloudSyncMeta,
    syncMode: CloudSyncMode,
    message: string,
  ): DesktopCloudSyncResult {
    this.lastSyncedRevision = meta.revision
    this.lastSyncedHash = local.contentHash || meta.contentHash
    this.lastSyncedAt = this.now()
    try {
      this.persistConfig()
    } catch {
      // 记录同步基线失败不影响本次结果
    }
    return {
      action: 'noop',
      revision: meta.revision,
      contentHash: local.contentHash || meta.contentHash,
      semesterCount: local.semesterCount,
      totalCourses: local.totalCourses,
      syncMode,
      message,
    }
  }

  private async pullFromCloud(
    meta: CloudSyncMeta,
    syncMode: CloudSyncMode,
  ): Promise<DesktopCloudSyncResult> {
    const snapshot = await this.request<CloudSyncSnapshotPayload>('/api/v1/sync/snapshot', {
      auth: true,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      parse: (text) => this.parseJson<CloudSyncSnapshotPayload>(text),
    })
    const applied = replaceLocalWithCloudSnapshot(this.options.db, {
      semesters: snapshot.semesters ?? [],
    })
    const refreshed = exportLocalCloudSnapshot(this.options.db)
    this.lastSyncedRevision = typeof snapshot.revision === 'number' ? snapshot.revision : meta.revision
    this.lastSyncedHash = refreshed.contentHash || snapshot.contentHash || meta.contentHash
    this.lastSyncedAt = this.now()
    try {
      this.persistConfig()
    } catch {
      // 同上
    }
    this.options.changeBus.emitChange('semester')
    this.options.changeBus.emitChange('settings')
    return {
      action: 'pull',
      revision: this.lastSyncedRevision ?? meta.revision,
      contentHash: this.lastSyncedHash ?? refreshed.contentHash,
      semesterCount: applied.semesterCount,
      totalCourses: applied.totalCourses,
      syncMode,
      message: `已从云端拉取课表（${applied.semesterCount} 个学期 · ${applied.totalCourses} 门课）`,
    }
  }

  private async pushToCloud(
    local: LocalCloudSnapshot,
    meta: CloudSyncMeta,
    syncMode: CloudSyncMode,
  ): Promise<DesktopCloudSyncResult> {
    const payload = {
      formatVersion: 1 as const,
      updatedBy: 'desktop',
      baseRevision: meta.revision,
      semesters: local.semesters,
    }
    try {
      const result = await this.request<CloudSyncMeta>('/api/v1/sync/snapshot', {
        method: 'PUT',
        auth: true,
        timeoutMs: UPLOAD_TIMEOUT_MS,
        body: payload,
        parse: (text) => this.parseSyncMeta(this.parseJson<Record<string, unknown>>(text)),
      })
      this.lastSyncedRevision = result.revision
      this.lastSyncedHash = local.contentHash
      this.lastSyncedAt = this.now()
      try {
        this.persistConfig()
      } catch {
        // 同上
      }
      this.options.changeBus.emitChange('settings')
      return {
        action: 'push',
        revision: result.revision,
        contentHash: local.contentHash,
        semesterCount: local.semesterCount,
        totalCourses: local.totalCourses,
        syncMode,
        message: `已上传本地课表至云端（${local.semesterCount} 个学期 · ${local.totalCourses} 门课）`,
      }
    } catch (error) {
      if (error instanceof CloudSyncConflictError) {
        return {
          action: 'conflict',
          revision: error.remoteRevision,
          contentHash: error.remoteMeta?.contentHash ?? meta.contentHash,
          semesterCount: local.semesterCount,
          totalCourses: local.totalCourses,
          syncMode,
          message:
            '云端课表已在其它设备更新，本次上传已取消，请选择“拉取云端覆盖本地”后重试',
        }
      }
      throw error
    }
  }

  private async syncBidirectional(
    local: LocalCloudSnapshot,
    meta: CloudSyncMeta,
    syncMode: CloudSyncMode,
  ): Promise<DesktopCloudSyncResult> {
    // 本地与云端完全一致：无需任何操作
    if (meta.revision > 0 && local.contentHash === meta.contentHash) {
      return this.noopResult(local, meta, syncMode, `课表已是最新（云端 v${meta.revision}）`)
    }
    // 一端为空：自动流向另一端，绝不把有数据的一端清空
    if (meta.revision === 0 || meta.semesterCount === 0) {
      if (local.semesterCount === 0) {
        return this.noopResult(local, meta, syncMode, '本地与云端均暂无课表')
      }
      return this.pushToCloud(local, meta, syncMode)
    }
    if (local.semesterCount === 0) {
      return this.pullFromCloud(meta, syncMode)
    }

    const baselineRevision = this.lastSyncedRevision
    const baselineHash = this.lastSyncedHash
    const hasBaseline = baselineRevision !== null && baselineRevision > 0
    const localChanged = baselineHash === null || local.contentHash !== baselineHash
    const remoteChanged =
      baselineRevision === null || meta.revision !== baselineRevision

    if (!localChanged && !remoteChanged) {
      // 内容哈希不同但双方都没变？只有在基线不一致时才可能发生，保守按冲突处理。
      return {
        action: 'conflict',
        revision: meta.revision,
        contentHash: meta.contentHash,
        semesterCount: local.semesterCount,
        totalCourses: local.totalCourses,
        syncMode,
        message: CLOUD_SYNC_CONFLICT_MESSAGE,
      }
    }
    if (localChanged && !remoteChanged) {
      return this.pushToCloud(local, meta, syncMode)
    }
    if (!localChanged && remoteChanged) {
      return this.pullFromCloud(meta, syncMode)
    }
    // 双方均相对基线变动：无基线时双端均有不同数据也视为冲突，绝不静默丢数据。
    if (!hasBaseline) {
      return {
        action: 'conflict',
        revision: meta.revision,
        contentHash: meta.contentHash,
        semesterCount: local.semesterCount,
        totalCourses: local.totalCourses,
        syncMode,
        message: CLOUD_SYNC_CONFLICT_MESSAGE,
      }
    }
    return {
      action: 'conflict',
      revision: meta.revision,
      contentHash: meta.contentHash,
      semesterCount: local.semesterCount,
      totalCourses: local.totalCourses,
      syncMode,
      message: CLOUD_SYNC_CONFLICT_MESSAGE,
    }
  }

  // ==================== 账号中心：分享密钥 Share Keys ====================

  async listShareKeys(): Promise<ShareKeySummary[]> {
    this.assertAuthenticated()
    return this.request<ShareKeySummary[]>('/api/v1/share-keys', {
      auth: true,
      parse: (text) => {
        const parsed = this.parseJson<unknown>(text)
        return Array.isArray(parsed) ? (parsed as ShareKeySummary[]) : []
      },
    })
  }

  async createShareKey(input: {
    label?: string
    ttlMinutes?: number
    privacyMode?: ShareKeyPrivacyMode
    maxUses?: number | null
  } = {}): Promise<ShareKeyCreated> {
    this.assertAuthenticated()
    return this.request<ShareKeyCreated>('/api/v1/share-keys', {
      method: 'POST',
      auth: true,
      body: {
        label: input.label,
        ttlMinutes: input.ttlMinutes ?? 60,
        privacyMode: input.privacyMode ?? 'BUSY_ONLY',
        maxUses: input.maxUses ?? null,
      },
      parse: (text) => {
        const raw = this.parseJson<Record<string, unknown>>(text, '服务器返回了无效的比对密钥')
        const key = typeof raw['key'] === 'string' ? raw['key'] : ''
        if (!key) throw new CloudAccountError('服务器未返回限时比对密钥')
        return raw as unknown as ShareKeyCreated
      },
    })
  }

  async revokeShareKey(shareKeyId: number): Promise<void> {
    this.assertAuthenticated()
    await this.request<string>(`/api/v1/share-keys/${shareKeyId}`, {
      method: 'DELETE',
      auth: true,
      parse: (text) => text,
    })
  }

  /** 兑换比对密钥 —— **公开接口**，未登录也可用（离线手机端共享场景）。 */
  async redeemShareKey(key: string): Promise<RedeemedShareSchedule> {
    return this.request<RedeemedShareSchedule>(
      '/api/v1/compare/redeem',
      {
        method: 'POST',
        public: true,
        auth: false,
        body: { key: key.trim() },
        parse: (text) => this.parseJson<RedeemedShareSchedule>(text),
      },
    )
  }

  // ==================== 课表分享码 Schedule Shares ====================

  async listScheduleShares(): Promise<ScheduleShareSummary[]> {
    this.assertAuthenticated()
    return this.request<ScheduleShareSummary[]>('/api/v1/schedule-shares', {
      auth: true,
      parse: (text) => {
        const parsed = this.parseJson<unknown>(text)
        return Array.isArray(parsed) ? (parsed as ScheduleShareSummary[]) : []
      },
    })
  }

  /**
   * 创建课表分享码：默认取本地当前激活学期，打成 `SharedScheduleSnapshot` 上传，
   * 这样桌面端无需先把课表推送覆盖云端工作区也能生成分享码。
   */
  async createScheduleShare(input: {
    semesterId?: number
    label?: string
    ttlMinutes?: number
    maxUses?: number | null
  } = {}): Promise<ScheduleShareCreated> {
    this.assertAuthenticated()
    const body: Record<string, unknown> = {
      ttlMinutes: input.ttlMinutes ?? 1440,
    }
    if (input.label !== undefined) body['label'] = input.label
    if (input.maxUses !== undefined) body['maxUses'] = input.maxUses

    // 仅在未显式指定 semesterId 且本地有可用学期时上传本地快照；
    // 否则交由服务端从云端工作区按 semesterId 导出。
    if (input.semesterId === undefined) {
      const snapshot = this.buildSharedScheduleSnapshot()
      if (snapshot) body['snapshot'] = snapshot
    } else {
      body['semesterId'] = input.semesterId
    }

    return this.request<ScheduleShareCreated>('/api/v1/schedule-shares', {
      method: 'POST',
      auth: true,
      body,
      parse: (text) => {
        const raw = this.parseJson<Record<string, unknown>>(text, '服务器返回了无效的课表分享码')
        const code = typeof raw['code'] === 'string' ? raw['code'] : ''
        if (!code) throw new CloudAccountError('服务器未返回课表分享码')
        return raw as unknown as ScheduleShareCreated
      },
    })
  }

  /** 从本地激活学期构造分享快照；本地没有可用学期时返回 null（交由服务端决定）。 */
  private buildSharedScheduleSnapshot(): {
    semesterName: string
    firstWeekMonday: string
    totalWeeks: number
    totalSections: number
    sectionTimes: { section: number; start: string; end: string }[]
    courses: {
      name: string
      teacher: string | null
      location: string | null
      dayOfWeek: number
      startSection: number
      endSection: number
      weeks: number[]
    }[]
  } | null {
    const semester = this.options.repository.getActiveSemester()
    if (!semester || !semester.config) return null
    const courses = this.options.repository.listSemesterCourses(semester.id)
    if (courses.length === 0) return null
    return {
      semesterName: semester.displayName,
      firstWeekMonday: semester.config.firstWeekMonday,
      totalWeeks: semester.config.totalWeeks,
      totalSections: semester.config.totalSections,
      sectionTimes: semester.config.sectionTimes.map((slot) => ({
        section: slot.section,
        start: slot.start,
        end: slot.end,
      })),
      courses: courses.map((course) => ({
        name: course.name,
        teacher: course.teacher ?? null,
        location: course.location ?? null,
        dayOfWeek: course.dayOfWeek,
        startSection: course.startSection,
        endSection: course.endSection,
        weeks: [...course.weeks].sort((a, b) => a - b),
      })),
    }
  }

  async revokeScheduleShare(shareId: number): Promise<void> {
    this.assertAuthenticated()
    await this.request<string>(`/api/v1/schedule-shares/${shareId}`, {
      method: 'DELETE',
      auth: true,
      parse: (text) => text,
    })
  }

  /** 兑换课表分享码 —— **公开接口**，未登录也可用。 */
  async redeemScheduleShare(code: string): Promise<RedeemedScheduleShare> {
    return this.request<RedeemedScheduleShare>('/api/v1/schedule-shares/redeem', {
      method: 'POST',
      public: true,
      auth: false,
      body: { code: code.trim() },
      parse: (text) => {
        const raw = this.parseJson<RedeemedScheduleShare>(text, '服务器返回了无效的课表分享码结果')
        const courses = Array.isArray(raw.courses) ? raw.courses : []
        if (courses.length === 0) {
          throw new CloudAccountError('该分享码对应的课表暂无可用课程')
        }
        return raw
      },
    })
  }

  /**
   * 把兑换得到的分享课表导入本地 SQLite：转成 `formatVersion=1` 备份 JSON 后复用
   * `repository.importSemesterBackupJson`，与 JSON 备份导入走同一条校验与事务路径。
   */
  async importRedeemedScheduleShare(
    share: RedeemedScheduleShare,
    activate = true,
  ): Promise<{ semester: Semester; importedCount: number }> {
    const courses = Array.isArray(share.courses) ? share.courses : []
    if (courses.length === 0) {
      throw new CloudAccountError('该分享课表暂无可导入的课程')
    }
    const totalSections = share.totalSections > 0 ? share.totalSections : 12
    const totalWeeks = share.totalWeeks > 0 ? share.totalWeeks : 20
    const firstWeekMonday = /^\d{4}-\d{2}-\d{2}$/.test(share.firstWeekMonday ?? '')
      ? share.firstWeekMonday
      : '2026-09-07'
    const sectionTimes =
      Array.isArray(share.sectionTimes) && share.sectionTimes.length > 0
        ? share.sectionTimes.map((slot) => ({
            section: slot.section,
            start: slot.start,
            end: slot.end,
          }))
        : []

    const payload = {
      formatVersion: 1,
      semester: {
        displayName: share.semesterName || share.label || '分享课表',
        firstWeekMonday,
        totalWeeks,
        totalSections,
        ...(sectionTimes.length > 0 ? { sectionTimes } : {}),
      },
      arrangements: courses.map((course) => ({
        name: course.name,
        teacher: course.teacher ?? null,
        location: course.location ?? null,
        dayOfWeek: course.dayOfWeek,
        startSection: course.startSection,
        endSection: course.endSection,
        weeks: Array.from(new Set(course.weeks)).sort((a, b) => a - b),
        origin: { type: 'MANUAL' as const },
      })),
    }
    const json = JSON.stringify(payload)
    const result = this.options.repository.importSemesterBackupJson(json, activate)
    this.options.changeBus.emitChange('semester')
    this.options.changeBus.emitChange('settings')
    return result
  }

  // ==================== 历史快照（时光机） ====================

  async listHistorySnapshots(): Promise<CloudHistorySnapshotItem[]> {
    this.assertAuthenticated()
    return this.request<CloudHistorySnapshotItem[]>('/api/v1/account/snapshots', {
      auth: true,
      parse: (text) => {
        const parsed = this.parseJson<unknown>(text)
        return Array.isArray(parsed) ? (parsed as CloudHistorySnapshotItem[]) : []
      },
    })
  }

  async createHistorySnapshot(label?: string): Promise<CloudHistorySnapshotItem> {
    this.assertAuthenticated()
    return this.request<CloudHistorySnapshotItem>('/api/v1/account/snapshots', {
      method: 'POST',
      auth: true,
      body: label ? { label } : {},
      parse: (text) => this.parseJson<CloudHistorySnapshotItem>(text),
    })
  }

  /** 恢复云端历史快照；恢复后提示用户拉取以更新本地课表（服务端已产生新 revision）。 */
  async restoreHistorySnapshot(snapshotId: number): Promise<{
    revision: number
    contentHash: string
    semesterCount: number
    totalCourses: number
    syncMode: CloudSyncMode
    message: string
  }> {
    this.assertAuthenticated()
    const meta = await this.request<CloudSyncMeta>(
      `/api/v1/account/snapshots/${snapshotId}/restore`,
      {
        method: 'POST',
        auth: true,
        body: {},
        parse: (text) => this.parseSyncMeta(this.parseJson<Record<string, unknown>>(text)),
      },
    )
    this.options.changeBus.emitChange('settings')
    return {
      revision: meta.revision,
      contentHash: meta.contentHash,
      semesterCount: meta.semesterCount,
      totalCourses: meta.totalCourses,
      syncMode: meta.syncMode ?? 'MOBILE_TO_WEB',
      message: `已恢复云端历史快照（v${meta.revision}），请点击“从云端拉取”把该版本同步到本地`,
    }
  }

  // ==================== 动态日历订阅 ====================

  async getCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    this.assertAuthenticated()
    return this.request<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription', {
      auth: true,
      parse: (text) => this.parseCalendarStatus(text),
    })
  }

  async enableCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    this.assertAuthenticated()
    return this.request<CalendarSubscriptionStatus>(
      '/api/v1/account/calendar-subscription/enable',
      {
        method: 'POST',
        auth: true,
        body: {},
        parse: (text) => this.parseCalendarStatus(text),
      },
    )
  }

  async rotateCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    this.assertAuthenticated()
    return this.request<CalendarSubscriptionStatus>(
      '/api/v1/account/calendar-subscription/rotate',
      {
        method: 'POST',
        auth: true,
        body: {},
        parse: (text) => this.parseCalendarStatus(text),
      },
    )
  }

  async disableCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    this.assertAuthenticated()
    return this.request<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription', {
      method: 'DELETE',
      auth: true,
      parse: (text) => this.parseCalendarStatus(text),
    })
  }

  private parseCalendarStatus(text: string): CalendarSubscriptionStatus {
    const raw = this.parseJson<Record<string, unknown>>(text)
    return {
      enabled: Boolean(raw['enabled']),
      subscriptionUrl:
        typeof raw['subscriptionUrl'] === 'string' && raw['subscriptionUrl']
          ? raw['subscriptionUrl']
          : null,
      updatedAt: raw['updatedAt'] === null || raw['updatedAt'] === undefined
        ? null
        : Number(raw['updatedAt']),
    }
  }

  // ==================== 多端会话管理 ====================

  async listSessions(): Promise<UserSessionSummary[]> {
    this.assertAuthenticated()
    return this.request<UserSessionSummary[]>('/api/v1/account/sessions', {
      auth: true,
      parse: (text) => {
        const parsed = this.parseJson<unknown>(text)
        return Array.isArray(parsed) ? (parsed as UserSessionSummary[]) : []
      },
    })
  }

  async revokeSession(sessionId: string): Promise<void> {
    this.assertAuthenticated()
    await this.request<string>(`/api/v1/account/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      auth: true,
      parse: (text) => text,
    })
  }

  async revokeOtherSessions(): Promise<{ revoked: number }> {
    this.assertAuthenticated()
    return this.request<{ revoked: number }>('/api/v1/account/sessions/revoke-others', {
      method: 'POST',
      auth: true,
      body: {},
      parse: (text) => {
        const raw = this.parseJson<Record<string, unknown>>(text)
        return { revoked: Number(raw['revoked'] ?? 0) }
      },
    })
  }

  // ==================== 管理端校园数据集 ====================

  async getAdminCampusStatus(): Promise<AdminCampusStatus> {
    this.assertAuthenticated()
    return this.request<AdminCampusStatus>(
      '/api/v1/admin/campus/status',
      { auth: true, parse: (text) => this.parseJson(text) },
    )
  }

  async uploadAdminCampusSnapshot(input: {
    rawJson: string
    sourceName?: string
  }): Promise<AdminCampusStatus> {
    this.assertAuthenticated()
    return this.request<AdminCampusStatus>(
      '/api/v1/admin/campus/snapshot',
      {
        method: 'POST',
        auth: true,
        timeoutMs: UPLOAD_TIMEOUT_MS,
        body: { rawJson: input.rawJson, sourceName: input.sourceName },
        parse: (text) => this.parseJson(text),
      },
    )
  }

  async upsertAdminCampusTerm(input: {
    rawText: string
    sourceName?: string
    yearStart?: number
    term?: 1 | 2
    termKey?: string
    setAsActive?: boolean
  }): Promise<AdminCampusStatus> {
    this.assertAuthenticated()
    return this.request<AdminCampusStatus>(
      '/api/v1/admin/campus/terms',
      {
        method: 'POST',
        auth: true,
        timeoutMs: UPLOAD_TIMEOUT_MS,
        body: {
          rawText: input.rawText,
          sourceName: input.sourceName,
          yearStart: input.yearStart,
          term: input.term,
          termKey: input.termKey,
          setAsActive: input.setAsActive ?? true,
        },
        parse: (text) => this.parseJson(text),
      },
    )
  }

  async activateAdminCampusTerm(
    termKey: string,
  ): Promise<AdminCampusStatus> {
    this.assertAuthenticated()
    return this.request<AdminCampusStatus>(
      `/api/v1/admin/campus/terms/${encodeURIComponent(termKey)}/activate`,
      { method: 'POST', auth: true, body: {}, parse: (text) => this.parseJson(text) },
    )
  }

  async deleteAdminCampusTerm(
    termKey: string,
  ): Promise<AdminCampusStatus> {
    this.assertAuthenticated()
    return this.request<AdminCampusStatus>(
      `/api/v1/admin/campus/terms/${encodeURIComponent(termKey)}`,
      { method: 'DELETE', auth: true, parse: (text) => this.parseJson(text) },
    )
  }

  async listAdminAuditLogs(limit = 50): Promise<CampusAuditLogEntry[]> {
    this.assertAuthenticated()
    return this.request<CampusAuditLogEntry[]>(
      `/api/v1/admin/campus/audit-logs?limit=${encodeURIComponent(String(limit))}`,
      {
        auth: true,
        parse: (text) => {
          const parsed = this.parseJson<unknown>(text)
          return Array.isArray(parsed) ? (parsed as CampusAuditLogEntry[]) : []
        },
      },
    )
  }

  /**
   * 公开只读接口的统一请求出口（不附带 Authorization，供 `cloudCampusProxy` 复用主备故障转移）。
   * `parse` 可自由决定返回值；网络失败与 5xx 网关错误照常触发主备切换，4xx 直接失败。
   */
  async publicRequest<T>(
    path: string,
    parse: (text: string) => T,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    return this.request<T>(path, {
      method: options.method,
      body: options.body,
      timeoutMs: options.timeoutMs,
      public: true,
      auth: false,
      parse: (text) => parse(text),
    })
  }

  /** 公开接口是否允许使用（校园自动同步开关关闭时，调用方直接回退本地）。 */
  isAutoSyncCampusEnabled(): boolean {
    return this.config.autoSyncCampus
  }
}

