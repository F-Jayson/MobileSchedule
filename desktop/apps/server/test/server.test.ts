import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FJNU_DEFAULT_SECTION_TIMES } from '@fjnu-schedule/core'
import { createScheduleServer, type ScheduleServerContext } from '../src/app.js'
import {
  normalizeCanonicalIssuer,
  resolveAuthCookieNames,
  sanitizeReturnPath,
  type OidcProviderAdapter,
} from '../src/auth/oidcRouter.js'
import { loadServerConfig } from '../src/config.js'

const SAMPLE_CLASS_JSONL = JSON.stringify({
  class_id: '2024SE01',
  class_name: '2024级软件工程1班',
  grade_id: '2024',
  college_name: '计算机与网络空间安全学院',
  major_name: '软件工程',
  campus: '旗山校区',
  course_count: 1,
  courses: [
    {
      title: '数据结构与算法',
      teacher: '张教授',
      place: '笃行1-201',
      weekday: 1,
      sessions: '1-2节',
      weeks: '1-16周',
    },
  ],
})

const SAMPLE_SNAPSHOT_JSON = JSON.stringify({
  formatVersion: 1,
  academicYear: '2026-2027',
  term: 1,
  verifiedWeeks: [1, 2, 3],
  verifiedSections: [1, 2, 3, 4],
  rooms: [
    {
      id: 'dx1-201',
      name: '笃行1-201',
      campus: '旗山校区',
      building: '笃行1',
    },
    {
      id: 'dx1-202',
      name: '笃行1-202',
      campus: '旗山校区',
      building: '笃行1',
    },
  ],
  occupancy: {
    'dx1-201': '1:1:1,1:1:2',
    'dx1-202': '',
  },
})

/** Windows 上刚写完的临时目录可能被系统扫描短暂占用，删除时带重试 */
async function removeDirWithRetry(dir: string, attempts = 5): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (err) {
      if (i === attempts - 1) throw err
      await new Promise((resolve) => setTimeout(resolve, 60 * (i + 1)))
    }
  }
}

class CookieJar {
  private readonly cookies = new Map<string, string>()

  capture(res: Response): void {
    const setCookies =
      typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    for (const raw of setCookies) {
      const pair = raw.split(';')[0]
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      if (!value || /max-age=0/i.test(raw) || /expires=Thu, 01 Jan 1970/i.test(raw)) {
        this.cookies.delete(name)
      } else {
        this.cookies.set(name, value)
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }
}

async function fetchWithJar(
  baseUrl: string,
  jar: CookieJar,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const cookieHeader = jar.header()
  const res = await fetch(`${baseUrl}${path}`, {
    redirect: 'manual',
    ...init,
    headers: {
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(init.headers ?? {}),
    },
  })
  jar.capture(res)
  return res
}

describe('Schedule Fullstack Server', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      await fn?.()
    }
  })

  it('sanitizes OIDC returnTo paths against open redirects', () => {
    const origin = new URL('https://schedule.fjayson.com')
    expect(sanitizeReturnPath('/?tab=tasks', origin)).toBe('/?tab=tasks')
    expect(sanitizeReturnPath('//evil.com/phish', origin)).toBe('/')
    expect(sanitizeReturnPath('https://evil.com', origin)).toBe('/')
    expect(sanitizeReturnPath('/api/auth/oidc/callback', origin)).toBe('/')
    expect(sanitizeReturnPath('/\\evil.com', origin)).toBe('/')
  })

  it('forces devAuthEnabled=false in production even when DEV_AUTH_ENABLED=true', () => {
    const prodConfig = loadServerConfig({
      NODE_ENV: 'production',
      DEV_AUTH_ENABLED: 'true',
      CLIENT_ORIGIN: 'https://schedule.fjayson.com',
    })
    expect(prodConfig.devAuthEnabled).toBe(false)
  })

  it('completes OIDC PKCE login, enforces multi-user isolation, RBAC campus upload, and class import', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-server-test-'))
    let nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-admin-1',
      nickname: '站长 Jayson',
      email: 'admin@fjayson.com',
      emailVerified: true,
    }

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        expect(callbackUrl.searchParams.get('code')).toBe('auth-code-ok')
        return { ...nextIdentity }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_ADMIN_EMAILS: 'admin@fjayson.com',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx: ScheduleServerContext = await createScheduleServer(config, {
      oidcAdapter: fakeOidc,
    })

    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      rmSync(dataDir, { recursive: true, force: true })
    })

    // 1. Health check & unauthenticated guard
    const healthRes = await fetch(`${baseUrl}/api/health`)
    expect(healthRes.status).toBe(200)
    const health = (await healthRes.json()) as Record<string, unknown>
    expect(health.ok).toBe(true)
    // 健康检查只回存活信息，不再泄露认证与线路等部署细节
    expect(health.oidcConfigured).toBeUndefined()
    expect(health.primaryOrigin).toBeUndefined()
    // 也不再覆盖全局 CORS 白名单
    expect(healthRes.headers.get('access-control-allow-origin')).not.toBe('*')
    // CSP 作为 XSS 的第二道防线
    expect(healthRes.headers.get('content-security-policy')).toContain("default-src 'self'")

    const unauthSemesters = await fetch(`${baseUrl}/api/v1/semesters`)
    expect(unauthSemesters.status).toBe(401)

    // Helper: execute OIDC login flow for a jar
    async function loginViaOidc(jar: CookieJar, returnTo = '/?tab=schedule') {
      const startRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`,
      )
      expect(startRes.status).toBe(303)
      const location = startRes.headers.get('location')
      expect(location).toContain('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
      const state = new URL(location!).searchParams.get('state')!
      expect(state.length).toBeGreaterThan(10)

      const cbRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
      )
      expect(cbRes.status).toBe(303)
      expect(cbRes.headers.get('location')).toBe(returnTo)

      // Callback must reject replay
      const replayRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
      )
      expect(replayRes.status).toBe(303)
      expect(replayRes.headers.get('location')).toBe('/?authError=expired')
    }

    // 2. Admin logs in via OIDC & uploads shared campus datasets
    const adminJar = new CookieJar()
    await loginViaOidc(adminJar)

    const adminMe = (await (await fetchWithJar(baseUrl, adminJar, '/api/auth/me')).json()) as {
      authenticated: boolean
      user: { role: string; nickname: string; email: string }
    }
    expect(adminMe.authenticated).toBe(true)
    expect(adminMe.user.role).toBe('admin')
    expect(adminMe.user.email).toBe('admin@fjayson.com')

    const uploadClassRes = await fetchWithJar(baseUrl, adminJar, '/api/v1/campus/class-archive', {
      method: 'POST',
      body: JSON.stringify({
        rawText: SAMPLE_CLASS_JSONL,
        sourceName: 'timetables-2026-1.jsonl',
      }),
    })
    expect(uploadClassRes.status).toBe(200)

    const uploadSnapRes = await fetchWithJar(baseUrl, adminJar, '/api/v1/campus/snapshot', {
      method: 'POST',
      body: JSON.stringify({ rawJson: SAMPLE_SNAPSHOT_JSON }),
    })
    expect(uploadSnapRes.status).toBe(200)

    // 3. Guest (unauthenticated) can read shared public campus archive & snapshot
    const guestArchive = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/info`)
    ).json()) as { totalClasses: number; sourceName: string }
    expect(guestArchive.totalClasses).toBe(1)
    expect(guestArchive.sourceName).toBe('timetables-2026-1.jsonl')

    const guestSearch = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/search?keyword=${encodeURIComponent('软件工程')}`)
    ).json()) as Array<{ key: string; className: string }>
    expect(guestSearch).toHaveLength(1)
    const classKey = guestSearch[0].key

    // 4. Admin creates a private semester & course
    const adminSemRes = await fetchWithJar(baseUrl, adminJar, '/api/v1/semesters', {
      method: 'POST',
      body: JSON.stringify({
        draft: {
          displayName: '站长私密学期',
          firstWeekMonday: '2026-09-07',
          totalWeeks: 20,
          totalSections: 12,
          sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
        },
        activate: true,
      }),
    })
    expect(adminSemRes.status).toBe(201)

    // 5. Regular student logs in via OIDC — strictly isolated from Admin's semesters & blocked from admin uploads
    nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-student-2',
      nickname: '师大同学',
      email: 'student@fjnu.edu.cn',
      emailVerified: true,
    }
    const studentJar = new CookieJar()
    await loginViaOidc(studentJar, '/?tab=import')

    const studentMe = (await (await fetchWithJar(baseUrl, studentJar, '/api/auth/me')).json()) as {
      authenticated: boolean
      user: { role: string }
    }
    expect(studentMe.authenticated).toBe(true)
    expect(studentMe.user.role).toBe('user')

    // Tenant isolation check
    const studentSemesters = (await (
      await fetchWithJar(baseUrl, studentJar, '/api/v1/semesters')
    ).json()) as unknown[]
    expect(studentSemesters).toHaveLength(0)

    // Admin RBAC check
    const forbiddenUpload = await fetchWithJar(baseUrl, studentJar, '/api/v1/campus/snapshot', {
      method: 'DELETE',
    })
    expect(forbiddenUpload.status).toBe(403)

    // Student creates own semester and imports class from shared campus archive
    const studentSem = (await (
      await fetchWithJar(baseUrl, studentJar, '/api/v1/semesters', {
        method: 'POST',
        body: JSON.stringify({
          draft: {
            displayName: '2026-2027 学年第 1 学期',
            firstWeekMonday: '2026-09-07',
            totalWeeks: 20,
            totalSections: 12,
            sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
          },
          activate: true,
        }),
      })
    ).json()) as { id: number }

    const preview = (await (
      await fetchWithJar(baseUrl, studentJar, '/api/v1/import/class-jsonl', {
        method: 'POST',
        body: JSON.stringify({ semesterId: studentSem.id, classKey }),
      })
    ).json()) as { previewId: string; candidateCount: number }
    expect(preview.candidateCount).toBe(1)

    const commitRes = (await (
      await fetchWithJar(
        baseUrl,
        studentJar,
        `/api/v1/import/previews/${encodeURIComponent(preview.previewId)}/commit`,
        { method: 'POST' },
      )
    ).json()) as { savedCount: number }
    expect(commitRes.savedCount).toBe(1)

    const activeWeek = (await (
      await fetchWithJar(baseUrl, studentJar, '/api/v1/schedule/active-week?week=1&todayIso=2026-09-07')
    ).json()) as { schedule: { arrangements: Array<{ name: string }> } }
    expect(activeWeek.schedule.arrangements).toHaveLength(1)
    expect(activeWeek.schedule.arrangements[0].name).toBe('数据结构与算法')

    const icsPayload = (await (
      await fetchWithJar(baseUrl, studentJar, `/api/v1/semesters/${studentSem.id}/ics`)
    ).json()) as { ics: string }
    expect(icsPayload.ics).toContain('BEGIN:VCALENDAR')
    expect(icsPayload.ics).toContain('数据结构与算法')

    // 6. Logout revokes session
    const logoutRes = await fetchWithJar(baseUrl, studentJar, '/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ global: false }),
    })
    expect(logoutRes.status).toBe(200)

    const afterLogout = await fetchWithJar(baseUrl, studentJar, '/api/v1/semesters')
    expect(afterLogout.status).toBe(401)
  })

  it('exposes admin campus dataset management with audit logs and a public publish manifest', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-admin-campus-test-'))
    let nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-admin-campus',
      nickname: '校园数据管理员',
      email: 'campus-admin@fjayson.com',
      emailVerified: true,
    }

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return { ...nextIdentity }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_ADMIN_EMAILS: 'campus-admin@fjayson.com',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      rmSync(dataDir, { recursive: true, force: true })
    })

    async function loginViaOidc(jar: CookieJar): Promise<void> {
      const startRes = await fetchWithJar(baseUrl, jar, '/api/auth/oidc/start?returnTo=/')
      expect(startRes.status).toBe(303)
      const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!
      const cbRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
      )
      expect(cbRes.status).toBe(303)
    }

    // ---- 1. 公开清单：未登录即可访问，初始为空状态 ----
    const guestManifestRes = await fetch(`${baseUrl}/api/v1/campus/manifest`)
    expect(guestManifestRes.status).toBe(200)
    const guestManifest = (await guestManifestRes.json()) as {
      updatedAt: number
      classArchive: unknown | null
      snapshot: { loaded: boolean; roomCount: number }
      forecastReference: { loaded: boolean; sourceMode: string; availableGrades: number[] }
    }
    expect(guestManifest.classArchive).toBeNull()
    expect(guestManifest.snapshot.loaded).toBe(false)
    expect(guestManifest.snapshot.roomCount).toBe(0)
    expect(guestManifest.forecastReference.loaded).toBe(false)
    expect(guestManifest.forecastReference.sourceMode).toBe('none')
    expect(JSON.stringify(guestManifest)).not.toContain(dataDir)

    // ---- 2. RBAC：访客 401，普通用户 403 ----
    const guestStatus = await fetch(`${baseUrl}/api/v1/admin/campus/status`)
    expect(guestStatus.status).toBe(401)

    nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-plain-student',
      nickname: '普通同学',
      email: 'plain@fjnu.edu.cn',
      emailVerified: true,
    }
    const studentJar = new CookieJar()
    await loginViaOidc(studentJar)
    const studentStatus = await fetchWithJar(baseUrl, studentJar, '/api/v1/admin/campus/status')
    expect(studentStatus.status).toBe(403)
    const studentAudit = await fetchWithJar(baseUrl, studentJar, '/api/v1/admin/campus/audit-logs')
    expect(studentAudit.status).toBe(403)

    // ---- 3. 管理员登录后上传三类数据集 ----
    nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-admin-campus',
      nickname: '校园数据管理员',
      email: 'campus-admin@fjayson.com',
      emailVerified: true,
    }
    const adminJar = new CookieJar()
    await loginViaOidc(adminJar)

    const emptyStatus = (await (
      await fetchWithJar(baseUrl, adminJar, '/api/v1/admin/campus/status')
    ).json()) as {
      classArchive: unknown | null
      roomIndex: { loaded: boolean; totalRooms: number }
      snapshot: { loaded: boolean }
      forecastReference: { loaded: boolean; sourceMode: string }
      auditLogs: unknown[]
    }
    expect(emptyStatus.classArchive).toBeNull()
    expect(emptyStatus.roomIndex.loaded).toBe(false)
    expect(emptyStatus.snapshot.loaded).toBe(false)
    expect(emptyStatus.forecastReference.loaded).toBe(false)
    expect(emptyStatus.auditLogs).toHaveLength(0)

    const uploadArchiveRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/class-archive',
      {
        method: 'POST',
        body: JSON.stringify({
          rawText: SAMPLE_CLASS_JSONL,
          sourceName: 'timetables-2026-1.jsonl',
        }),
      },
    )
    expect(uploadArchiveRes.status).toBe(200)
    const afterArchive = (await uploadArchiveRes.json()) as {
      classArchive: { totalClasses: number; classesWithCourses: number; sourceName: string; filePath: string }
      roomIndex: { loaded: boolean; totalRooms: number; buildings: string[]; sourceFilePath: string | null }
      forecastReference: { loaded: boolean; sourceMode: string }
      auditLogs: Array<{ action: string; datasetType: string; summary: string; sourceName: string | null }>
    }
    expect(afterArchive.classArchive.totalClasses).toBe(1)
    expect(afterArchive.classArchive.classesWithCourses).toBe(1)
    expect(afterArchive.classArchive.sourceName).toBe('timetables-2026-1.jsonl')
    // 全校课表与教室反建索引同步更新
    expect(afterArchive.roomIndex.loaded).toBe(true)
    expect(afterArchive.roomIndex.totalRooms).toBe(1)
    expect(afterArchive.roomIndex.buildings).toContain('笃行')
    // 复用主档案作为前瞻数据源
    expect(afterArchive.forecastReference.loaded).toBe(true)
    expect(afterArchive.forecastReference.sourceMode).toBe('main_archive')
    // 路径脱敏
    expect(JSON.stringify(afterArchive)).not.toContain(dataDir)
    expect(afterArchive.auditLogs).toHaveLength(1)
    expect(afterArchive.auditLogs[0].action).toBe('upload')
    expect(afterArchive.auditLogs[0].datasetType).toBe('class_archive')
    expect(afterArchive.auditLogs[0].summary).toContain('1 个班级')
    expect(afterArchive.auditLogs[0].summary).toContain('反建教室 1 间')

    const uploadSnapshotRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/snapshot',
      {
        method: 'POST',
        body: JSON.stringify({ rawJson: SAMPLE_SNAPSHOT_JSON, sourceName: 'campus-snapshot.json' }),
      },
    )
    expect(uploadSnapshotRes.status).toBe(200)
    const afterSnapshot = (await uploadSnapshotRes.json()) as {
      snapshot: {
        loaded: boolean
        academicYear: string
        term: number
        roomCount: number
        digest: string | null
      }
      auditLogs: Array<{ action: string; datasetType: string; summary: string }>
    }
    expect(afterSnapshot.snapshot.loaded).toBe(true)
    expect(afterSnapshot.snapshot.academicYear).toBe('2026-2027')
    expect(afterSnapshot.snapshot.term).toBe(1)
    expect(afterSnapshot.snapshot.roomCount).toBe(2)
    expect(afterSnapshot.snapshot.digest).toMatch(/^[a-f0-9]{16}$/)
    expect(afterSnapshot.auditLogs[0].datasetType).toBe('campus_snapshot')
    expect(afterSnapshot.auditLogs[0].summary).toContain('2 间教室')

    const uploadForecastRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/forecast-reference',
      {
        method: 'POST',
        body: JSON.stringify({
          rawText: SAMPLE_CLASS_JSONL,
          sourceName: 'timetables-2025-2.jsonl',
        }),
      },
    )
    expect(uploadForecastRes.status).toBe(200)
    const afterForecast = (await uploadForecastRes.json()) as {
      forecastReference: { loaded: boolean; isCustomReference: boolean; sourceMode: string; sourceName: string }
      auditLogs: Array<{ datasetType: string; sourceName: string | null }>
    }
    expect(afterForecast.forecastReference.loaded).toBe(true)
    expect(afterForecast.forecastReference.isCustomReference).toBe(true)
    expect(afterForecast.forecastReference.sourceMode).toBe('custom_reference')
    expect(afterForecast.forecastReference.sourceName).toBe('timetables-2025-2.jsonl')
    expect(afterForecast.auditLogs[0].datasetType).toBe('forecast_reference')
    expect(afterForecast.auditLogs[0].sourceName).toBe('timetables-2025-2.jsonl')

    // ---- 4. 公开清单反映当前发布状态（无需登录） ----
    const publishedManifest = (await (
      await fetch(`${baseUrl}/api/v1/campus/manifest`)
    ).json()) as {
      updatedAt: number
      classArchive: {
        loaded: boolean
        sourceName: string | null
        totalClasses: number
        classesWithCourses: number
        collegeCount: number
        totalRooms: number
        totalBuildings: number
      } | null
      snapshot: { loaded: boolean; roomCount: number }
      forecastReference: { loaded: boolean; sourceMode: string; availableGrades: number[] }
    }
    expect(publishedManifest.updatedAt).toBeGreaterThan(0)
    expect(publishedManifest.classArchive).not.toBeNull()
    expect(publishedManifest.classArchive!.loaded).toBe(true)
    expect(publishedManifest.classArchive!.sourceName).toBe('timetables-2026-1.jsonl')
    expect(publishedManifest.classArchive!.totalClasses).toBe(1)
    expect(publishedManifest.classArchive!.classesWithCourses).toBe(1)
    expect(publishedManifest.classArchive!.collegeCount).toBe(1)
    expect(publishedManifest.classArchive!.totalRooms).toBe(1)
    expect(publishedManifest.classArchive!.totalBuildings).toBe(1)
    expect(publishedManifest.snapshot.loaded).toBe(true)
    expect(publishedManifest.snapshot.roomCount).toBe(2)
    expect(publishedManifest.forecastReference.sourceMode).toBe('custom_reference')
    expect(publishedManifest.forecastReference.availableGrades).toEqual([2024])
    expect(JSON.stringify(publishedManifest)).not.toContain(dataDir)

    // ---- 5. 审计日志查询（倒序 + limit 边界） ----
    const auditLogsRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/audit-logs?limit=2',
    )
    expect(auditLogsRes.status).toBe(200)
    const auditLogs = (await auditLogsRes.json()) as Array<{
      id: number
      operatorNickname: string
      action: string
      datasetType: string
      createdAt: number
    }>
    expect(auditLogs).toHaveLength(2)
    expect(auditLogs[0].datasetType).toBe('forecast_reference')
    expect(auditLogs[1].datasetType).toBe('campus_snapshot')
    expect(auditLogs[0].operatorNickname).toBe('校园数据管理员')
    expect(auditLogs[0].createdAt).toBeGreaterThanOrEqual(auditLogs[1].createdAt)

    const invalidLimit = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/audit-logs?limit=500',
    )
    expect(invalidLimit.status).toBe(400)

    // ---- 6. 逐项清除并确认全校课表 / 教室反建索引同步清空 ----
    const clearForecastRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/forecast-reference',
      { method: 'DELETE' },
    )
    expect(clearForecastRes.status).toBe(200)
    const afterClearForecast = (await clearForecastRes.json()) as {
      forecastReference: { loaded: boolean; isCustomReference: boolean; sourceMode: string }
      classArchive: { totalClasses: number }
      auditLogs: Array<{ action: string; datasetType: string }>
    }
    // 清除独立参考档案后回落到复用主档案
    expect(afterClearForecast.forecastReference.isCustomReference).toBe(false)
    expect(afterClearForecast.forecastReference.sourceMode).toBe('main_archive')
    expect(afterClearForecast.classArchive.totalClasses).toBe(1)
    expect(afterClearForecast.auditLogs[0].action).toBe('clear')
    expect(afterClearForecast.auditLogs[0].datasetType).toBe('forecast_reference')

    const clearSnapshotRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/snapshot',
      { method: 'DELETE' },
    )
    expect(clearSnapshotRes.status).toBe(200)
    const afterClearSnapshot = (await clearSnapshotRes.json()) as {
      snapshot: { loaded: boolean; roomCount: number }
    }
    expect(afterClearSnapshot.snapshot.loaded).toBe(false)
    expect(afterClearSnapshot.snapshot.roomCount).toBe(0)

    const clearArchiveRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/class-archive',
      { method: 'DELETE' },
    )
    expect(clearArchiveRes.status).toBe(200)
    const afterClearArchive = (await clearArchiveRes.json()) as {
      classArchive: unknown | null
      roomIndex: { loaded: boolean; totalRooms: number; buildings: string[] }
      forecastReference: { loaded: boolean; sourceMode: string }
      snapshot: { loaded: boolean }
      auditLogs: Array<{ action: string; datasetType: string; summary: string }>
    }
    expect(afterClearArchive.classArchive).toBeNull()
    expect(afterClearArchive.roomIndex.loaded).toBe(false)
    expect(afterClearArchive.roomIndex.totalRooms).toBe(0)
    expect(afterClearArchive.roomIndex.buildings).toHaveLength(0)
    expect(afterClearArchive.forecastReference.loaded).toBe(false)
    expect(afterClearArchive.forecastReference.sourceMode).toBe('none')
    expect(afterClearArchive.snapshot.loaded).toBe(false)
    expect(afterClearArchive.auditLogs[0].action).toBe('clear')
    expect(afterClearArchive.auditLogs[0].datasetType).toBe('class_archive')

    // 公开查询接口同步反映已清空
    const clearedRooms = (await (
      await fetch(`${baseUrl}/api/v1/campus/rooms/overview`)
    ).json()) as { loaded: boolean; totalRooms: number }
    expect(clearedRooms.loaded).toBe(false)
    expect(clearedRooms.totalRooms).toBe(0)
    const clearedInfo = await fetch(`${baseUrl}/api/v1/campus/class-archive/info`)
    expect(await clearedInfo.json()).toBeNull()

    const clearedManifest = (await (
      await fetch(`${baseUrl}/api/v1/campus/manifest`)
    ).json()) as {
      classArchive: unknown | null
      snapshot: { loaded: boolean }
      forecastReference: { loaded: boolean; sourceMode: string }
    }
    expect(clearedManifest.classArchive).toBeNull()
    expect(clearedManifest.snapshot.loaded).toBe(false)
    expect(clearedManifest.forecastReference.loaded).toBe(false)
    expect(clearedManifest.forecastReference.sourceMode).toBe('none')

    // 全部审计记录共 6 条（3 次上传 + 3 次清除），倒序返回
    const finalAuditLogs = (await (
      await fetchWithJar(baseUrl, adminJar, '/api/v1/admin/campus/audit-logs')
    ).json()) as Array<{ id: number; action: string; datasetType: string; createdAt: number }>
    expect(finalAuditLogs).toHaveLength(6)
    expect(finalAuditLogs.filter((l) => l.action === 'upload')).toHaveLength(3)
    expect(finalAuditLogs.filter((l) => l.action === 'clear')).toHaveLength(3)
    const ids = finalAuditLogs.map((l) => l.id)
    expect(ids).toEqual([...ids].sort((a, b) => b - a))
  })

  it('supports mobile OIDC PKCE broker login and automatic Android <-> Web bidirectional cloud sync', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-mobile-sync-test-'))
    const identity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-sync-student',
      nickname: '同账号同学',
      email: 'sync@fjayson.com',
      emailVerified: true,
    }

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return { ...identity }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      rmSync(dataDir, { recursive: true, force: true })
    })

    // 1. Android initiates mobile OIDC PKCE login
    const codeVerifier = randomBytes(32).toString('base64url')
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const mobileBrowserJar = new CookieJar()

    const startRes = await fetchWithJar(
      baseUrl,
      mobileBrowserJar,
      `/api/auth/oidc/start?mode=mobile&code_challenge=${encodeURIComponent(codeChallenge)}`,
    )
    expect(startRes.status).toBe(303)
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!

    const cbRes = await fetchWithJar(
      baseUrl,
      mobileBrowserJar,
      `/api/auth/oidc/callback?code=ok&state=${encodeURIComponent(state)}`,
    )
    expect(cbRes.status).toBe(200)
    const html = await cbRes.text()
    const match = /mobileschedule:\/\/auth\/callback\?ticket=([a-zA-Z0-9_-]+)/.exec(html)
    expect(match).not.toBeNull()
    const ticket = match![1]

    // Wrong verifier must fail
    const badExchange = await fetch(`${baseUrl}/api/auth/mobile/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, codeVerifier: randomBytes(32).toString('base64url') }),
    })
    expect(badExchange.status).toBe(401)

    // Correct verifier succeeds & returns Bearer token
    const exchangeRes = await fetch(`${baseUrl}/api/auth/mobile/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, codeVerifier }),
    })
    expect(exchangeRes.status).toBe(200)
    const loginPayload = (await exchangeRes.json()) as { token: string; user: { subject: string } }
    expect(loginPayload.user.subject).toBe('sub-sync-student')
    const bearer = loginPayload.token

    // Ticket cannot be reused
    const replayExchange = await fetch(`${baseUrl}/api/auth/mobile/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, codeVerifier }),
    })
    expect(replayExchange.status).toBe(401)

    // 2. Android pushes schedule imported from Zhengfang JWXT
    const pushRes = await fetch(`${baseUrl}/api/v1/sync/snapshot`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        formatVersion: 1,
        updatedBy: 'android',
        semesters: [
          {
            displayName: '2026-2027 学年第 1 学期',
            isActive: true,
            firstWeekMonday: '2026-09-07',
            totalWeeks: 20,
            totalSections: 12,
            sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
            arrangements: [
              {
                name: '软件工程导论',
                teacher: '陈教授',
                location: '笃行3-105',
                dayOfWeek: 2,
                startSection: 3,
                endSection: 4,
                weeks: [1, 2, 3, 4],
                origin: {
                  type: 'SCHOOL_IMPORT',
                  schoolId: 'fjnu',
                  sourceId: 'fjnu-zhengfang-web',
                  sourceTermId: 'xnm=2026;xqm=3',
                  sourceEntryId: null,
                },
              },
            ],
            courseNotes: [{ courseName: '软件工程导论', noteText: '带笔记本电脑', customColorIndex: 3 }],
            overrides: [],
            courseTasks: [],
            campusTasks: [],
          },
        ],
      }),
    })
    expect(pushRes.status).toBe(200)
    const pushedMeta = (await pushRes.json()) as {
      revision: number
      updatedBy: string
      semesterCount: number
      totalCourses: number
    }
    expect(pushedMeta.revision).toBe(1)
    expect(pushedMeta.updatedBy).toBe('android')
    expect(pushedMeta.semesterCount).toBe(1)
    expect(pushedMeta.totalCourses).toBe(1)

    // 2.1 新用户云同步方向默认 MOBILE_TO_WEB（仅手机 → 网页）
    const defaultMeta = (await (
      await fetch(`${baseUrl}/api/v1/sync/meta`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { syncMode?: string; revision: number; totalCourses: number; contentHash: string }
    expect(defaultMeta.syncMode).toBe('MOBILE_TO_WEB')

    // 2.1.1 元数据走缓存：连续两次读取必须给出完全一致的摘要（revision/updatedAt/syncMode 未变）
    const cachedMeta = (await (
      await fetch(`${baseUrl}/api/v1/sync/meta`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { revision: number; totalCourses: number; contentHash: string }
    expect(cachedMeta.revision).toBe(defaultMeta.revision)
    expect(cachedMeta.totalCourses).toBe(defaultMeta.totalCourses)
    expect(cachedMeta.contentHash).toBe(defaultMeta.contentHash)

    // 2.2 切换到 WEB_TO_MOBILE 后 GET /sync/meta 持久化返回
    const toWebToMobileRes = await fetch(`${baseUrl}/api/v1/sync/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ syncMode: 'WEB_TO_MOBILE' }),
    })
    expect(toWebToMobileRes.status).toBe(200)
    expect(((await toWebToMobileRes.json()) as { syncMode?: string }).syncMode).toBe('WEB_TO_MOBILE')
    const webToMobileMeta = (await (
      await fetch(`${baseUrl}/api/v1/sync/meta`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { syncMode?: string }
    expect(webToMobileMeta.syncMode).toBe('WEB_TO_MOBILE')

    // 2.3 切换到 BIDIRECTIONAL 后同样持久化
    const toBidirectionalRes = await fetch(`${baseUrl}/api/v1/sync/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ syncMode: 'BIDIRECTIONAL' }),
    })
    expect(toBidirectionalRes.status).toBe(200)
    const bidirectionalMeta = (await (
      await fetch(`${baseUrl}/api/v1/sync/meta`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { syncMode?: string }
    expect(bidirectionalMeta.syncMode).toBe('BIDIRECTIONAL')

    // 2.4 非法 syncMode 被 zod 拒绝（400）
    const invalidModeRes = await fetch(`${baseUrl}/api/v1/sync/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ syncMode: 'NOT_A_MODE' }),
    })
    expect(invalidModeRes.status).toBe(400)

    // 恢复默认方向，避免影响后续双向同步断言
    const restoreModeRes = await fetch(`${baseUrl}/api/v1/sync/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ syncMode: 'MOBILE_TO_WEB' }),
    })
    expect(restoreModeRes.status).toBe(200)

    // 3. Same user logs in on Web and immediately sees Android's timetable
    const webJar = new CookieJar()
    const webStart = await fetchWithJar(baseUrl, webJar, '/api/auth/oidc/start?returnTo=/')
    const webState = new URL(webStart.headers.get('location')!).searchParams.get('state')!
    await fetchWithJar(baseUrl, webJar, `/api/auth/oidc/callback?code=ok&state=${encodeURIComponent(webState)}`)

    const webWeek = (await (
      await fetchWithJar(baseUrl, webJar, '/api/v1/schedule/active-week?week=1&todayIso=2026-09-07')
    ).json()) as {
      semester: { id: number; displayName: string }
      schedule: { arrangements: Array<{ name: string; location: string }> }
    }
    expect(webWeek.semester.displayName).toBe('2026-2027 学年第 1 学期')
    expect(webWeek.schedule.arrangements).toHaveLength(1)
    expect(webWeek.schedule.arrangements[0].name).toBe('软件工程导论')

    // 4. Web adds a course -> sync meta revision auto-bumps with updatedBy='web' -> Android pulls it
    const webAdd = await fetchWithJar(baseUrl, webJar, `/api/v1/semesters/${webWeek.semester.id}/courses`, {
      method: 'POST',
      body: JSON.stringify({
        draft: {
          name: '大学英语',
          teacher: '林老师',
          location: '知明1-202',
          dayOfWeek: 4,
          startSection: 1,
          endSection: 2,
          weeks: [1, 2, 3],
        },
      }),
    })
    expect(webAdd.status).toBe(201)

    const metaForAndroid = (await (
      await fetch(`${baseUrl}/api/v1/sync/meta`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { revision: number; updatedBy: string; totalCourses: number }
    expect(metaForAndroid.revision).toBeGreaterThan(pushedMeta.revision)
    expect(metaForAndroid.updatedBy).toBe('web')
    expect(metaForAndroid.totalCourses).toBe(2)

    const pulledByAndroid = (await (
      await fetch(`${baseUrl}/api/v1/sync/snapshot`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
    ).json()) as { semesters: Array<{ arrangements: Array<{ name: string }> }> }
    expect(pulledByAndroid.semesters[0].arrangements.map((c) => c.name).sort()).toEqual([
      '大学英语',
      '软件工程导论',
    ])

    // 5. Timed privacy share key (BUSY_ONLY hides course/teacher/location, maxUses=1 enforces cap, revoke works)
    const shareRes = await fetchWithJar(baseUrl, webJar, '/api/v1/share-keys', {
      method: 'POST',
      body: JSON.stringify({
        label: '同账号同学',
        ttlMinutes: 30,
        privacyMode: 'BUSY_ONLY',
        maxUses: 1,
      }),
    })
    expect(shareRes.status).toBe(201)
    const createdShare = (await shareRes.json()) as { id: number; key: string; privacyMode: string }
    expect(createdShare.key).toMatch(/^KB-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/)

    // Unauthenticated classmate redeems key (even lowercase without dashes)
    const redeemedRes = await fetch(`${baseUrl}/api/v1/compare/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: createdShare.key.toLowerCase().replace(/-/g, '') }),
    })
    expect(redeemedRes.status).toBe(200)
    const redeemed = (await redeemedRes.json()) as {
      ownerLabel: string
      privacyMode: string
      arrangements: Array<{ name: string; teacher: string | null; location: string | null }>
    }
    expect(redeemed.ownerLabel).toBe('同账号同学')
    expect(redeemed.privacyMode).toBe('BUSY_ONLY')
    expect(redeemed.arrangements).toHaveLength(2)
    expect(redeemed.arrangements.every((a) => a.name === '已排课' && a.teacher === null && a.location === null)).toBe(true)

    // Exceeding maxUses=1 must fail with 404
    const exhaustedRes = await fetch(`${baseUrl}/api/v1/compare/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: createdShare.key }),
    })
    expect(exhaustedRes.status).toBe(404)

    // 对方没有活动学期时，兑换失败不得消耗配额（先只读校验、再扣减）
    const emptyUser = ctx.authDb.upsertUser({
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-empty-3',
      nickname: '空课表同学',
      email: null,
      role: 'user',
    })
    const emptyShare = ctx.authDb.createShareKey({
      ownerUserId: emptyUser.id,
      label: '空课表',
      privacyMode: 'FULL_SCHEDULE',
      ttlMs: 60 * 60 * 1000,
      maxUses: 1,
    })
    const emptyRedeemRes = await fetch(`${baseUrl}/api/v1/compare/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: emptyShare.key }),
    })
    expect(emptyRedeemRes.status).toBe(404)
    expect(((await emptyRedeemRes.json()) as { error: string }).error).toContain('暂无可比对')
    expect(ctx.authDb.listShareKeys(emptyUser.id)[0].usedCount).toBe(0)

    // 前瞻课表计算是匿名 CPU 重活：按 IP 限流，超出阈值返回 429
    const forecastResponses = await Promise.all(
      Array.from({ length: 21 }, () =>
        fetch(`${baseUrl}/api/v1/campus/forecast/compute`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ majorName: '软件工程', targetGrade: 2026 }),
        }),
      ),
    )
    expect(forecastResponses.filter((res) => res.status === 429)).toHaveLength(1)

    // 6. Dynamic personal .ics calendar subscription (enable -> fetch -> rotate invalidates old -> disable)
    const calEnableRes = await fetchWithJar(baseUrl, webJar, '/api/v1/account/calendar-subscription/enable', {
      method: 'POST',
    })
    expect(calEnableRes.status).toBe(200)
    const calEnabled = (await calEnableRes.json()) as { enabled: boolean; subscriptionUrl: string }
    expect(calEnabled.enabled).toBe(true)
    const subPath1 = new URL(calEnabled.subscriptionUrl).pathname

    const icsRes1 = await fetch(`${baseUrl}${subPath1}`)
    expect(icsRes1.status).toBe(200)
    const icsText1 = await icsRes1.text()
    expect(icsText1).toContain('BEGIN:VCALENDAR')
    expect(icsText1).toContain('软件工程导论')

    const calRotateRes = await fetchWithJar(baseUrl, webJar, '/api/v1/account/calendar-subscription/rotate', {
      method: 'POST',
    })
    const calRotated = (await calRotateRes.json()) as { subscriptionUrl: string }
    const subPath2 = new URL(calRotated.subscriptionUrl).pathname
    expect(subPath2).not.toBe(subPath1)
    expect((await fetch(`${baseUrl}${subPath1}`)).status).toBe(404)
    expect((await fetch(`${baseUrl}${subPath2}`)).status).toBe(200)

    // 7. Cloud history snapshots (save -> clear courses -> restore brings courses back!)
    const snapRes = await fetchWithJar(baseUrl, webJar, '/api/v1/account/snapshots', {
      method: 'POST',
      body: JSON.stringify({ label: '选课前备份' }),
    })
    expect(snapRes.status).toBe(201)
    const savedSnap = (await snapRes.json()) as { id: number; totalCourses: number }
    expect(savedSnap.totalCourses).toBe(2)

    await fetchWithJar(baseUrl, webJar, `/api/v1/semesters/${webWeek.semester.id}/clear-courses`, {
      method: 'POST',
    })
    const afterClear = (await (
      await fetchWithJar(baseUrl, webJar, '/api/v1/sync/meta')
    ).json()) as { totalCourses: number }
    expect(afterClear.totalCourses).toBe(0)

    const restoreRes = await fetchWithJar(
      baseUrl,
      webJar,
      `/api/v1/account/snapshots/${savedSnap.id}/restore`,
      { method: 'POST' },
    )
    expect(restoreRes.status).toBe(200)
    const afterRestore = (await restoreRes.json()) as { totalCourses: number }
    expect(afterRestore.totalCourses).toBe(2)

    // 8. Multi-device session management (web + android sessions visible; revoke-others invalidates android bearer)
    const sessions = (await (
      await fetchWithJar(baseUrl, webJar, '/api/v1/account/sessions')
    ).json()) as Array<{ id: string; isCurrent: boolean }>
    expect(sessions.length).toBe(2)
    expect(sessions.filter((s) => s.isCurrent)).toHaveLength(1)

    const revokeOthers = await fetchWithJar(baseUrl, webJar, '/api/v1/account/sessions/revoke-others', {
      method: 'POST',
    })
    expect(revokeOthers.status).toBe(200)
    const androidAfterRevoke = await fetch(`${baseUrl}/api/v1/sync/meta`, {
      headers: { Authorization: `Bearer ${bearer}` },
    })
    expect(androidAfterRevoke.status).toBe(401)
  })

  it('manages a multi-term campus archive library with public terms overview, lookahead targets and per-term forecast', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-multi-term-test-'))
    const adminIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-multi-term-admin',
      nickname: '多学期管理员',
      email: 'multi-term-admin@fjayson.com',
      emailVerified: true,
    }
    let nextIdentity = { ...adminIdentity }

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return { ...nextIdentity }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_ADMIN_EMAILS: 'multi-term-admin@fjayson.com',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      await removeDirWithRetry(dataDir)
    })

    async function loginViaOidc(jar: CookieJar): Promise<void> {
      const startRes = await fetchWithJar(baseUrl, jar, '/api/auth/oidc/start?returnTo=/')
      expect(startRes.status).toBe(303)
      const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!
      const cbRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
      )
      expect(cbRes.status).toBe(303)
    }

    /** 构造某学期某年级的班级课表 JSONL（内容自带 xnm/xqm，覆盖内容推断学期主路径） */
    const buildTermJsonl = (input: {
      yearStart: number
      term: 1 | 2
      gradeYear: number
      className: string
      courseTitle: string
      teacher: string
      place: string
      weekday: number
    }): string =>
      JSON.stringify({
        class_id: `${input.className}-id`,
        class_name: input.className,
        grade_id: String(input.gradeYear),
        college_name: '计算机与网络空间安全学院',
        major_name: '软件工程',
        campus: '旗山校区',
        xnm: String(input.yearStart),
        xqm: input.term === 1 ? '3' : '12',
        courses: [
          {
            title: input.courseTitle,
            teacher: input.teacher,
            place: input.place,
            weekday: input.weekday,
            list_sessions: [1, 2],
            list_weeks: [1, 16],
          },
        ],
      })

    type TermsOverviewJson = {
      activeTermKey: string | null
      terms: Array<{
        termKey: string
        yearStart: number
        term: 1 | 2
        termLabel: string
        sourceName: string | null
        totalClasses: number
        classesWithCourses: number
        totalRooms: number
        totalBuildings: number
        grades: number[]
        isActive: boolean
      }>
    }
    type ForecastTargetJson = {
      targetTermKey: string
      targetYearStart: number
      targetTerm: 1 | 2
      targetTermLabel: string
      offsetSemesters: number
      defaultReferenceTermKey: string
      defaultGradeDelta: number
      availableReferenceTerms: Array<{ termKey: string; termLabel: string; gradeDelta: number }>
    }
    type AdminStatusJson = {
      classArchive: { sourceName: string; totalClasses: number } | null
      roomIndex: { loaded: boolean; totalRooms: number }
      termsOverview: TermsOverviewJson
      forecastTargets: ForecastTargetJson[]
      auditLogs: Array<{ action: string; datasetType: string; summary: string }>
    }

    // ---- 1. 初始空状态：公开 /campus/terms 与 /campus/forecast/targets ----
    const emptyTermsRes = await fetch(`${baseUrl}/api/v1/campus/terms`)
    expect(emptyTermsRes.status).toBe(200)
    const emptyTerms = (await emptyTermsRes.json()) as TermsOverviewJson
    expect(emptyTerms.activeTermKey).toBeNull()
    expect(emptyTerms.terms).toHaveLength(0)

    const emptyTargetsRes = await fetch(`${baseUrl}/api/v1/campus/forecast/targets`)
    expect(emptyTargetsRes.status).toBe(200)
    expect(await emptyTargetsRes.json()).toEqual([])

    // ---- 2. RBAC：多学期写接口仅管理员可用 ----
    const guestTermUpload = await fetch(`${baseUrl}/api/v1/admin/campus/terms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: buildTermJsonl({
        yearStart: 2025, term: 2, gradeYear: 2024,
        className: '2024级软件工程1班', courseTitle: '软件工程导论',
        teacher: '张教授', place: '笃行1-201', weekday: 1,
      }) }),
    })
    expect(guestTermUpload.status).toBe(401)

    nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-multi-term-student',
      nickname: '多学期普通同学',
      email: 'multi-student@fjnu.edu.cn',
      emailVerified: true,
    }
    const studentJar = new CookieJar()
    await loginViaOidc(studentJar)
    const studentTermUpload = await fetchWithJar(
      baseUrl,
      studentJar,
      '/api/v1/admin/campus/terms',
      {
        method: 'POST',
        body: JSON.stringify({ rawText: buildTermJsonl({
          yearStart: 2025, term: 2, gradeYear: 2024,
          className: '2024级软件工程1班', courseTitle: '软件工程导论',
          teacher: '张教授', place: '笃行1-201', weekday: 1,
        }) }),
      },
    )
    expect(studentTermUpload.status).toBe(403)

    // ---- 3. 管理员上传两个相差奇数个学期的课表：2025-2（春季）+ 2026-1（秋季） ----
    nextIdentity = { ...adminIdentity }
    const adminJar = new CookieJar()
    await loginViaOidc(adminJar)

    const uploadSpringRes = await fetchWithJar(baseUrl, adminJar, '/api/v1/admin/campus/terms', {
      method: 'POST',
      body: JSON.stringify({
        rawText: buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        sourceName: 'timetables-2025-2.jsonl',
        setAsActive: false,
      }),
    })
    expect(uploadSpringRes.status).toBe(200)
    const afterSpring = (await uploadSpringRes.json()) as AdminStatusJson
    expect(afterSpring.termsOverview.terms.map((t) => t.termKey)).toEqual(['2025-2'])
    expect(afterSpring.termsOverview.terms[0].termLabel).toBe('2025-2026 学年第 2 学期')
    expect(afterSpring.termsOverview.terms[0].totalRooms).toBe(1)
    // 仅有一个春季学期时只能推算未来春季学期
    expect(afterSpring.forecastTargets.map((t) => t.targetTermKey)).toEqual(['2026-2', '2027-2'])
    expect(JSON.stringify(afterSpring)).not.toContain(dataDir)

    const uploadAutumnRes = await fetchWithJar(baseUrl, adminJar, '/api/v1/admin/campus/terms', {
      method: 'POST',
      body: JSON.stringify({
        rawText: buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        sourceName: 'timetables-2026-1.jsonl',
        setAsActive: true,
      }),
    })
    expect(uploadAutumnRes.status).toBe(200)
    const afterAutumn = (await uploadAutumnRes.json()) as AdminStatusJson
    expect(afterAutumn.termsOverview.activeTermKey).toBe('2026-1')
    expect(afterAutumn.termsOverview.terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
    expect(afterAutumn.termsOverview.terms.map((t) => t.isActive)).toEqual([true, false])
    // 两个学期自动产出 4 个连续未来前瞻目标学期
    expect(afterAutumn.forecastTargets.map((t) => t.targetTermKey)).toEqual([
      '2026-2',
      '2027-1',
      '2027-2',
      '2028-1',
    ])
    expect(afterAutumn.forecastTargets.map((t) => t.defaultGradeDelta)).toEqual([-1, -1, -2, -2])
    expect(afterAutumn.forecastTargets.map((t) => t.defaultReferenceTermKey)).toEqual([
      '2025-2',
      '2026-1',
      '2025-2',
      '2026-1',
    ])
    // 审计日志已写入
    expect(afterAutumn.auditLogs[0].datasetType).toBe('class_archive')
    expect(afterAutumn.auditLogs[0].summary).toContain('2026-2027 学年第 1 学期')
    expect(afterAutumn.auditLogs[0].summary).toContain('前瞻目标学期 4 个')

    // ---- 4. 公开 /campus/terms 与 /campus/forecast/targets 反映最新状态（无需登录） ----
    const publicTerms = (await (await fetch(`${baseUrl}/api/v1/campus/terms`)).json()) as TermsOverviewJson
    expect(publicTerms.activeTermKey).toBe('2026-1')
    expect(publicTerms.terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
    expect(publicTerms.terms[0].sourceName).toBe('timetables-2026-1.jsonl')

    const publicTargets = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/targets`)
    ).json()) as ForecastTargetJson[]
    expect(publicTargets).toHaveLength(4)
    expect(publicTargets[2].targetTermKey).toBe('2027-2')
    expect(publicTargets[2].defaultGradeDelta).toBe(-2)
    expect(publicTargets[2].availableReferenceTerms).toEqual([
      { termKey: '2025-2', termLabel: '2025-2026 学年第 2 学期', gradeDelta: -2 },
    ])
    const horizonTargets = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/targets?horizon=2`)
    ).json()) as ForecastTargetJson[]
    expect(horizonTargets.map((t) => t.targetTermKey)).toEqual(['2026-2', '2027-1'])

    // ---- 5. 公开查询接口支持 ?termKey= 按学期切换 ----
    const autumnInfo = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/info?termKey=2026-1`)
    ).json()) as { sourceName: string; totalClasses: number }
    expect(autumnInfo.sourceName).toBe('timetables-2026-1.jsonl')
    const springInfo = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/info?termKey=2025-2`)
    ).json()) as { sourceName: string; totalClasses: number }
    expect(springInfo.sourceName).toBe('timetables-2025-2.jsonl')
    // 未传 termKey 时默认活跃学期
    const defaultInfo = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/info`)
    ).json()) as { sourceName: string }
    expect(defaultInfo.sourceName).toBe('timetables-2026-1.jsonl')

    const autumnSearch = (await (
      await fetch(`${baseUrl}/api/v1/campus/class-archive/search?keyword=${encodeURIComponent('软件工程')}`)
    ).json()) as Array<{ key: string; className: string }>
    expect(autumnSearch.map((c) => c.className)).toEqual(['2025级软件工程1班'])
    const springSearch = (await (
      await fetch(
        `${baseUrl}/api/v1/campus/class-archive/search?termKey=2025-2&keyword=${encodeURIComponent('软件工程')}`,
      )
    ).json()) as Array<{ key: string; className: string }>
    expect(springSearch.map((c) => c.className)).toEqual(['2024级软件工程1班'])

    const springSchedule = (await (
      await fetch(
        `${baseUrl}/api/v1/campus/school-schedule/${encodeURIComponent(springSearch[0].key)}?termKey=2025-2`,
      )
    ).json()) as { courses: Array<{ name: string; location: string }> }
    expect(springSchedule.courses[0].name).toBe('软件工程导论')
    expect(springSchedule.courses[0].location).toBe('笃行1-201')

    const autumnRooms = (await (
      await fetch(`${baseUrl}/api/v1/campus/rooms`)
    ).json()) as Array<{ roomName: string }>
    expect(autumnRooms.map((r) => r.roomName)).toEqual(['理工3-305'])
    const springRooms = (await (
      await fetch(`${baseUrl}/api/v1/campus/rooms?termKey=2025-2`)
    ).json()) as Array<{ roomName: string }>
    expect(springRooms.map((r) => r.roomName)).toEqual(['笃行1-201'])

    const autumnRoomOverview = (await (
      await fetch(`${baseUrl}/api/v1/campus/rooms/overview`)
    ).json()) as { loaded: boolean; totalRooms: number }
    expect(autumnRoomOverview.totalRooms).toBe(1)
    const springRoomOverview = (await (
      await fetch(`${baseUrl}/api/v1/campus/rooms/overview?termKey=2025-2`)
    ).json()) as { loaded: boolean; totalRooms: number }
    expect(springRoomOverview.totalRooms).toBe(1)

    const springRoomDetail = (await (
      await fetch(
        `${baseUrl}/api/v1/campus/rooms/detail?roomName=${encodeURIComponent('笃行1-201')}&termKey=2025-2`,
      )
    ).json()) as { slots: Array<{ courseName: string }> }
    expect(springRoomDetail.slots[0].courseName).toBe('软件工程导论')
    const autumnRoomDetail = await fetch(
      `${baseUrl}/api/v1/campus/rooms/detail?roomName=${encodeURIComponent('笃行1-201')}`,
    )
    expect(await autumnRoomDetail.json()).toBeNull()

    const springForecastInfo = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/info?termKey=2025-2`)
    ).json()) as { loaded: boolean; availableGrades: number[]; sourceName: string }
    expect(springForecastInfo.loaded).toBe(true)
    expect(springForecastInfo.availableGrades).toEqual([2024])
    const springForecastOptions = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/options?termKey=2025-2`)
    ).json()) as Array<{ majorName: string; availableGrades: number[] }>
    expect(springForecastOptions[0].availableGrades).toEqual([2024])

    // 非法 termKey 格式被拒绝
    const invalidTermKey = await fetch(`${baseUrl}/api/v1/campus/class-archive/info?termKey=2026-3`)
    expect(invalidTermKey.status).toBe(400)

    // ---- 6. 多学期前瞻计算：targetTermKey 自动解析默认参考学期与届次差 ----
    const forecastViaTarget = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/compute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          majorName: '软件工程',
          targetGrade: 2025,
          targetTermKey: '2026-2',
        }),
      })
    ).json()) as {
      targetGrade: number
      referenceGrade: number
      matchMode: string
      courses: Array<{ arrangement: { name: string } }>
    }
    // 2026-2 默认参考 2025-2（gradeDelta=-1）=> 参考届次 2024，精确命中 2024 级软件工程 1 班
    expect(forecastViaTarget.referenceGrade).toBe(2024)
    expect(forecastViaTarget.matchMode).toBe('EXACT_MAJOR')
    expect(forecastViaTarget.courses[0].arrangement.name).toBe('软件工程导论')

    const forecastViaReference = (await (
      await fetch(`${baseUrl}/api/v1/campus/forecast/compute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          majorName: '软件工程',
          targetGrade: 2026,
          referenceTermKey: '2026-1',
          gradeDelta: -1,
        }),
      })
    ).json()) as {
      referenceGrade: number
      matchMode: string
      courses: Array<{ arrangement: { name: string } }>
    }
    expect(forecastViaReference.referenceGrade).toBe(2025)
    expect(forecastViaReference.matchMode).toBe('EXACT_MAJOR')
    expect(forecastViaReference.courses[0].arrangement.name).toBe('数据结构与算法')

    // ---- 7. 切换活跃学期 ----
    const activateSpringRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/terms/2025-2/activate',
      { method: 'POST' },
    )
    expect(activateSpringRes.status).toBe(200)
    const afterActivate = (await activateSpringRes.json()) as AdminStatusJson
    expect(afterActivate.termsOverview.activeTermKey).toBe('2025-2')
    expect(afterActivate.classArchive?.sourceName).toBe('timetables-2025-2.jsonl')
    expect(afterActivate.auditLogs[0].summary).toContain('切换默认活跃学期')
    // 基准学期变化后前瞻目标整体前移（2026-1 已是最新秋季学期，不能作为自身参考）
    expect(afterActivate.forecastTargets.map((t) => t.targetTermKey)).toEqual([
      '2026-2',
      '2027-1',
      '2027-2',
    ])

    const unknownActivate = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/terms/2030-1/activate',
      { method: 'POST' },
    )
    expect(unknownActivate.status).toBe(404)

    const unknownDelete = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/terms/2030-1',
      { method: 'DELETE' },
    )
    expect(unknownDelete.status).toBe(404)

    // 非法 termKey 格式同样拒绝
    const malformedActivate = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/terms/2026-3/activate',
      { method: 'POST' },
    )
    expect(malformedActivate.status).toBe(400)

    // ---- 8. 管理员删除单个学期 ----
    const deleteAutumnRes = await fetchWithJar(
      baseUrl,
      adminJar,
      '/api/v1/admin/campus/terms/2026-1',
      { method: 'DELETE' },
    )
    expect(deleteAutumnRes.status).toBe(200)
    const afterDelete = (await deleteAutumnRes.json()) as AdminStatusJson
    expect(afterDelete.termsOverview.terms.map((t) => t.termKey)).toEqual(['2025-2'])
    expect(afterDelete.classArchive?.sourceName).toBe('timetables-2025-2.jsonl')
    expect(afterDelete.auditLogs[0].action).toBe('clear')
    expect(afterDelete.auditLogs[0].summary).toContain('删除')
    const afterDeleteInfo = await fetch(`${baseUrl}/api/v1/campus/class-archive/info?termKey=2026-1`)
    expect(await afterDeleteInfo.json()).toBeNull()

    // 公开清单同步反映多学期总览
    const manifest = (await (await fetch(`${baseUrl}/api/v1/campus/manifest`)).json()) as {
      termsOverview: TermsOverviewJson
      forecastTargets: ForecastTargetJson[]
    }
    expect(manifest.termsOverview.terms.map((t) => t.termKey)).toEqual(['2025-2'])
    expect(manifest.forecastTargets.map((t) => t.targetTermKey)).toEqual(['2026-2', '2027-2'])
    expect(JSON.stringify(manifest)).not.toContain(dataDir)
  })

  it('creates, lists, redeems and revokes schedule share codes (SC-XXXX-XXXX-XXXX) with guest import', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-share-code-test-'))
    let nextIdentity = {
      issuer: 'https://auth.fjayson.com/realms/jayson',
      subject: 'sub-share-owner',
      nickname: '分享人小李',
      email: 'owner@fjayson.com',
      emailVerified: true,
    }

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return { ...nextIdentity }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_ADMIN_EMAILS: 'admin@fjayson.com',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx: ScheduleServerContext = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      await removeDirWithRetry(dataDir)
    })

    async function login(jar: CookieJar): Promise<void> {
      const startRes = await fetchWithJar(baseUrl, jar, '/api/auth/oidc/start?returnTo=/')
      const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!
      const cbRes = await fetchWithJar(
        baseUrl,
        jar,
        `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
      )
      expect(cbRes.status).toBe(303)
    }

    // 1. 未登录访客不能创建分享码
    const guestCreate = await fetch(`${baseUrl}/api/v1/schedule-shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttlMinutes: 60 }),
    })
    expect(guestCreate.status).toBe(401)

    // 2. 分享人（已登录）先向云端工作区写入真实课表
    const ownerJar = new CookieJar()
    await login(ownerJar)

    const putSnapshot = await fetchWithJar(baseUrl, ownerJar, '/api/v1/sync/snapshot', {
      method: 'PUT',
      body: JSON.stringify({
        formatVersion: 1,
        updatedBy: 'android',
        semesters: [
          {
            displayName: '2026-2027 学年第 1 学期',
            isActive: true,
            firstWeekMonday: '2026-09-07',
            totalWeeks: 20,
            totalSections: 12,
            sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
            arrangements: [
              {
                name: '数据结构与算法',
                teacher: '张教授',
                location: '笃行1-201',
                dayOfWeek: 1,
                startSection: 1,
                endSection: 2,
                weeks: [1, 2, 3, 4, 5],
              },
              {
                name: '大学英语',
                teacher: '林老师',
                location: '知明1-202',
                dayOfWeek: 4,
                startSection: 3,
                endSection: 4,
                weeks: [1, 2, 3],
              },
            ],
            // 隐私数据：分享码绝不能带出这些内容
            courseNotes: [{ courseName: '大学英语', noteText: '这是我的私人备注', customColorIndex: 3 }],
            overrides: [],
            courseTasks: [
              {
                courseKey: '大学英语|4|3|4',
                title: '期中作业',
                content: '私人待办',
                deadlineEpochMillis: 1800000000000,
                type: 'HOMEWORK',
                isCompleted: false,
                createdAt: 1790000000000,
              },
            ],
            campusTasks: [],
          },
        ],
      }),
    })
    expect(putSnapshot.status).toBe(200)

    // 3. 已登录用户从云端工作区导出课表并生成分享码
    const createRes = await fetchWithJar(baseUrl, ownerJar, '/api/v1/schedule-shares', {
      method: 'POST',
      body: JSON.stringify({ label: '给室友的课表', ttlMinutes: 1440, maxUses: 2 }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as {
      id: number
      code: string
      codePreview: string
      label: string
      semesterName: string
      courseCount: number
      maxUses: number | null
      usedCount: number
      revoked: boolean
    }
    expect(created.code).toMatch(/^SC-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
    expect(created.code).not.toContain('0')
    expect(created.code).not.toContain('O')
    expect(created.code).not.toContain('1')
    expect(created.code).not.toContain('I')
    expect(created.codePreview).toBe(`${created.code.slice(0, 9)}-****-${created.code.slice(14)}`)
    expect(created.codePreview).not.toContain(created.code.slice(10, 14))
    expect(created.semesterName).toBe('2026-2027 学年第 1 学期')
    expect(created.courseCount).toBe(2)
    expect(created.label).toBe('给室友的课表')
    expect(created.usedCount).toBe(0)
    expect(created.revoked).toBe(false)

    // 列表只出现脱敏预览，不含任何明文分享码
    const listRes = await fetchWithJar(baseUrl, ownerJar, '/api/v1/schedule-shares')
    expect(listRes.status).toBe(200)
    const ownerList = (await listRes.json()) as Array<Record<string, unknown> & { id: number }>
    expect(ownerList).toHaveLength(1)
    expect(ownerList[0].id).toBe(created.id)
    expect(JSON.stringify(ownerList)).not.toContain(created.code)

    // 4. 未登录访客成功兑换，拿到完整课程（含教师/地点）但不含隐私备注与待办
    const redeemRes = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // 容忍小写与缺失连字符
      body: JSON.stringify({ code: created.code.toLowerCase().replace(/-/g, '') }),
    })
    expect(redeemRes.status).toBe(200)
    const redeemed = (await redeemRes.json()) as {
      ownerLabel: string
      semesterName: string
      firstWeekMonday: string
      totalWeeks: number
      totalSections: number
      sectionTimes: Array<{ section: number; start: string; end: string }>
      courses: Array<{
        name: string
        teacher: string | null
        location: string | null
        dayOfWeek: number
        startSection: number
        endSection: number
        weeks: number[]
      }>
    }
    expect(redeemed.ownerLabel).toBe('分享人小李')
    expect(redeemed.semesterName).toBe('2026-2027 学年第 1 学期')
    expect(redeemed.firstWeekMonday).toBe('2026-09-07')
    expect(redeemed.totalWeeks).toBe(20)
    expect(redeemed.totalSections).toBe(12)
    expect(redeemed.sectionTimes.length).toBe(FJNU_DEFAULT_SECTION_TIMES.length)
    expect(redeemed.courses).toHaveLength(2)
    const dsa = redeemed.courses.find((c) => c.name === '数据结构与算法')!
    expect(dsa.teacher).toBe('张教授')
    expect(dsa.location).toBe('笃行1-201')
    expect(dsa.dayOfWeek).toBe(1)
    expect(dsa.startSection).toBe(1)
    expect(dsa.endSection).toBe(2)
    expect(dsa.weeks).toEqual([1, 2, 3, 4, 5])
    const redeemedRaw = JSON.stringify(redeemed)
    expect(redeemedRaw).not.toContain('这是我的私人备注')
    expect(redeemedRaw).not.toContain('私人待办')
    expect(redeemedRaw).not.toContain('owner@fjayson.com')
    expect(redeemedRaw).not.toContain('sub-share-owner')

    // used_count 递增，上限 maxUses=2
    const listAfterOne = (await (await fetchWithJar(baseUrl, ownerJar, '/api/v1/schedule-shares')).json()) as Array<{
      usedCount: number
    }>
    expect(listAfterOne[0].usedCount).toBe(1)

    const secondRedeem = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: created.code }),
    })
    expect(secondRedeem.status).toBe(200)

    // 5. 超过 maxUses 后拒绝
    const exhaustedRes = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: created.code }),
    })
    expect(exhaustedRes.status).toBe(404)

    // 6. 另一个已验证用户支持直接上传本地快照（Android 通道）
    nextIdentity = {
      ...nextIdentity,
      subject: 'sub-share-owner-2',
      nickname: '分享人小王',
      email: 'owner2@fjayson.com',
    }
    const androidJar = new CookieJar()
    await login(androidJar)
    const snapshotOnly = await fetchWithJar(baseUrl, androidJar, '/api/v1/schedule-shares', {
      method: 'POST',
      body: JSON.stringify({
        label: '手机端课表',
        ttlMinutes: 15,
        snapshot: {
          semesterName: '2027 春季学期',
          firstWeekMonday: '2027-02-22',
          totalWeeks: 18,
          totalSections: 12,
          sectionTimes: FJNU_DEFAULT_SECTION_TIMES.slice(0, 12).map((slot) => ({
            section: slot.section,
            start: slot.start,
            end: slot.end,
          })),
          courses: [
            {
              name: '操作系统',
              teacher: '王老师',
              location: '立诚1-101',
              dayOfWeek: 3,
              startSection: 5,
              endSection: 6,
              weeks: [1, 2, 3, 4, 5, 6],
              colorIndex: 2,
            },
          ],
        },
      }),
    })
    expect(snapshotOnly.status).toBe(201)
    const snapshotCreated = (await snapshotOnly.json()) as { id: number; code: string; courseCount: number }
    expect(snapshotCreated.code).toMatch(/^SC-/)
    expect(snapshotCreated.courseCount).toBe(1)

    const snapshotRedeem = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: snapshotCreated.code }),
    })
    expect(snapshotRedeem.status).toBe(200)
    const snapshotRedeemed = (await snapshotRedeem.json()) as {
      semesterName: string
      courses: Array<{ name: string }>
    }
    expect(snapshotRedeemed.semesterName).toBe('2027 春季学期')
    expect(snapshotRedeemed.courses[0].name).toBe('操作系统')

    // 越界快照必须被拒绝
    const badSnapshot = await fetchWithJar(baseUrl, androidJar, '/api/v1/schedule-shares', {
      method: 'POST',
      body: JSON.stringify({
        ttlMinutes: 60,
        snapshot: {
          semesterName: '越界学期',
          firstWeekMonday: '2027-02-22',
          totalWeeks: 18,
          totalSections: 12,
          sectionTimes: [{ section: 1, start: '08:00', end: '08:45' }],
          courses: [
            {
              name: '越界课程',
              dayOfWeek: 1,
              startSection: 1,
              endSection: 30,
              weeks: [99],
            },
          ],
        },
      }),
    })
    expect(badSnapshot.status).toBe(400)

    // ttlMinutes 超出 15..10080 也必须被拒绝
    const badTtl = await fetchWithJar(baseUrl, androidJar, '/api/v1/schedule-shares', {
      method: 'POST',
      body: JSON.stringify({ ttlMinutes: 5 }),
    })
    expect(badTtl.status).toBe(400)

    // 7. 普通用户不能作废他人分享码；本人可以作废并立即失效
    const foreignRevoke = await fetchWithJar(
      baseUrl,
      androidJar,
      `/api/v1/schedule-shares/${created.id}`,
      { method: 'DELETE' },
    )
    expect(foreignRevoke.status).toBe(404)

    const ownRevoke = await fetchWithJar(baseUrl, ownerJar, `/api/v1/schedule-shares/${created.id}`, {
      method: 'DELETE',
    })
    expect(ownRevoke.status).toBe(200)

    const revokedRedeem = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: created.code }),
    })
    expect(revokedRedeem.status).toBe(404)

    const ownerListAfterRevoke = (await (
      await fetchWithJar(baseUrl, ownerJar, '/api/v1/schedule-shares')
    ).json()) as Array<{ id: number; revoked: boolean }>
    expect(ownerListAfterRevoke.find((s) => s.id === created.id)?.revoked).toBe(true)

    // 8. 无效分享码与未登录列表访问都被拒绝
    const invalidRedeem = await fetch(`${baseUrl}/api/v1/schedule-shares/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'SC-0000-0000-0000' }),
    })
    expect(invalidRedeem.status).toBe(404)

    const guestList = await fetch(`${baseUrl}/api/v1/schedule-shares`)
    expect(guestList.status).toBe(401)
  })

  it('rejects stale cloud snapshot pushes with 409 and accepts a matching baseRevision', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-sync-revision-test-'))

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return {
          issuer: 'https://auth.fjayson.com/realms/jayson',
          subject: 'sub-sync-revision',
          nickname: '同步测试用户',
          email: 'sync@fjayson.com',
          emailVerified: true,
        }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx: ScheduleServerContext = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      await removeDirWithRetry(dataDir)
    })

    const jar = new CookieJar()
    const startRes = await fetchWithJar(baseUrl, jar, '/api/auth/oidc/start?returnTo=/')
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!
    const cbRes = await fetchWithJar(
      baseUrl,
      jar,
      `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
    )
    expect(cbRes.status).toBe(303)

    const snapshotBody = (courseName: string, baseRevision?: number) => ({
      formatVersion: 1 as const,
      updatedBy: 'android',
      ...(baseRevision === undefined ? {} : { baseRevision }),
      semesters: [
        {
          displayName: '2026-2027 学年第 1 学期',
          isActive: true,
          firstWeekMonday: '2026-09-07',
          totalWeeks: 20,
          totalSections: 12,
          sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
          arrangements: [
            { name: courseName, dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1, 2] },
          ],
        },
      ],
    })

    const putSnapshot = (body: unknown): Promise<Response> =>
      fetchWithJar(baseUrl, jar, '/api/v1/sync/snapshot', {
        method: 'PUT',
        body: JSON.stringify(body),
      })

    // 首次推送：云端 revision 为 0，不强制携带 baseRevision
    const firstRes = await putSnapshot(snapshotBody('数据结构'))
    expect(firstRes.status).toBe(200)
    const firstMeta = (await firstRes.json()) as { revision: number; totalCourses: number }
    expect(firstMeta.revision).toBeGreaterThan(0)
    expect(firstMeta.totalCourses).toBe(1)

    // 云端已有数据但推送未携带 baseRevision → 409，并回传当前 meta 供客户端重新拉取
    const missingRes = await putSnapshot(snapshotBody('误覆盖'))
    expect(missingRes.status).toBe(409)
    const missingBody = (await missingRes.json()) as {
      error: string
      code: string
      reason: string
      detail: string
      meta: { revision: number; totalCourses: number }
    }
    // 面向用户的文案与排查细节分开：客户端只看 error，技术支持看 detail
    expect(missingBody.code).toBe('SYNC_REVISION_CONFLICT')
    expect(missingBody.reason).toBe('MISSING_BASE_REVISION')
    expect(missingBody.error).toBe('云端课表已在其它设备更新，本次上传已取消，请刷新后重试。')
    expect(missingBody.detail).toContain('baseRevision')
    expect(missingBody.meta.revision).toBe(firstMeta.revision)
    expect(missingBody.meta.totalCourses).toBe(1)

    // 基于过期 revision 推送 → 同样 409，且不覆盖既有数据
    const staleRes = await putSnapshot(snapshotBody('过期覆盖', firstMeta.revision - 1))
    expect(staleRes.status).toBe(409)
    const staleBody = (await staleRes.json()) as { reason: string; detail: string }
    expect(staleBody.reason).toBe('STALE_BASE_REVISION')
    expect(staleBody.detail).toContain(`当前 revision ${firstMeta.revision}`)

    const unchanged = (await (
      await fetchWithJar(baseUrl, jar, '/api/v1/sync/snapshot')
    ).json()) as { semesters: Array<{ arrangements: Array<{ name: string }> }> }
    expect(unchanged.semesters[0].arrangements.map((item) => item.name)).toEqual(['数据结构'])

    // 携带正确 baseRevision → 接受覆盖并递增 revision
    const acceptedRes = await putSnapshot(snapshotBody('操作系统', firstMeta.revision))
    expect(acceptedRes.status).toBe(200)
    const acceptedMeta = (await acceptedRes.json()) as { revision: number; totalCourses: number }
    expect(acceptedMeta.revision).toBeGreaterThan(firstMeta.revision)
    expect(acceptedMeta.totalCourses).toBe(1)

    const applied = (await (
      await fetchWithJar(baseUrl, jar, '/api/v1/sync/snapshot')
    ).json()) as { semesters: Array<{ arrangements: Array<{ name: string }> }> }
    expect(applied.semesters[0].arrangements.map((item) => item.name)).toEqual(['操作系统'])

    // 学期基础配置与作息时间必须整体提供：数量对不上时明确拒绝，而不是静默丢弃作息时间
    const mismatchRes = await putSnapshot({
      formatVersion: 1,
      updatedBy: 'android',
      baseRevision: acceptedMeta.revision,
      semesters: [
        {
          displayName: '2026-2027 学年第 1 学期',
          isActive: true,
          firstWeekMonday: '2026-09-07',
          totalWeeks: 20,
          totalSections: 12,
          sectionTimes: [],
          arrangements: [
            { name: '无作息课程', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1] },
          ],
        },
      ],
    })
    expect(mismatchRes.status).toBe(422)
    const mismatchBody = (await mismatchRes.json()) as { error: string }
    expect(mismatchBody.error).toContain('作息时间数量')

    // 学期基础配置缺项同样拒绝
    const incompleteRes = await putSnapshot({
      formatVersion: 1,
      updatedBy: 'android',
      baseRevision: acceptedMeta.revision,
      semesters: [
        {
          displayName: '2026-2027 学年第 1 学期',
          isActive: true,
          firstWeekMonday: '2026-09-07',
          totalWeeks: 20,
          totalSections: null,
          sectionTimes: [],
          arrangements: [],
        },
      ],
    })
    expect(incompleteRes.status).toBe(422)
    const incompleteBody = (await incompleteRes.json()) as { error: string }
    expect(incompleteBody.error).toContain('totalSections')

    // 越界课程在写库前被拒绝：库级触发器只能给出 SQLITE_CONSTRAINT，接口层要给出可定位的 422
    const outOfRangeRes = await putSnapshot({
      formatVersion: 1,
      updatedBy: 'android',
      baseRevision: acceptedMeta.revision,
      semesters: [
        {
          displayName: '2026-2027 学年第 1 学期',
          isActive: true,
          firstWeekMonday: '2026-09-07',
          totalWeeks: 20,
          totalSections: 12,
          sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
          arrangements: [
            { name: '节次倒序', dayOfWeek: 1, startSection: 5, endSection: 2, weeks: [1] },
          ],
        },
      ],
    })
    expect(outOfRangeRes.status).toBe(422)
    const outOfRangeBody = (await outOfRangeRes.json()) as { error: string }
    expect(outOfRangeBody.error).toContain('结束节次小于开始节次')

    // 未完成基础配置的学期（无作息）导出日历时给出明确错误，而不是返回空日历
    const noConfigRes = await putSnapshot({
      formatVersion: 1,
      updatedBy: 'android',
      baseRevision: acceptedMeta.revision,
      semesters: [
        {
          displayName: '待配置学期',
          isActive: true,
          firstWeekMonday: null,
          totalWeeks: null,
          totalSections: null,
          sectionTimes: [],
          arrangements: [
            { name: '待配置课程', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1] },
          ],
        },
      ],
    })
    expect(noConfigRes.status).toBe(200)

    const semesters = (await (
      await fetchWithJar(baseUrl, jar, '/api/v1/semesters')
    ).json()) as Array<{ id: number }>
    const icsRes = await fetchWithJar(
      baseUrl,
      jar,
      `/api/v1/semesters/${semesters[0].id}/ics`,
    )
    expect(icsRes.status).toBe(409)
    const icsBody = (await icsRes.json()) as { error: string }
    expect(icsBody.error).toContain('尚未完成基础配置')
  })

  it('replaces semester courses in one transaction and keeps old data when validation fails', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'fjnu-schedule-batch-replace-test-'))

    const fakeOidc: OidcProviderAdapter = {
      async buildAuthorizationUrl({ redirectUri, state, nonce, codeChallenge }) {
        const url = new URL('https://auth.fjayson.com/realms/jayson/protocol/openid-connect/auth')
        url.searchParams.set('redirect_uri', redirectUri)
        url.searchParams.set('state', state)
        url.searchParams.set('nonce', nonce)
        url.searchParams.set('code_challenge', codeChallenge)
        return url
      },
      async exchangeCode({ callbackUrl, expectedState }) {
        expect(callbackUrl.searchParams.get('state')).toBe(expectedState)
        return {
          issuer: 'https://auth.fjayson.com/realms/jayson',
          subject: 'sub-batch-replace',
          nickname: '覆盖导入测试用户',
          email: 'replace@fjayson.com',
          emailVerified: true,
        }
      },
    }

    const config = loadServerConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: dataDir,
      CLIENT_ORIGIN: 'http://127.0.0.1:5175',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/jayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret-value',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'http://127.0.0.1:5175',
      DEV_AUTH_ENABLED: 'false',
    })

    const ctx: ScheduleServerContext = await createScheduleServer(config, { oidcAdapter: fakeOidc })
    const httpServer = await new Promise<ReturnType<typeof ctx.app.listen>>((resolve) => {
      const s = ctx.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    const { port } = httpServer.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    cleanups.push(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      ctx.close()
      await removeDirWithRetry(dataDir)
    })

    const jar = new CookieJar()
    const startRes = await fetchWithJar(baseUrl, jar, '/api/auth/oidc/start?returnTo=/')
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!
    const cbRes = await fetchWithJar(
      baseUrl,
      jar,
      `/api/auth/oidc/callback?code=auth-code-ok&state=${encodeURIComponent(state)}`,
    )
    expect(cbRes.status).toBe(303)

    // 先用一次快照推送建出「已配置作息」的学期，避免手工拼 sectionTimes
    const seedRes = await fetchWithJar(baseUrl, jar, '/api/v1/sync/snapshot', {
      method: 'PUT',
      body: JSON.stringify({
        formatVersion: 1,
        updatedBy: 'android',
        semesters: [
          {
            displayName: '2026-2027 学年第 1 学期',
            isActive: true,
            firstWeekMonday: '2026-09-07',
            totalWeeks: 20,
            totalSections: 12,
            sectionTimes: FJNU_DEFAULT_SECTION_TIMES,
            arrangements: [
              { name: '旧课一', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1, 2] },
              { name: '旧课二', dayOfWeek: 2, startSection: 3, endSection: 4, weeks: [1, 2] },
            ],
          },
        ],
      }),
    })
    expect(seedRes.status).toBe(200)

    const semesters = (await (
      await fetchWithJar(baseUrl, jar, '/api/v1/semesters')
    ).json()) as Array<{ id: number }>
    const semesterId = semesters[0].id

    const listNames = async (): Promise<string[]> => {
      const rows = (await (
        await fetchWithJar(baseUrl, jar, `/api/v1/semesters/${semesterId}/courses`)
      ).json()) as Array<{ name: string }>
      return rows.map((row) => row.name)
    }
    expect(await listNames()).toEqual(['旧课一', '旧课二'])

    const replace = (drafts: unknown[]): Promise<Response> =>
      fetchWithJar(baseUrl, jar, `/api/v1/semesters/${semesterId}/courses/batch-replace`, {
        method: 'POST',
        body: JSON.stringify({ drafts }),
      })

    // 1. 合法批次：整体替换
    const okRes = await replace([
      { name: '数据结构', dayOfWeek: 1, startSection: 1, endSection: 2, weeks: [1, 2, 3] },
      { name: '大学英语', dayOfWeek: 3, startSection: 5, endSection: 6, weeks: [2, 3] },
      { name: '操作系统', dayOfWeek: 5, startSection: 9, endSection: 10, weeks: [4] },
    ])
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as { replaced: number; courses: Array<{ name: string }> }
    expect(okBody.replaced).toBe(3)
    expect(okBody.courses.map((course) => course.name)).toEqual(['数据结构', '大学英语', '操作系统'])

    // 2. 批次里有一条周次超出学期总周数（zod 允许 ≤60，学期只有 20 周）：
    //    整体拒绝，且旧课表（上一步写入的 3 门）原样保留
    const invalidRes = await replace([
      { name: '合法课', dayOfWeek: 2, startSection: 1, endSection: 2, weeks: [1] },
      { name: '越界周次课', dayOfWeek: 3, startSection: 1, endSection: 2, weeks: [21] },
    ])
    expect(invalidRes.status).toBe(400)
    const invalidBody = (await invalidRes.json()) as { error: string }
    expect(invalidBody.error).toContain('校验未通过')
    expect(await listNames()).toEqual(['数据结构', '大学英语', '操作系统'])

    // 3. 空批次被 schema 拒绝，不会把学期清空
    const emptyRes = await replace([])
    expect(emptyRes.status).toBe(400)
    expect(await listNames()).toEqual(['数据结构', '大学英语', '操作系统'])
  })

  it('normalizes fallback cdn-auth issuer to canonical primary issuer and emits shared __Secure cookie domain', () => {
    const config = loadServerConfig({
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://kb.fjayson.com',
      FALLBACK_PUBLIC_ORIGIN: 'https://cdn-kb.fjayson.com',
      SESSION_COOKIE_DOMAIN: '.fjayson.com',
      SCHEDULE_OIDC_ISSUER: 'https://auth.fjayson.com/realms/fjayson',
      SCHEDULE_OIDC_FALLBACK_ISSUER: 'https://cdn-auth.fjayson.com/realms/fjayson',
      SCHEDULE_OIDC_CLIENT_ID: 'fjnu-schedule',
      SCHEDULE_OIDC_CLIENT_SECRET: 'super-secret',
      SCHEDULE_OIDC_PUBLIC_ORIGIN: 'https://kb.fjayson.com',
    })

    // RFC 6265bis: shared domain cookie uses __Secure- prefix while OIDC flow cookie remains host-bound __Host-
    const cookies = resolveAuthCookieNames(config)
    expect(cookies.sessionCookie).toBe('__Secure-schedule-session')
    expect(cookies.sessionDomain).toBe('.fjayson.com')
    expect(cookies.oidcFlowCookie).toBe('__Host-schedule-oidc')
    expect(config.allowedOrigins.has('https://kb.fjayson.com')).toBe(true)
    expect(config.allowedOrigins.has('https://cdn-kb.fjayson.com')).toBe(true)

    // Fallback cdn-auth issuer normalizes to canonical auth issuer so user accounts never split
    expect(
      normalizeCanonicalIssuer('https://cdn-auth.fjayson.com/realms/fjayson/', config.oidc),
    ).toBe('https://auth.fjayson.com/realms/fjayson')
    expect(
      normalizeCanonicalIssuer('https://auth.fjayson.com/realms/fjayson', config.oidc),
    ).toBe('https://auth.fjayson.com/realms/fjayson')
  })
})
