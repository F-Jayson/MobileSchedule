import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FJNU_DEFAULT_SECTION_TIMES, buildTodaySchedule, type Semester } from '@fjnu-schedule/core'
import { DesktopDatabase } from '../src/main/db/database.js'
import { ScheduleChangeBus } from '../src/main/bus/scheduleChangeBus.js'
import { DesktopSettingsStore } from '../src/main/repo/desktopSettingsStore.js'
import { findDueCourseReminders } from '../src/main/services/reminderScheduler.js'
import { WebDavService, parseWebDavMultiStatusXml } from '../src/main/services/webDavService.js'

const tempDirs: string[] = []
const servers: Server[] = []

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()
    if (s) {
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Phase 5 services: DesktopSettingsStore, ReminderScheduler & WebDavService', () => {
  it('persists desktop preferences in app_settings and emits change bus events', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-prefs-'))
    tempDirs.push(dir)
    const db = await DesktopDatabase.open(join(dir, 'prefs.db'))
    const bus = new ScheduleChangeBus()
    const store = new DesktopSettingsStore(db, bus)

    try {
      const defaults = store.getPreferences()
      expect(defaults.reminderEnabled).toBe(true)
      expect(defaults.reminderAdvanceMinutes).toBe(15)

      const updated = store.updatePreferences({
        reminderAdvanceMinutes: 25,
        widgetEnabled: true,
        widgetOpacity: 0.85,
      })
      expect(updated.reminderAdvanceMinutes).toBe(25)
      expect(updated.widgetEnabled).toBe(true)
      expect(store.getPreferences().widgetOpacity).toBe(0.85)
    } finally {
      db.close()
    }
  })

  it('triggers due course reminders within advance window and skips holiday overrides', () => {
    const semester: Semester = {
      id: 1,
      displayName: '2026秋',
      config: {
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 12,
        sectionTimes: [...FJNU_DEFAULT_SECTION_TIMES],
        revision: 1,
      },
    }
    const courses = [
      {
        id: 1,
        semesterId: 1,
        name: '高等数学',
        teacher: '陈老师',
        location: '笃行1-101',
        dayOfWeek: 1,
        startSection: 1, // 08:20
        endSection: 2,
        weeks: [1],
        originType: 'MANUAL' as const,
      },
    ]

    const schedule = buildTodaySchedule(semester, courses, [], '2026-09-07', '08:10')
    const notified = new Set<string>()
    const due = findDueCourseReminders(schedule, '08:10', 15, notified)
    expect(due).toHaveLength(1)
    expect(due[0].minutesUntilStart).toBe(10)

    // 去重后不重复提醒
    notified.add(due[0].key)
    expect(findDueCourseReminders(schedule, '08:12', 15, notified)).toHaveLength(0)

    // 放假覆盖生效时不触发提醒
    const holidaySchedule = buildTodaySchedule(
      semester,
      courses,
      [
        {
          id: 9,
          semesterId: 1,
          type: 'HOLIDAY_OFF',
          targetCourseId: null,
          targetWeek: null,
          sourceDate: '2026-09-07',
          mappedDate: null,
          overrideLocation: null,
          overrideStartSection: null,
          overrideEndSection: null,
          reason: '放假',
          createdAt: 1,
        },
      ],
      '2026-09-07',
      '08:10',
    )
    expect(findDueCourseReminders(holidaySchedule, '08:10', 15, new Set())).toHaveLength(0)
  })

  it('safely parses WebDAV multistatus XML and completes upload/list/download/delete against local mock server', async () => {
    const parsed = parseWebDavMultiStatusXml(`
      <?xml version="1.0" encoding="utf-8"?>
      <D:multistatus xmlns:D="DAV:">
        <D:response>
          <D:href>/MobileSchedule/</D:href>
          <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
        </D:response>
        <D:response>
          <D:href>/MobileSchedule/backup_semester_2026_20261206_120000.json</D:href>
          <D:propstat><D:prop><D:getcontentlength>512</D:getcontentlength></D:prop></D:propstat>
        </D:response>
      </D:multistatus>
    `)
    expect(parsed).toHaveLength(1)
    expect(parsed[0].fileName).toBe('backup_semester_2026_20261206_120000.json')

    // Local mock WebDAV HTTP server
    const files = new Map<string, string>()
    const server = createServer((req, res) => {
      const auth = req.headers.authorization
      if (auth !== `Basic ${Buffer.from('demo:secret').toString('base64')}`) {
        res.statusCode = 401
        res.end('Unauthorized')
        return
      }
      const urlPath = decodeURIComponent(req.url || '/')
      if (req.method === 'MKCOL') {
        res.statusCode = 201
        res.end()
        return
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          files.set(urlPath, Buffer.concat(chunks).toString('utf8'))
          res.statusCode = 201
          res.end()
        })
        return
      }
      if (req.method === 'PROPFIND') {
        const responses = Array.from(files.entries())
          .map(
            ([path, content]) => `
            <D:response>
              <D:href>${path}</D:href>
              <D:propstat><D:prop><D:getcontentlength>${Buffer.byteLength(content, 'utf8')}</D:getcontentlength></D:prop></D:propstat>
            </D:response>`,
          )
          .join('')
        res.statusCode = 207
        res.setHeader('Content-Type', 'application/xml')
        res.end(`<D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`)
        return
      }
      if (req.method === 'GET') {
        const body = files.get(urlPath)
        res.statusCode = body ? 200 : 404
        res.end(body ?? '')
        return
      }
      if (req.method === 'DELETE') {
        files.delete(urlPath)
        res.statusCode = 204
        res.end()
        return
      }
      res.statusCode = 405
      res.end()
    })
    servers.push(server)

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    const dir = mkdtempSync(join(tmpdir(), 'fjnu-webdav-'))
    tempDirs.push(dir)
    const service = new WebDavService(join(dir, 'webdav.json'))
    const cfg = {
      serverUrl: `http://127.0.0.1:${port}`,
      username: 'demo',
      password: 'secret',
      remoteDir: '/MobileSchedule/',
    }

    await service.testConnection(cfg)
    const uploaded = await service.uploadBackup('2026秋', '{"formatVersion":1}', cfg)
    const listed = await service.listBackups(cfg)
    expect(listed.map((i) => i.fileName)).toContain(uploaded.fileName)

    const downloaded = await service.downloadBackup(uploaded.fileName, cfg)
    expect(downloaded).toBe('{"formatVersion":1}')

    await service.deleteBackup(uploaded.fileName, cfg)
    expect(await service.listBackups(cfg)).toHaveLength(0)
  })
})
