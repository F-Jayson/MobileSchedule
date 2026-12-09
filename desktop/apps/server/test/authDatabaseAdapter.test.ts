import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthDatabase } from '../src/db/authDatabase.js'

const createdDirs: string[] = []

function makeDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-auth-adapter-'))
  createdDirs.push(dir)
  return join(dir, 'auth.sqlite')
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('AuthDatabase · 共享适配器', () => {
  it('sql.js 回退引擎下写入即时落盘，重开后用户仍在', async () => {
    const dbPath = makeDbPath()
    const first = await AuthDatabase.open(dbPath, { preferEngine: 'sql.js' })
    expect(first.engine).toBe('sql.js')

    const created = first.upsertUser({
      issuer: 'https://auth.test',
      subject: 'adapter-user',
      nickname: '同学',
      email: null,
      role: 'user',
    })
    first.createShareKey({
      ownerUserId: created.id,
      label: '同桌',
      privacyMode: 'FULL',
      ttlMs: 60 * 60 * 1000,
      maxUses: 1,
    })

    // 认证库不做落盘去抖：不关闭连接也应已经写入主库文件。
    expect(readFileSync(dbPath).byteLength).toBeGreaterThan(0)
    first.close()
    expect(existsSync(`${dbPath}-wal`)).toBe(false)
    expect(existsSync(`${dbPath}-shm`)).toBe(false)

    const second = await AuthDatabase.open(dbPath, { preferEngine: 'sql.js' })
    try {
      expect(second.countUsers()).toBe(1)
      expect(second.listShareKeys(created.id)[0]?.label).toBe('同桌')
    } finally {
      second.close()
    }
  })
})
