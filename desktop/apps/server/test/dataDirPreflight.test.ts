import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ensureDataDirWritable } from '../src/services/dataDirPreflight.js'

describe('数据目录启动自检', () => {
  it('目录不存在时自动创建，并清理探针文件', () => {
    const root = mkdtempSync(join(tmpdir(), 'fjnu-datadir-'))
    try {
      const target = join(root, 'nested', 'data')
      ensureDataDirWritable(target)
      expect(readdirSync(target)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('路径被同名文件占用时抛出可读错误', () => {
    const root = mkdtempSync(join(tmpdir(), 'fjnu-datadir-'))
    try {
      const blocked = join(root, 'data')
      writeFileSync(blocked, 'not a directory')
      expect(() => ensureDataDirWritable(blocked)).toThrow(/数据目录不可写/)
      expect(() => ensureDataDirWritable(blocked)).toThrow(/chown -R 1000:1000/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
