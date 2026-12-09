import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openSqliteAdapter } from '../src/db/database.js'

const createdDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-adapter-'))
  createdDirs.push(dir)
  return join(dir, 'auth.sqlite')
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('openSqliteAdapter · 共享适配器工厂', () => {
  it('persistDebounceMs 为 0 时每条语句后立即落盘', async () => {
    const dbPath = makeDbPath()
    const { adapter } = await openSqliteAdapter(dbPath, {
      preferEngine: 'sql.js',
      persistDebounceMs: 0,
    })

    adapter.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL)')
    adapter.run('INSERT INTO probe (value) VALUES (?)', ['立刻落盘'])

    // 不调用 flush、不关闭连接，直接读文件：认证库依赖「语句执行完即持久」的语义。
    const onDisk = readFileSync(dbPath)
    expect(onDisk.byteLength).toBeGreaterThan(0)

    const reopened = await openSqliteAdapter(dbPath, {
      preferEngine: 'sql.js',
      persistDebounceMs: 0,
    })
    expect(reopened.adapter.all<{ value: string }>('SELECT value FROM probe')).toEqual([
      { value: '立刻落盘' },
    ])
    adapter.close()
    reopened.adapter.close()
  })

  it('回退到 sql.js 前拒绝存在未合并 WAL 的库', async () => {
    const dbPath = makeDbPath()
    const first = await openSqliteAdapter(dbPath, { preferEngine: 'sql.js' })
    first.adapter.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY)')
    first.adapter.close()

    // 模拟「better-sqlite3 崩溃后留下未合并 WAL」：非空 -wal 意味着已提交事务不在主库文件里。
    writeFileSync(`${dbPath}-wal`, Buffer.from([1, 2, 3, 4]))

    await expect(openSqliteAdapter(dbPath, { preferEngine: 'sql.js' })).rejects.toThrow(
      /未合并的 WAL/,
    )
    // 原库与 WAL 都不应被改写，用户仍可用 better-sqlite3 恢复。
    expect(existsSync(`${dbPath}-wal`)).toBe(true)
    expect(readFileSync(`${dbPath}-wal`)).toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('fallbackReason 在强制 sql.js 时为 null，且适配器自带语句缓存与关闭保护', async () => {
    const dbPath = makeDbPath()
    const { adapter, fallbackReason } = await openSqliteAdapter(dbPath, {
      preferEngine: 'sql.js',
    })
    expect(fallbackReason).toBeNull()
    expect(adapter.engine).toBe('sql.js')

    adapter.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL)')
    adapter.run('INSERT INTO probe (value) VALUES (?)', ['缓存命中'])
    expect(adapter.get<{ value: string }>('SELECT value FROM probe WHERE id = 1')).toEqual({
      value: '缓存命中',
    })

    adapter.close()
    expect(() => adapter.get('SELECT 1 AS ok')).toThrow(/数据库连接已关闭/)
  })
})
