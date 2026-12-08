import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AuthDatabase } from '../src/db/authDatabase.js'

describe('分享码只读校验', () => {
  it('peekShareKey 不消耗使用次数，只有 redeemShareKey 才扣减', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-auth-peek-'))
    const db = await AuthDatabase.open(join(dir, 'auth.sqlite'))
    try {
      const owner = db.upsertUser({
        issuer: 'https://auth.test',
        subject: 'peek-owner',
        nickname: '同学',
        email: null,
        role: 'user',
      })
      const created = db.createShareKey({
        ownerUserId: owner.id,
        label: '同班同学',
        privacyMode: 'BUSY_ONLY',
        ttlMs: 60 * 60 * 1000,
        maxUses: 2,
      })

      // 只读校验可以反复调用，不改变已用次数
      expect(db.peekShareKey(created.key)?.owner.id).toBe(owner.id)
      expect(db.peekShareKey(created.key)?.privacyMode).toBe('BUSY_ONLY')
      expect(db.listShareKeys(owner.id)[0].usedCount).toBe(0)

      expect(db.redeemShareKey(created.key)?.owner.id).toBe(owner.id)
      expect(db.listShareKeys(owner.id)[0].usedCount).toBe(1)

      expect(db.redeemShareKey(created.key)).not.toBeNull()
      expect(db.listShareKeys(owner.id)[0].usedCount).toBe(2)

      // 达到上限后既不能再兑换，也不能再通过只读校验
      expect(db.peekShareKey(created.key)).toBeNull()
      expect(db.redeemShareKey(created.key)).toBeNull()
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('已作废与不存在的分享码都返回 null', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-auth-peek-revoke-'))
    const db = await AuthDatabase.open(join(dir, 'auth.sqlite'))
    try {
      const owner = db.upsertUser({
        issuer: 'https://auth.test',
        subject: 'peek-revoke-owner',
        nickname: '同学',
        email: null,
        role: 'user',
      })
      const created = db.createShareKey({
        ownerUserId: owner.id,
        label: '待作废',
        privacyMode: 'FULL_SCHEDULE',
        ttlMs: 60 * 60 * 1000,
        maxUses: null,
      })
      expect(db.peekShareKey(created.key)).not.toBeNull()

      expect(db.revokeShareKey(owner.id, created.summary.id)).toBe(true)
      expect(db.peekShareKey(created.key)).toBeNull()
      expect(db.peekShareKey('KB-0000-0000-0000')).toBeNull()
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
