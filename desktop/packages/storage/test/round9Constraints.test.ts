import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DesktopDatabase } from '../src/db/database.js'
import { DesktopSettingsStore } from '../src/repo/desktopSettingsStore.js'
import { ScheduleChangeBus } from '../src/bus/scheduleChangeBus.js'

const createdDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-round9-'))
  createdDirs.push(dir)
  return join(dir, 'schedule.sqlite')
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function openDb() {
  const db = await DesktopDatabase.open(makeDbPath(), { preferEngine: 'sql.js' })
  db.run('INSERT INTO semesters (display_name) VALUES (?)', ['2026-2027 学年第 1 学期'])
  const semesterId = db.get<{ id: number }>('SELECT id FROM semesters')!.id
  return { db, semesterId }
}

describe('库级业务不变式（v4 触发器）', () => {
  it('拒绝星期越界的课程', async () => {
    const { db, semesterId } = await openDb()
    expect(() =>
      db.run(
        'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
        ['越界星期', 9, 1, 2, semesterId],
      ),
    ).toThrow(/星期或节次不合法/)
    db.close()
  })

  it('拒绝结束节次小于开始节次的课程，也拒绝把已有课程改成非法值', async () => {
    const { db, semesterId } = await openDb()
    expect(() =>
      db.run(
        'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
        ['节次倒序', 1, 4, 2, semesterId],
      ),
    ).toThrow(/星期或节次不合法/)

    db.run(
      'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
      ['合法课程', 2, 1, 2, semesterId],
    )
    const courseId = db.get<{ id: number }>('SELECT id FROM courses')!.id
    expect(() =>
      db.run('UPDATE courses SET day_of_week = 0 WHERE id = ?', [courseId]),
    ).toThrow(/星期或节次不合法/)
    db.close()
  })

  it('拒绝周次越界的 course_weeks', async () => {
    const { db, semesterId } = await openDb()
    db.run(
      'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
      ['数据结构', 1, 1, 2, semesterId],
    )
    const courseId = db.get<{ id: number }>('SELECT id FROM courses')!.id
    expect(() =>
      db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, 61]),
    ).toThrow(/周次必须在 1-60 之间/)
    db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, 20])
    db.close()
  })

  it('升级到 v4 时把存量脏数据修正到合法范围', async () => {
    const dbPath = makeDbPath()
    const first = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    first.run('INSERT INTO semesters (display_name) VALUES (?)', ['历史学期'])
    const semesterId = first.get<{ id: number }>('SELECT id FROM semesters')!.id
    // 模拟 v3 时代的脏数据：绕过触发器直接写库（先删触发器再写）
    first.run('DROP TRIGGER trg_courses_validate_insert')
    first.run('DROP TRIGGER trg_courses_validate_update')
    first.run('DROP TRIGGER trg_course_weeks_validate_insert')
    first.run(
      'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
      ['脏数据', 9, 0, 0, semesterId],
    )
    const courseId = first.get<{ id: number }>('SELECT id FROM courses')!.id
    first.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, 99])
    first.run("UPDATE schema_meta SET value = '3' WHERE key = 'schema_version'")
    first.close()

    const second = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    const repaired = second.get<{ day_of_week: number; start_section: number; end_section: number }>(
      'SELECT day_of_week, start_section, end_section FROM courses WHERE id = ?',
      [courseId],
    )!
    expect(repaired.day_of_week).toBe(7)
    expect(repaired.start_section).toBe(1)
    expect(repaired.end_section).toBe(1)
    expect(second.get<{ count: number }>('SELECT COUNT(*) AS count FROM course_weeks')!.count).toBe(0)
    second.close()
  })
})

describe('桌面偏好写入（v4 同事务读改写）', () => {
  it('连续写入不同字段时不会互相覆盖', async () => {
    const { db } = await openDb()
    const store = new DesktopSettingsStore(db, new ScheduleChangeBus())
    store.updatePreferences({ reminderAdvanceMinutes: 25 })
    store.updatePreferences({ widgetOpacity: 0.6 })
    const preferences = store.getPreferences()
    expect(preferences.reminderAdvanceMinutes).toBe(25)
    expect(preferences.widgetOpacity).toBe(0.6)
    db.close()
  })
})
