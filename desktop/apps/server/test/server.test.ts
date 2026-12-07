import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FJNU_DEFAULT_SECTION_TIMES } from '@fjnu-schedule/core'
import { createScheduleServer, type ScheduleServerContext } from '../src/app.js'
import { sanitizeReturnPath, type OidcProviderAdapter } from '../src/auth/oidcRouter.js'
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
    const health = (await healthRes.json()) as { ok: boolean; oidcConfigured: boolean }
    expect(health.ok).toBe(true)
    expect(health.oidcConfigured).toBe(true)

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
})
