import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseCampusSnapshot, type CampusSnapshot } from '@fjnu-schedule/core'

export class CampusSnapshotStore {
  private readonly filePath: string
  private readonly tempPath: string
  private lastLoadError: string | null = null

  constructor(private readonly dirPath: string) {
    this.filePath = join(dirPath, 'active-campus-snapshot.json')
    this.tempPath = `${this.filePath}.tmp`
  }

  /** 上一次 `load()` 失败的原因；文件不存在或读取成功时为 null。 */
  getLastLoadError(): string | null {
    return this.lastLoadError
  }

  load(): CampusSnapshot | null {
    if (!existsSync(this.filePath)) {
      this.lastLoadError = null
      return null
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const snapshot = parseCampusSnapshot(raw)
      this.lastLoadError = null
      return snapshot
    } catch (error) {
      // 快照只是加速用的本地缓存，损坏时降级为“无快照”，但保留原因便于界面提示与排障。
      this.lastLoadError = error instanceof Error ? error.message : String(error)
      return null
    }
  }

  saveRawJson(rawJson: string): CampusSnapshot {
    const parsed = parseCampusSnapshot(rawJson)
    mkdirSync(this.dirPath, { recursive: true })
    // 先写临时文件再原子改名：写入中途崩溃时旧快照仍完整，避免留下半截 JSON。
    writeFileSync(this.tempPath, JSON.stringify(parsed, null, 2), 'utf8')
    renameSync(this.tempPath, this.filePath)
    this.lastLoadError = null
    return parsed
  }

  clear(): void {
    rmSync(this.tempPath, { force: true })
    if (existsSync(this.filePath)) {
      rmSync(this.filePath, { force: true })
    }
    this.lastLoadError = null
  }
}
