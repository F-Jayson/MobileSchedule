import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DesktopDatabase } from '../src/db/database.js'
import { LATEST_SCHEMA_VERSION, SCHEMA_COLUMN_SPECS } from '../src/db/schema.js'

const createdDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-migration-'))
  createdDirs.push(dir)
  return join(dir, 'schedule.sqlite')
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function tableColumns(db: DesktopDatabase, table: string): { name: string; pk: number }[] {
  return db.all<{ name: string; pk: number }>(`PRAGMA table_info(${table})`)
}

describe('DesktopDatabase · 结构迁移', () => {
  it('新建库直接到最新版本，且列清单与对账清单一致', async () => {
    const db = await DesktopDatabase.open(makeDbPath(), { preferEngine: 'sql.js' })
    expect(db.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION)

    for (const [table, specs] of Object.entries(SCHEMA_COLUMN_SPECS)) {
      const actual = tableColumns(db, table)
        .filter((column) => column.pk === 0)
        .map((column) => column.name)
        .sort()
      const expected = specs.map((spec) => spec.name).sort()
      expect(actual, `表 ${table} 的列与 SCHEMA_COLUMN_SPECS 不一致`).toEqual(expected)
    }
    db.close()
  })

  it('历史库缺少的列会被结构对账补齐，并把版本号抬到最新', async () => {
    const dbPath = makeDbPath()

    const first = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(
      tableColumns(first, 'semester_configs').some((column) => column.name === 'revision'),
    ).toBe(true)
    // 模拟 v2 历史库：列被旧版本漏建，版本号停在 2
    first.run('ALTER TABLE semester_configs DROP COLUMN revision')
    first.run("UPDATE schema_meta SET value = '2' WHERE key = 'schema_version'")
    first.close()

    const second = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(second.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION)
    expect(
      tableColumns(second, 'semester_configs').some((column) => column.name === 'revision'),
    ).toBe(true)
    second.close()
  })

  it('删除课程时级联清理指向它的调休/取消规则', async () => {
    const db = await DesktopDatabase.open(makeDbPath(), { preferEngine: 'sql.js' })
    db.run('INSERT INTO semesters (display_name) VALUES (?)', ['2026-2027 学年第 1 学期'])
    const semesterId = db.get<{ id: number }>('SELECT id FROM semesters')!.id
    db.run(
      `INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id, origin_type)
       VALUES (?, ?, ?, ?, ?, 'MANUAL')`,
      ['数据结构', 1, 1, 2, semesterId],
    )
    const courseId = db.get<{ id: number }>('SELECT id FROM courses')!.id
    db.run(
      `INSERT INTO schedule_overrides (semester_id, override_type, target_course_id, created_at)
       VALUES (?, 'CANCEL_COURSE', ?, ?)`,
      [semesterId, courseId, Date.now()],
    )
    expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM schedule_overrides')!.count).toBe(1)

    db.run('DELETE FROM courses WHERE id = ?', [courseId])

    expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM schedule_overrides')!.count).toBe(0)
    db.close()
  })

  it('升级时清理历史遗留的悬空覆盖规则', async () => {
    const dbPath = makeDbPath()

    const first = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    first.run('INSERT INTO semesters (display_name) VALUES (?)', ['2026-2027 学年第 1 学期'])
    const semesterId = first.get<{ id: number }>('SELECT id FROM semesters')!.id
    // 关掉触发器，模拟旧版本（无触发器、无外键）留下的悬空记录
    first.run('DROP TRIGGER IF EXISTS trg_courses_prune_overrides')
    first.run(
      `INSERT INTO schedule_overrides (semester_id, override_type, target_course_id, created_at)
       VALUES (?, 'RESCHEDULE_COURSE', 999999, ?)`,
      [semesterId, Date.now()],
    )
    first.run("UPDATE schema_meta SET value = '2' WHERE key = 'schema_version'")
    first.close()

    const second = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(
      second.get<{ count: number }>(
        'SELECT COUNT(*) AS count FROM schedule_overrides WHERE target_course_id = 999999',
      )!.count,
    ).toBe(0)
    // 触发器随迁移重建
    expect(
      second.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_courses_prune_overrides'",
      )?.name,
    ).toBe('trg_courses_prune_overrides')
    second.close()
  })

  it('拒绝打开结构版本高于当前应用的数据库', async () => {
    const dbPath = makeDbPath()
    const first = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    first.run("UPDATE schema_meta SET value = '99' WHERE key = 'schema_version'")
    first.close()

    await expect(DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })).rejects.toThrow(
      /高于当前应用/,
    )
  })
})
