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
