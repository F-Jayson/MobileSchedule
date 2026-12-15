import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FJNU_DEFAULT_SECTION_TIMES,
  type AuthUser,
  type RedeemedScheduleShare,
} from '@fjnu-schedule/core'
import { DesktopDatabase } from '../src/main/db/database.js'
import { ScheduleChangeBus } from '../src/main/bus/scheduleChangeBus.js'
import { CampusSnapshotStore } from '../src/main/repo/campusSnapshotStore.js'
import { ScheduleRepository } from '../src/main/repo/scheduleRepository.js'
import { ClassTimetableArchiveService } from '../src/main/services/classTimetableArchiveService.js'
import {
  CLOUD_SESSION_EXPIRED_MESSAGE,
  CloudAccountService,
  computePkceChallenge,
  type CloudSafeStorageLike,
} from '../src/main/services/cloudAccountService.js'
import { CloudCampusProxy } from '../src/main/services/cloudCampusProxy.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeFakeSafeStorage(available = true): CloudSafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) =>
      Buffer.from(`ENC:${Buffer.from(plainText, 'utf8').toString('base64')}`, 'utf8'),
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString('utf8')
      if (!raw.startsWith('ENC:')) throw new Error('bad cipher')
      return Buffer.from(raw.slice(4), 'base64').toString('utf8')
    },
  }
}

const SAMPLE_USER: AuthUser = {
  id: 7,
  issuer: 'https://auth.fjayson.com/realms/fjayson',
  subject: 'sub-fjnu-007',
  nickname: '测试同学',
  email: 'tester@fjnu.edu.cn',
  role: 'user',
  createdAt: 1700000000000,
  lastLoginAt: 1700000100000,
}

async function setupEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-cloud-test-'))
  tempDirs.push(dir)
  const db = await DesktopDatabase.open(join(dir, 'schedule.db'))
  const bus = new ScheduleChangeBus()
  const repository = new ScheduleRepository(db, bus)
  const campusSnapshotStore = new CampusSnapshotStore(join(dir, 'campus-snapshots'))
  const classArchiveService = new ClassTimetableArchiveService(join(dir, 'campus-snapshots'))
  const configFilePath = join(dir, 'cloud-account-config.json')
  return { dir, db, bus, repository, campusSnapshotStore, classArchiveService, configFilePath }
}

describe('CloudAccountService & CloudCampusProxy', () => {
  it('completes PKCE OIDC login, encrypts token via safeStorage, and restores across restarts', async () => {
    const env = await setupEnv()
    let capturedStartUrl = ''
    let exchangedBody: Record<string, unknown> = {}

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://cdn-kb.fjayson.com/api/auth/oidc/mobile/exchange') {
        exchangedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        return new Response(
          JSON.stringify({ ok: true, token: 'tok_secret_abcdef0123456789abcdef0123456789', user: SAMPLE_USER }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/api/auth/me')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            user: SAMPLE_USER,
            oidcConfigured: true,
            oidcIssuer: 'https://auth.fjayson.com/realms/fjayson',
            accountCenterUrl: 'https://auth.fjayson.com/realms/fjayson/account',
            devLoginEnabled: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not Found', { status: 404 })
    }

    try {
      const safeStorage = makeFakeSafeStorage(true)
      const service = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage,
        fetch: fakeFetch,
        openLoginWindow: async ({ startUrl }) => {
          capturedStartUrl = startUrl
          return {
            ticket: 'ticket_xyz_12345678901234567890',
            callbackUrl: 'mobileschedule://auth/callback?ticket=ticket_xyz_12345678901234567890',
          }
        },
      })

      const status = await service.loginWithOidc('cdn')
      expect(status.authenticated).toBe(true)
      expect(status.persistedTokenSecurely).toBe(true)
      expect(status.authStatus?.user?.nickname).toBe('测试同学')

      const startParams = new URL(capturedStartUrl).searchParams
      expect(startParams.get('auth')).toBe('cdn')
      const challengeFromUrl = startParams.get('code_challenge')
      const verifier = String(exchangedBody.codeVerifier)
      expect(computePkceChallenge(verifier)).toBe(challengeFromUrl)

      // 磁盘文件中绝不可包含明文令牌
      const persistedText = readFileSync(env.configFilePath, 'utf8')
      expect(persistedText).not.toContain('tok_secret_abcdef0123456789abcdef0123456789')

      // 重建实例应能解密令牌并从 /api/auth/me 刷新能力
      const reloaded = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage,
        fetch: fakeFetch,
      })
      const refreshed = await reloaded.fetchStatus(true)
      expect(refreshed.authenticated).toBe(true)
      expect(refreshed.authStatus?.devLoginEnabled).toBe(true)
    } finally {
      env.db.close()
    }
  })

  it('keeps token in memory only when safeStorage is unavailable', async () => {
    const env = await setupEnv()
    try {
      const service = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage: makeFakeSafeStorage(false),
        fetch: async () =>
          new Response(
            JSON.stringify({ ok: true, token: 'tok_memory_only_12345678901234567890', user: SAMPLE_USER }),
            { status: 200 },
          ),
      })

      const status = await service.loginWithDev({})
      expect(status.authenticated).toBe(true)
      expect(status.persistedTokenSecurely).toBe(false)
      expect(status.tokenError).toContain('未落盘')
      const persistedText = readFileSync(env.configFilePath, 'utf8')
      expect(persistedText).not.toContain('tok_memory_only_12345678901234567890')
    } finally {
      env.db.close()
    }
  })

  it('fails over on 502 with sticky routing and clears session without failover on 401', async () => {
    const env = await setupEnv()
    const calledUrls: string[] = []
    let mode: 'failover' | 'unauthorized' = 'failover'

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      calledUrls.push(url)
      if (url.endsWith('/api/auth/dev-login')) {
        return new Response(
          JSON.stringify({ ok: true, token: 'tok_failover_12345678901234567890', user: SAMPLE_USER }),
          { status: 200 },
        )
      }
      if (mode === 'failover') {
        if (url.startsWith('https://kb.fjayson.com')) {
          return new Response('Bad Gateway', { status: 502 })
        }
        return new Response(
          JSON.stringify({
            revision: 3,
            updatedAt: 1700000200000,
            updatedBy: 'android',
            contentHash: 'abc',
            semesterCount: 1,
            totalCourses: 2,
            syncMode: 'MOBILE_TO_WEB',
          }),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 401 })
    }

    try {
      const service = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage: makeFakeSafeStorage(true),
        fetch: fakeFetch,
      })

      await service.loginWithDev({})
      const meta = await service.getSyncMeta()
      expect(meta.revision).toBe(3)
      expect(service.getActiveOrigin()).toBe('https://cdn-kb.fjayson.com')

      // 第二次请求应粘滞直接命中备用节点
      calledUrls.length = 0
      await service.getSyncMeta()
      expect(calledUrls).toEqual(['https://cdn-kb.fjayson.com/api/v1/sync/meta'])

      // 401 绝不故障转移且立刻清空本地会话
      mode = 'unauthorized'
      calledUrls.length = 0
      await expect(service.getSyncMeta()).rejects.toThrow(CLOUD_SESSION_EXPIRED_MESSAGE)
      expect(calledUrls).toHaveLength(1)
      expect(service.getStatus().authenticated).toBe(false)
    } finally {
      env.db.close()
    }
  })

  it('pushes, pulls, and flags bidirectional conflicts cleanly', async () => {
    const env = await setupEnv()
    let cloudRevision = 0
    let cloudSemesters: unknown[] = []
    let cloudHash = 'empty'

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/api/auth/dev-login')) {
        return new Response(
          JSON.stringify({ ok: true, token: 'tok_sync_123456789012345678901234', user: SAMPLE_USER }),
          { status: 200 },
        )
      }
      if (url.endsWith('/api/v1/sync/meta')) {
        return new Response(
          JSON.stringify({
            revision: cloudRevision,
            updatedAt: 1700000000000,
            updatedBy: 'desktop',
            contentHash: cloudHash,
            semesterCount: cloudSemesters.length,
            totalCourses: 1,
            syncMode: 'BIDIRECTIONAL',
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/api/v1/sync/snapshot') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { semesters: unknown[] }
        cloudRevision += 1
        cloudSemesters = body.semesters
        cloudHash = `rev-${cloudRevision}`
        return new Response(
          JSON.stringify({
            revision: cloudRevision,
            updatedAt: 1700000100000,
            updatedBy: 'desktop',
            contentHash: cloudHash,
            semesterCount: cloudSemesters.length,
            totalCourses: 1,
            syncMode: 'BIDIRECTIONAL',
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/api/v1/sync/snapshot')) {
        return new Response(
          JSON.stringify({
            formatVersion: 1,
            revision: cloudRevision,
            updatedAt: 1700000200000,
            updatedBy: 'android',
            contentHash: cloudHash,
            semesters: cloudSemesters,
          }),
          { status: 200 },
        )
      }
      return new Response('Not Found', { status: 404 })
    }

    try {
      const sem = env.repository.createSemester(
        {
          displayName: '2026-2027 学年第 1 学期',
          firstWeekMonday: '2026-09-07',
          totalWeeks: 18,
          totalSections: 12,
          sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        },
        true,
      )
      env.repository.createCourse(sem.id, {
        name: '编译原理',
        teacher: '陈老师',
        location: '笃行1-101',
        dayOfWeek: 2,
        startSection: 3,
        endSection: 4,
        weeks: [1, 2, 3, 4],
      })

      const service = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage: makeFakeSafeStorage(true),
        fetch: fakeFetch,
      })
      await service.loginWithDev({})

      // 云端为空时首次 push
      const pushed = await service.syncNow('push')
      expect(pushed.action).toBe('push')
      expect(pushed.revision).toBe(1)

      // 模拟双方同时发生变更 -> 双向自动同步必须返回 conflict 而不盲目覆盖
      env.repository.createCourse(sem.id, {
        name: '计算机网络',
        teacher: '林老师',
        location: '理工2-202',
        dayOfWeek: 4,
        startSection: 1,
        endSection: 2,
        weeks: [1, 2],
      })
      cloudRevision = 2
      cloudHash = 'remote-diverged-hash'

      const conflict = await service.syncNow('auto')
      expect(conflict.action).toBe('conflict')

      // 用户显式选择拉取覆盖本地后，本地课程恢复为云端的 1 门课
      const pulled = await service.syncNow('pull')
      expect(pulled.action).toBe('pull')
      expect(pulled.totalCourses).toBe(1)
    } finally {
      env.db.close()
    }
  })

  it('imports redeemed schedule share into local SQLite and syncs cloud campus snapshot', async () => {
    const env = await setupEnv()
    const fakeSnapshot = {
      formatVersion: 1,
      academicYear: '2026-2027',
      term: 1,
      verifiedWeeks: [1, 2],
      verifiedSections: [1, 2],
      rooms: [
        {
          id: 'room-dx-101',
          name: '笃行1-101',
          campus: '旗山校区',
          building: '笃行楼',
          category: '普通教室',
        },
      ],
      occupancy: {
        'room-dx-101': '1:1:1',
      },
    }

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/api/v1/campus/snapshot')) {
        return new Response(JSON.stringify(fakeSnapshot), { status: 200 })
      }
      if (url.endsWith('/api/v1/campus/terms')) {
        return new Response(
          JSON.stringify({
            activeTermKey: '2026-1',
            terms: [{ termKey: '2026-1', label: '2026-2027 学年第 1 学期', classCount: 100 }],
          }),
          { status: 200 },
        )
      }
      return new Response('Not Found', { status: 404 })
    }

    try {
      const service = new CloudAccountService({
        db: env.db,
        repository: env.repository,
        changeBus: env.bus,
        campusSnapshotStore: env.campusSnapshotStore,
        configFilePath: env.configFilePath,
        safeStorage: makeFakeSafeStorage(true),
        fetch: fakeFetch,
      })

      const share: RedeemedScheduleShare = {
        ownerLabel: '好友分享',
        ownerNickname: '小陈',
        label: '软件工程课表',
        semesterName: '2026-2027 学年第 1 学期',
        firstWeekMonday: '2026-09-07',
        totalWeeks: 18,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        courses: [
          {
            name: '分布式系统',
            teacher: '王老师',
            location: '理工1-302',
            dayOfWeek: 3,
            startSection: 5,
            endSection: 6,
            weeks: [1, 2, 3, 4],
          },
        ],
        createdAt: 1700000000000,
        expiresAt: 1700086400000,
      }

      const imported = await service.importRedeemedScheduleShare(share, true)
      expect(imported.importedCount).toBe(1)
      expect(env.repository.listSemesterCourses(imported.semester.id)).toHaveLength(1)

      const proxy = new CloudCampusProxy({
        cloudAccountService: service,
        campusSnapshotStore: env.campusSnapshotStore,
        classArchiveService: env.classArchiveService,
        changeBus: env.bus,
      })

      const campusRes = await proxy.syncCampusSnapshot()
      expect(campusRes.snapshotUpdated).toBe(true)
      expect(campusRes.termsCount).toBe(1)
      expect(campusRes.activeTermKey).toBe('2026-1')
      expect(env.campusSnapshotStore.load()?.rooms).toHaveLength(1)

      const remoteTerms = await proxy.listTerms()
      expect(remoteTerms.activeTermKey).toBe('2026-1')
    } finally {
      env.db.close()
    }
  })
})
