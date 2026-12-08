import type {
  AdminCampusStatus,
  AuthSessionStatus,
  AuthUser,
  CalendarSubscriptionStatus,
  CampusAuditLogEntry,
  CampusManifest,
  CampusSnapshot,
  ClassArchiveLoadInfo,
  ClassArchiveTermsOverview,
  CloudHistorySnapshotItem,
  CloudSyncMeta,
  CloudSyncMode,
  ForecastSourceInfo,
  ForecastTermTarget,
  RedeemedScheduleShare,
  RedeemedShareSchedule,
  RuntimeCapabilities,
  ScheduleChangeEvent,
  ScheduleChangeTopic,
  ScheduleShareCreated,
  ScheduleShareSummary,
  ShareKeyCreated,
  ShareKeyPrivacyMode,
  ShareKeySummary,
  UserSessionSummary,
} from '@fjnu-schedule/core'
import type { ScheduleWebApi } from '../types/scheduleApi'

const API_BASE = ''

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const ORIGIN_NETWORK_ERROR_EVENT = 'fjnu:origin-network-error'
/** 任意接口返回 401 时广播；壳层据此清空已登录态并引导重新登录。 */
export const SESSION_EXPIRED_EVENT = 'fjnu:session-expired'

function notifyOriginNetworkError(reason: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(ORIGIN_NETWORK_ERROR_EVENT, { detail: { reason } }))
}

function notifySessionExpired(path: string, message: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: { path, message } }))
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      credentials: 'include',
      headers: {
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
      ...init,
    })
  } catch (err) {
    notifyOriginNetworkError(err instanceof Error ? err.message : '网络请求失败')
    throw err
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    notifyOriginNetworkError(`HTTP ${res.status}`)
  }
  const text = await res.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!res.ok) {
    const message =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `请求失败（HTTP ${res.status}）`
    // 401 统一在这里收敛：各面板不再各自展示后端原文，壳层收到事件后回到登录门禁。
    if (res.status === 401) {
      notifySessionExpired(path, message)
    }
    throw new ApiError(res.status, message)
  }
  return parsed as T
}

function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams()
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null || val === '') continue
    sp.set(key, String(val))
  }
  const str = sp.toString()
  return str ? `?${str}` : ''
}

function pickLocalTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    let settled = false
    const finish = (value: { name: string; text: string } | null) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(value)
    }
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) {
        finish(null)
        return
      }
      try {
        const text = await file.text()
        finish({ name: file.name, text })
      } catch {
        finish(null)
      }
    })
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    input.click()
  })
}

export const webSyncApi = {
  getMeta(): Promise<CloudSyncMeta> {
    return requestJson<CloudSyncMeta>('/api/v1/sync/meta')
  },
  /** 更新云端同步方向（MOBILE_TO_WEB 默认 / WEB_TO_MOBILE / BIDIRECTIONAL） */
  updateSyncMode(syncMode: CloudSyncMode): Promise<CloudSyncMeta> {
    return requestJson<CloudSyncMeta>('/api/v1/sync/settings', {
      method: 'PUT',
      body: JSON.stringify({ syncMode }),
    })
  },
}

export const webAccountApi = {
  listShareKeys(): Promise<ShareKeySummary[]> {
    return requestJson<ShareKeySummary[]>('/api/v1/share-keys')
  },
  createShareKey(input: {
    label?: string
    ttlMinutes: number
    privacyMode: ShareKeyPrivacyMode
    maxUses?: number | null
  }): Promise<ShareKeyCreated> {
    return requestJson<ShareKeyCreated>('/api/v1/share-keys', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },
  revokeShareKey(shareKeyId: number): Promise<{ ok: boolean }> {
    return requestJson(`/api/v1/share-keys/${shareKeyId}`, { method: 'DELETE' })
  },
  /** 课表分享码（SC-XXXX-XXXX-XXXX）：列出我创建的分享码 */
  listScheduleShares(): Promise<ScheduleShareSummary[]> {
    return requestJson<ScheduleShareSummary[]>('/api/v1/schedule-shares')
  },
  /** 课表分享码：把当前云端学期生成为一次性明文分享码（明文仅返回一次） */
  createScheduleShare(input: {
    semesterId?: number
    label?: string
    ttlMinutes: number
    maxUses?: number | null
  }): Promise<ScheduleShareCreated> {
    return requestJson<ScheduleShareCreated>('/api/v1/schedule-shares', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },
  /** 课表分享码：一键作废（分享码立即失效） */
  revokeScheduleShare(shareId: number): Promise<{ ok: boolean }> {
    return requestJson(`/api/v1/schedule-shares/${shareId}`, { method: 'DELETE' })
  },
  /** 课表分享码：兑换并预览他人课表（公开接口，未登录亦可用） */
  redeemScheduleShare(code: string): Promise<RedeemedScheduleShare> {
    return requestJson<RedeemedScheduleShare>('/api/v1/schedule-shares/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
  },
  redeemShareKey(key: string): Promise<RedeemedShareSchedule> {
    return requestJson<RedeemedShareSchedule>('/api/v1/compare/redeem', {
      method: 'POST',
      body: JSON.stringify({ key }),
    })
  },
  getCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    return requestJson<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription')
  },
  enableCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    return requestJson<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription/enable', {
      method: 'POST',
    })
  },
  rotateCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    return requestJson<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription/rotate', {
      method: 'POST',
    })
  },
  disableCalendarSubscription(): Promise<CalendarSubscriptionStatus> {
    return requestJson<CalendarSubscriptionStatus>('/api/v1/account/calendar-subscription', {
      method: 'DELETE',
    })
  },
  listHistorySnapshots(): Promise<CloudHistorySnapshotItem[]> {
    return requestJson<CloudHistorySnapshotItem[]>('/api/v1/account/snapshots')
  },
  createHistorySnapshot(label?: string): Promise<CloudHistorySnapshotItem> {
    return requestJson<CloudHistorySnapshotItem>('/api/v1/account/snapshots', {
      method: 'POST',
      body: JSON.stringify({ label }),
    })
  },
  restoreHistorySnapshot(snapshotId: number): Promise<CloudSyncMeta> {
    return requestJson<CloudSyncMeta>(`/api/v1/account/snapshots/${snapshotId}/restore`, {
      method: 'POST',
    })
  },
  listSessions(): Promise<UserSessionSummary[]> {
    return requestJson<UserSessionSummary[]>('/api/v1/account/sessions')
  },
  revokeSession(sessionId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/v1/account/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    })
  },
  revokeOtherSessions(): Promise<{ ok: boolean; revoked: number }> {
    return requestJson('/api/v1/account/sessions/revoke-others', { method: 'POST' })
  },
}

export const webAuthApi = {
  getSessionStatus(): Promise<AuthSessionStatus> {
    return requestJson<AuthSessionStatus>('/api/auth/me')
  },
  startOidcLogin(returnTo?: string, authChannel: 'primary' | 'cdn' = 'primary'): void {
    const target = returnTo || `${window.location.pathname}${window.location.search}`
    const authParam = authChannel === 'cdn' ? '&auth=cdn' : ''
    window.location.href = `/api/auth/oidc/start?returnTo=${encodeURIComponent(target)}${authParam}`
  },
  async devLogin(input?: {
    subject?: string
    nickname?: string
    email?: string
    role?: 'user' | 'admin'
  }): Promise<{ ok: boolean; user: AuthUser }> {
    return requestJson('/api/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    })
  },
  async logout(global = false): Promise<{ ok: boolean; endSessionUrl: string | null }> {
    return requestJson('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ global }),
    })
  },
}

/**
 * 管理端（/admin）校园共享数据集 API。
 * 所有写接口均要求当前会话具备管理员角色，服务端同时写入审计日志。
 */
export const webAdminApi = {
  getCampusStatus(): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/status')
  },
  uploadClassArchive(rawText: string, sourceName?: string): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/class-archive', {
      method: 'POST',
      body: JSON.stringify({ rawText, sourceName }),
    })
  },
  clearClassArchive(): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/class-archive', {
      method: 'DELETE',
    })
  },
  uploadCampusSnapshot(rawJson: string, sourceName?: string): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/snapshot', {
      method: 'POST',
      body: JSON.stringify({ rawJson, sourceName }),
    })
  },
  clearCampusSnapshot(): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/snapshot', { method: 'DELETE' })
  },
  uploadForecastReference(rawText: string, sourceName?: string): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/forecast-reference', {
      method: 'POST',
      body: JSON.stringify({ rawText, sourceName }),
    })
  },
  clearForecastReference(): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/forecast-reference', {
      method: 'DELETE',
    })
  },
  /** 上传（或覆盖）单个学期的全校课表档案到多学期课表库 */
  upsertCampusTerm(input: {
    rawText: string
    sourceName?: string
    yearStart?: number
    term?: 1 | 2
    setAsActive?: boolean
  }): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>('/api/v1/admin/campus/terms', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  },
  /** 将指定学期设为当前默认活跃学期 */
  activateCampusTerm(termKey: string): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>(
      `/api/v1/admin/campus/terms/${encodeURIComponent(termKey)}/activate`,
      { method: 'POST' },
    )
  },
  /** 从多学期课表库中删除指定学期 */
  deleteCampusTerm(termKey: string): Promise<AdminCampusStatus> {
    return requestJson<AdminCampusStatus>(
      `/api/v1/admin/campus/terms/${encodeURIComponent(termKey)}`,
      { method: 'DELETE' },
    )
  },
  listAuditLogs(limit?: number): Promise<CampusAuditLogEntry[]> {
    return requestJson<CampusAuditLogEntry[]>(
      `/api/v1/admin/campus/audit-logs${buildQuery({ limit })}`,
    )
  },
  getCampusManifest(): Promise<CampusManifest> {
    return requestJson<CampusManifest>('/api/v1/campus/manifest')
  },
}

export function createWebScheduleApi(): ScheduleWebApi & {
  setCanManageCampusArchive(canManage: boolean): void
} {
  const listeners = new Set<(event: ScheduleChangeEvent) => void>()

  const emitChange = (topic: ScheduleChangeTopic, semesterId?: number | null): ScheduleChangeEvent => {
    const event: ScheduleChangeEvent = {
      topic,
      semesterId: semesterId ?? null,
      timestamp: Date.now(),
    }
    for (const listener of listeners) {
      try {
        listener(event)
      } catch {
        // ignore listener failure
      }
    }
    return event
  }

  const capabilities: RuntimeCapabilities = {
    runtime: 'web',
    supportsZhengfangWindow: false,
    supportsDesktopWidget: false,
    supportsWebDav: true,
    canManageCampusArchive: false,
  }

  const api: ScheduleWebApi & { setCanManageCampusArchive(canManage: boolean): void } = {
    capabilities,
    setCanManageCampusArchive(canManage: boolean) {
      capabilities.canManageCampusArchive = canManage
    },

    getBootstrap: () => requestJson('/api/v1/bootstrap'),
    checkDatabaseHealth: () => requestJson('/api/v1/db/health'),
    pingChangeBus: async (topic) => emitChange(topic, null),
    onScheduleChanged(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    listSemesters: () => requestJson('/api/v1/semesters'),
    getActiveSemester: () => requestJson('/api/v1/semesters/active'),
    async createSemester(draft, activate = true) {
      const res = await requestJson<ReturnType<ScheduleWebApi['createSemester']> extends Promise<infer R> ? R : never>(
        '/api/v1/semesters',
        {
          method: 'POST',
          body: JSON.stringify({ draft, activate }),
        },
      )
      emitChange('semester', res.id)
      return res
    },
    async saveSemesterConfig(semesterId, expectedRevision, draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['saveSemesterConfig']> extends Promise<infer R> ? R : never>(
        `/api/v1/semesters/${semesterId}`,
        {
          method: 'PUT',
          body: JSON.stringify({ expectedRevision, draft }),
        },
      )
      emitChange('semester', semesterId)
      return res
    },
    async setActiveSemester(semesterId) {
      await requestJson(`/api/v1/semesters/${semesterId}/activate`, { method: 'POST' })
      emitChange('semester', semesterId)
    },
    async deleteSemester(semesterId) {
      await requestJson(`/api/v1/semesters/${semesterId}`, { method: 'DELETE' })
      emitChange('semester', semesterId)
    },
    async clearSemesterCourses(semesterId) {
      const { removed } = await requestJson<{ removed: number }>(
        `/api/v1/semesters/${semesterId}/clear-courses`,
        { method: 'POST' },
      )
      emitChange('course', semesterId)
      return removed
    },

    async batchReplaceCourses(semesterId, drafts) {
      const res = await requestJson<ReturnType<ScheduleWebApi['batchReplaceCourses']> extends Promise<infer R> ? R : never>(
        `/api/v1/semesters/${semesterId}/courses/batch-replace`,
        {
          method: 'POST',
          body: JSON.stringify({ drafts }),
        },
      )
      emitChange('course', semesterId)
      return res
    },

    getActiveWeek: (week, todayIso) =>
      requestJson(`/api/v1/schedule/active-week${buildQuery({ week, todayIso })}`),
    getTodaySchedule: (todayIso, nowHm) =>
      requestJson(`/api/v1/schedule/today${buildQuery({ todayIso, nowHm })}`),
    getWidgetSchedule: async () => ({
      kind: 'no_semester',
      dateText: '',
      weekText: '',
      message: 'Web 端不启用桌面挂件',
    }),

    listSemesterCourses: (semesterId) => requestJson(`/api/v1/semesters/${semesterId}/courses`),
    async createCourse(semesterId, draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['createCourse']> extends Promise<infer R> ? R : never>(
        `/api/v1/semesters/${semesterId}/courses`,
        {
          method: 'POST',
          body: JSON.stringify({ draft }),
        },
      )
      emitChange('course', semesterId)
      return res
    },
    async updateCourse(arrangementId, draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['updateCourse']> extends Promise<infer R> ? R : never>(
        `/api/v1/courses/${arrangementId}`,
        {
          method: 'PUT',
          body: JSON.stringify({ draft }),
        },
      )
      emitChange('course', res.semesterId)
      return res
    },
    async deleteCourse(arrangementId) {
      await requestJson(`/api/v1/courses/${arrangementId}`, { method: 'DELETE' })
      emitChange('course', null)
    },
    checkCourseConflicts: (semesterId, draft, excludingArrangementId) =>
      requestJson(`/api/v1/semesters/${semesterId}/courses/check-conflicts`, {
        method: 'POST',
        body: JSON.stringify({ draft, excludingArrangementId }),
      }),

    listOverrides: (semesterId) => requestJson(`/api/v1/semesters/${semesterId}/overrides`),
    async createOverride(draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['createOverride']> extends Promise<infer R> ? R : never>(
        '/api/v1/overrides',
        {
          method: 'POST',
          body: JSON.stringify(draft),
        },
      )
      emitChange('override', draft.semesterId)
      return res
    },
    async deleteOverride(overrideId) {
      await requestJson(`/api/v1/overrides/${overrideId}`, { method: 'DELETE' })
      emitChange('override', null)
    },

    listCourseNotes: (semesterId) => requestJson(`/api/v1/semesters/${semesterId}/notes`),
    async saveCourseNote(semesterId, courseName, noteText, customColorIndex) {
      const res = await requestJson<ReturnType<ScheduleWebApi['saveCourseNote']> extends Promise<infer R> ? R : never>(
        `/api/v1/semesters/${semesterId}/notes`,
        {
          method: 'PUT',
          body: JSON.stringify({ courseName, noteText, customColorIndex }),
        },
      )
      emitChange('note', semesterId)
      return res
    },

    listCourseTasks: (semesterId, unfinishedOnly = false) =>
      requestJson(`/api/v1/semesters/${semesterId}/course-tasks${buildQuery({ unfinishedOnly })}`),
    async createCourseTask(draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['createCourseTask']> extends Promise<infer R> ? R : never>(
        '/api/v1/course-tasks',
        {
          method: 'POST',
          body: JSON.stringify(draft),
        },
      )
      emitChange('task', null)
      return res
    },
    async toggleCourseTask(taskId, isCompleted) {
      await requestJson(`/api/v1/course-tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isCompleted }),
      })
      emitChange('task', null)
    },
    async deleteCourseTask(taskId) {
      await requestJson(`/api/v1/course-tasks/${taskId}`, { method: 'DELETE' })
      emitChange('task', null)
    },

    listCampusTasks: (semesterId) => requestJson(`/api/v1/semesters/${semesterId}/campus-tasks`),
    async createCampusTask(draft) {
      const res = await requestJson<ReturnType<ScheduleWebApi['createCampusTask']> extends Promise<infer R> ? R : never>(
        '/api/v1/campus-tasks',
        {
          method: 'POST',
          body: JSON.stringify(draft),
        },
      )
      emitChange('task', draft.semesterId)
      return res
    },
    async toggleCampusTask(taskId, isCompleted) {
      await requestJson(`/api/v1/campus-tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isCompleted }),
      })
      emitChange('task', null)
    },
    async deleteCampusTask(taskId) {
      await requestJson(`/api/v1/campus-tasks/${taskId}`, { method: 'DELETE' })
      emitChange('task', null)
    },

    async exportSemesterBackupJson(semesterId) {
      const { json } = await requestJson<{ json: string }>(`/api/v1/semesters/${semesterId}/backup`)
      return json
    },
    async importSemesterBackupJson(rawJson, activate = true) {
      const res = await requestJson<ReturnType<ScheduleWebApi['importSemesterBackupJson']> extends Promise<infer R> ? R : never>(
        '/api/v1/backup/import',
        {
          method: 'POST',
          body: JSON.stringify({ rawJson, activate }),
        },
      )
      emitChange('import', res.semester.id)
      return res
    },

    openZhengfangLoginWindow: async () => {
      throw new Error('网页版不支持内置教务登录窗口，请使用全校班级课表导入或粘贴正方 JSON')
    },
    closeZhengfangLoginWindow: async () => undefined,
    readZhengfangFromWindow: async () => {
      throw new Error('网页版不支持内置教务登录窗口')
    },
    prepareZhengfangFromJson: (semesterId, rawJson, term) =>
      requestJson('/api/v1/import/zhengfang-json', {
        method: 'POST',
        body: JSON.stringify({ semesterId, rawJson, term }),
      }),
    async commitImportPreview(previewId) {
      const res = await requestJson<ReturnType<ScheduleWebApi['commitImportPreview']> extends Promise<infer R> ? R : never>(
        `/api/v1/import/previews/${encodeURIComponent(previewId)}/commit`,
        { method: 'POST' },
      )
      emitChange('import', res.semesterId)
      return res
    },
    async discardImportPreview(previewId) {
      await requestJson(`/api/v1/import/previews/${encodeURIComponent(previewId)}`, {
        method: 'DELETE',
      })
    },

    getCampusSnapshot: () => requestJson('/api/v1/campus/snapshot'),
    importCampusSnapshotJson: (rawJson) =>
      requestJson('/api/v1/campus/snapshot', {
        method: 'POST',
        body: JSON.stringify({ rawJson }),
      }),
    async pickAndImportCampusSnapshot(): Promise<CampusSnapshot | null> {
      const picked = await pickLocalTextFile('.json,application/json')
      if (!picked) return null
      return requestJson<CampusSnapshot>('/api/v1/campus/snapshot', {
        method: 'POST',
        body: JSON.stringify({ rawJson: picked.text }),
      })
    },
    async clearCampusSnapshot() {
      await requestJson('/api/v1/campus/snapshot', { method: 'DELETE' })
    },
    async generateSemesterIcs(semesterId, reminderMinutes = 15) {
      const { ics } = await requestJson<{ ics: string }>(
        `/api/v1/semesters/${semesterId}/ics${buildQuery({ reminderMinutes })}`,
      )
      return ics
    },

    async pickClassJsonlFile(): Promise<ClassArchiveLoadInfo | null> {
      const picked = await pickLocalTextFile('.jsonl,.json,.txt')
      if (!picked) return null
      return requestJson<ClassArchiveLoadInfo>('/api/v1/campus/class-archive', {
        method: 'POST',
        body: JSON.stringify({ rawText: picked.text, sourceName: picked.name }),
      })
    },
    getClassJsonlInfo: (termKey) =>
      requestJson(`/api/v1/campus/class-archive/info${buildQuery({ termKey })}`),
    searchClassJsonl: (options) => {
      const { termKey, ...rest } = options ?? {}
      return requestJson(`/api/v1/campus/class-archive/search${buildQuery({ ...rest, termKey })}`)
    },
    prepareClassJsonlPreview: (semesterId, classKey, termKey) =>
      requestJson('/api/v1/import/class-jsonl', {
        method: 'POST',
        body: JSON.stringify({ semesterId, classKey, termKey }),
      }),
    getSchoolClassSchedule: (classKey, termKey) =>
      requestJson(
        `/api/v1/campus/school-schedule/${encodeURIComponent(classKey)}${buildQuery({ termKey })}`,
      ),

    getRoomIndexOverview: (termKey) =>
      requestJson(`/api/v1/campus/rooms/overview${buildQuery({ termKey })}`),
    listIndexedRooms: (options) => {
      const { termKey, ...rest } = options ?? {}
      return requestJson(`/api/v1/campus/rooms${buildQuery({ ...rest, termKey })}`)
    },
    getRoomScheduleDetail: (roomName, termKey) =>
      requestJson(`/api/v1/campus/rooms/detail${buildQuery({ roomName, termKey })}`),

    getForecastSourceInfo: (termKey) =>
      requestJson(`/api/v1/campus/forecast/info${buildQuery({ termKey })}`),
    async pickForecastReferenceJsonlFile(): Promise<ForecastSourceInfo | null> {
      const picked = await pickLocalTextFile('.jsonl,.json,.txt')
      if (!picked) return null
      return requestJson<ForecastSourceInfo>('/api/v1/campus/forecast/reference', {
        method: 'POST',
        body: JSON.stringify({ rawText: picked.text, sourceName: picked.name }),
      })
    },
    clearForecastReferenceArchive: () =>
      requestJson('/api/v1/campus/forecast/reference', { method: 'DELETE' }),
    getForecastOptions: (termKey) =>
      requestJson(`/api/v1/campus/forecast/options${buildQuery({ termKey })}`),
    computeForecastSchedule: (params) =>
      requestJson('/api/v1/campus/forecast/compute', {
        method: 'POST',
        body: JSON.stringify(params),
      }),

    listCampusTerms: () => requestJson<ClassArchiveTermsOverview>('/api/v1/campus/terms'),
    getForecastTermTargets: (horizonSemesters) =>
      requestJson<ForecastTermTarget[]>(
        `/api/v1/campus/forecast/targets${buildQuery({ horizon: horizonSemesters })}`,
      ),

    getDesktopPreferences: () => requestJson('/api/v1/preferences'),
    updateDesktopPreferences: (patch) =>
      requestJson('/api/v1/preferences', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    toggleDesktopWidget: async () => ({ visible: false }),

    getWebDavConfig: () => requestJson('/api/v1/webdav/config'),
    saveWebDavConfig: (config) =>
      requestJson('/api/v1/webdav/config', {
        method: 'PUT',
        body: JSON.stringify(config),
      }),
    testWebDavConnection: (config) =>
      requestJson('/api/v1/webdav/test', {
        method: 'POST',
        body: JSON.stringify(config ?? {}),
      }),
    listWebDavBackups: () => requestJson('/api/v1/webdav/backups'),
    backupSemesterToWebDav: (semesterId) =>
      requestJson('/api/v1/webdav/backups', {
        method: 'POST',
        body: JSON.stringify({ semesterId }),
      }),
    async restoreWebDavBackup(fileName) {
      const res = await requestJson<ReturnType<ScheduleWebApi['restoreWebDavBackup']> extends Promise<infer R> ? R : never>(
        '/api/v1/webdav/restore',
        {
          method: 'POST',
          body: JSON.stringify({ fileName }),
        },
      )
      emitChange('import', res.semester.id)
      return res
    },
    async deleteWebDavBackup(fileName) {
      await requestJson(`/api/v1/webdav/backups/${encodeURIComponent(fileName)}`, {
        method: 'DELETE',
      })
    },
  }

  return api
}
