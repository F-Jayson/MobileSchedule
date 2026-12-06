import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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
  it('initializes schema v2, persists records across reopen, and reports healthy status', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-desktop-db-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'test.db')

    const db = await DesktopDatabase.open(dbPath)
    try {
      expect(['better-sqlite3', 'sql.js']).toContain(db.engine)
      expect(db.getSchemaVersion()).toBe(2)
      expect(db.countSemesters()).toBe(0)

      const insert = db.run('INSERT INTO semesters (display_name) VALUES (?)', [
        '2026-2027 学年第 1 学期',
      ])
      expect(insert.changes).toBe(1)
      expect(db.countSemesters()).toBe(1)

      const health = db.healthCheck()
      expect(health.ok).toBe(true)
      expect(health.schemaVersion).toBe(2)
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
