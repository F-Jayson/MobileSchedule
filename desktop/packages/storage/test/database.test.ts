import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DesktopDatabase } from '../src/db/database.js'
import { LATEST_SCHEMA_VERSION } from '../src/db/schema.js'

const createdDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-db-'))
  createdDirs.push(dir)
  return join(dir, 'schedule.sqlite')
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('DesktopDatabase · sql.js 回退引擎', () => {
  it('写入后关闭再打开仍能读到数据，且不残留 WAL 附属文件', async () => {
    const dbPath = makeDbPath()

    const first = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(first.engine).toBe('sql.js')
    first.run('INSERT INTO semesters (display_name) VALUES (?)', ['2026-2027 学年第一学期'])
    first.close()

    expect(existsSync(`${dbPath}-wal`)).toBe(false)
    expect(existsSync(`${dbPath}-shm`)).toBe(false)

    const second = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    const rows = second.all<{ display_name: string }>('SELECT display_name FROM semesters')
    expect(rows.map((row) => row.display_name)).toEqual(['2026-2027 学年第一学期'])
    expect(second.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION)
    second.close()
  })

  it('导出的镜像使用 rollback journal 模式，避免后续以原生驱动打开时重放陈旧 WAL', async () => {
    const dbPath = makeDbPath()
    const db = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    db.run('INSERT INTO semesters (display_name) VALUES (?)', ['2026-2027 学年第二学期'])
    expect(db.journalMode()).toBe('delete')
    expect(db.healthCheck().journalMode).toBe('delete')
    db.close()

    // 以原生驱动重新打开：不应因为残留 WAL 而报错或丢数据。
    const native = await DesktopDatabase.open(dbPath)
    expect(native.engine).toBe('better-sqlite3')
    expect(native.journalMode()).toBe('wal')
    expect(native.countSemesters()).toBe(1)
    native.close()
  })

  it('存在未合并 WAL 时拒绝以回退引擎打开，并保留原库文件', async () => {
    const dbPath = makeDbPath()
    const seeded = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    seeded.run('INSERT INTO semesters (display_name) VALUES (?)', ['保留数据'])
    seeded.close()

    const before = statSync(dbPath).size
    writeFileSync(`${dbPath}-wal`, Buffer.alloc(4096, 7))

    await expect(DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })).rejects.toThrow(/WAL/)

    // 拒绝打开不得改写主库，也不得删除他人正在使用的 WAL。
    expect(statSync(dbPath).size).toBe(before)
    expect(existsSync(`${dbPath}-wal`)).toBe(true)
  })

  it('事务失败时完整回滚，不留下半成品数据', async () => {
    const dbPath = makeDbPath()
    const db = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })

    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO semesters (display_name) VALUES (?)', ['将被回滚'])
        throw new Error('模拟写入中断')
      }),
    ).toThrow('模拟写入中断')

    expect(db.countSemesters()).toBe(0)

    // 回滚后连接仍可正常写入并持久化。
    db.run('INSERT INTO semesters (display_name) VALUES (?)', ['回滚之后'])
    db.flush()
    db.close()

    const reopened = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(reopened.all<{ display_name: string }>('SELECT display_name FROM semesters')).toEqual([
      { display_name: '回滚之后' },
    ])
    reopened.close()
  })

  it('回退引擎同样启用外键约束', async () => {
    const dbPath = makeDbPath()
    const db = await DesktopDatabase.open(dbPath, { preferEngine: 'sql.js' })

    expect(() =>
      db.run(
        'INSERT INTO courses (name, day_of_week, start_section, end_section, semester_id) VALUES (?, ?, ?, ?, ?)',
        ['不存在的学期课程', 1, 1, 2, 999],
      ),
    ).toThrow()

    db.close()
  })
})

describe('DesktopDatabase · 原生引擎', () => {
  it('以 WAL 模式打开并报告健康状态', async () => {
    const dbPath = makeDbPath()
    const db = await DesktopDatabase.open(dbPath)
    expect(db.engine).toBe('better-sqlite3')
    expect(db.journalMode()).toBe('wal')

    const report = db.healthCheck()
    expect(report.ok).toBe(true)
    expect(report.journalMode).toBe('wal')
    expect(report.fallbackReason).toBeNull()
    db.close()
  })
})
