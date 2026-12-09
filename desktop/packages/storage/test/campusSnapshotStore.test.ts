import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { CampusSnapshotStore } from '../src/repo/campusSnapshotStore'

const dirs: string[] = []

function createStore(): { store: CampusSnapshotStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'campus-snapshot-'))
  dirs.push(dir)
  return { store: new CampusSnapshotStore(dir), dir }
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('CampusSnapshotStore', () => {
  it('写入后读取到同一份快照，且不留下临时文件', () => {
    const { store, dir } = createStore()
    const saved = store.saveRawJson(JSON.stringify({ rooms: [], occupancy: {}, sourceDigest: 'abc' }))

    expect(saved.sourceDigest).toBe('abc')
    expect(existsSync(join(dir, 'active-campus-snapshot.json.tmp'))).toBe(false)

    const loaded = store.load()
    expect(loaded?.sourceDigest).toBe('abc')
    expect(store.getLastLoadError()).toBeNull()
  })

  it('文件损坏时降级为 null 并记录原因，不抛异常', () => {
    const { store, dir } = createStore()
    store.saveRawJson(JSON.stringify({ rooms: [], occupancy: {} }))
    writeFileSync(join(dir, 'active-campus-snapshot.json'), '{ 不是 JSON', 'utf8')

    expect(store.load()).toBeNull()
    expect(store.getLastLoadError()).toContain('JSON')

    // 原文件保留，便于排障
    expect(readFileSync(join(dir, 'active-campus-snapshot.json'), 'utf8')).toBe('{ 不是 JSON')
  })

  it('结构不符时给出格式校验失败原因', () => {
    const { store, dir } = createStore()
    writeFileSync(join(dir, 'active-campus-snapshot.json'), JSON.stringify({ rooms: 'oops' }), 'utf8')

    expect(store.load()).toBeNull()
    expect(store.getLastLoadError()).toContain('格式校验失败')
  })

  it('clear 删除快照与临时文件并清空错误状态', () => {
    const { store, dir } = createStore()
    store.saveRawJson(JSON.stringify({ rooms: [], occupancy: {} }))
    store.clear()

    expect(existsSync(join(dir, 'active-campus-snapshot.json'))).toBe(false)
    expect(existsSync(join(dir, 'active-campus-snapshot.json.tmp'))).toBe(false)
    expect(store.getLastLoadError()).toBeNull()
    expect(store.load()).toBeNull()
  })
})
