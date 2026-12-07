import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseCampusSnapshot, type CampusSnapshot } from '@fjnu-schedule/core'

export class CampusSnapshotStore {
  private readonly filePath: string

  constructor(private readonly dirPath: string) {
    this.filePath = join(dirPath, 'active-campus-snapshot.json')
  }

  load(): CampusSnapshot | null {
    if (!existsSync(this.filePath)) return null
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      return parseCampusSnapshot(raw)
    } catch {
      return null
    }
  }

  saveRawJson(rawJson: string): CampusSnapshot {
    const parsed = parseCampusSnapshot(rawJson)
    mkdirSync(this.dirPath, { recursive: true })
    writeFileSync(this.filePath, JSON.stringify(parsed, null, 2), 'utf8')
    return parsed
  }

  clear(): void {
    if (existsSync(this.filePath)) {
      rmSync(this.filePath, { force: true })
    }
  }
}
