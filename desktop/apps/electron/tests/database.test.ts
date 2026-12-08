import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LATEST_SCHEMA_VERSION } from '@fjnu-schedule/storage'
import { DesktopDatabase } from '../src/main/db/database.js'
import { ScheduleChangeBus } from '../src/main/bus/scheduleChangeBus.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('DesktopDatabase and ScheduleChangeBus', () => {
  it('initializes the latest schema, persists records across reopen, and reports healthy status', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-desktop-db-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'test.db')

    const db = await DesktopDatabase.open(dbPath)
    try {
      expect(['better-sqlite3', 'sql.js']).toContain(db.engine)
      // 断言「当前最新版本」而不是写死数字：结构升级时这条测试仍然有意义
      expect(db.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION)
      expect(db.countSemesters()).toBe(0)

      const insert = db.run('INSERT INTO semesters (display_name) VALUES (?)', [
        '2026-2027 学年第 1 学期',
      ])
      expect(insert.changes).toBe(1)
      expect(db.countSemesters()).toBe(1)

      const health = db.healthCheck()
      expect(health.ok).toBe(true)
      expect(health.schemaVersion).toBe(LATEST_SCHEMA_VERSION)
    } finally {
      db.close()
    }

    const reopened = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    try {
      expect(reopened.engine).toBe('sql.js')
      expect(reopened.countSemesters()).toBe(1)
      const row = reopened.get<{ display_name: string }>(
        'SELECT display_name FROM semesters LIMIT 1',
      )
      expect(row?.display_name).toBe('2026-2027 学年第 1 学期')
    } finally {
      reopened.close()
    }
  })

  it('broadcasts ScheduleChangeBus events and supports unsubscribe', () => {
    const bus = new ScheduleChangeBus()
    const received: string[] = []
    const unsubscribe = bus.subscribe((event) => {
      received.push(`${event.topic}:${event.semesterId ?? 'none'}`)
    })

    bus.emitChange('course', 1)
    unsubscribe()
    bus.emitChange('settings', null)

    expect(received).toEqual(['course:1'])
  })
})
