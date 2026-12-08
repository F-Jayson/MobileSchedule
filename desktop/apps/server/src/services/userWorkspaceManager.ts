import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DesktopDatabase,
  DesktopSettingsStore,
  EffectiveScheduleService,
  ImportCoordinator,
  ScheduleChangeBus,
  ScheduleRepository,
} from '@fjnu-schedule/storage'
import { ServerWebDavService } from './serverWebDavService.js'

export interface UserWorkspace {
  readonly userId: number
  readonly db: DesktopDatabase
  readonly changeBus: ScheduleChangeBus
  readonly repository: ScheduleRepository
  readonly importCoordinator: ImportCoordinator
  readonly effectiveSchedule: EffectiveScheduleService
  readonly settingsStore: DesktopSettingsStore
  readonly webDavService: ServerWebDavService
  lastUsedAt: number
}

function resolveWebDavSecret(dataDir: string, explicitSecret: string | null): string {
  if (explicitSecret) return explicitSecret
  mkdirSync(dataDir, { recursive: true })
  const keyFile = join(dataDir, '.webdav-secret')
  if (existsSync(keyFile)) {
    const existing = readFileSync(keyFile, 'utf8').trim()
    if (existing.length >= 32) return existing
  }
  const generated = randomBytes(32).toString('hex')
  writeFileSync(keyFile, generated, { encoding: 'utf8', mode: 0o600 })
  return generated
}

/**
 * 多用户隔离工作区管理器：
 * 每位统一账号用户拥有独立 SQLite 文件（data/users/user_<id>.sqlite），
 * 零跨用户 SQL 串表风险，复用 @fjnu-schedule/storage 完整 12 表仓储与事务逻辑。
 */
export class UserWorkspaceManager {
  private readonly usersDir: string
  private readonly webDavSecret: string
  private readonly cache = new Map<number, UserWorkspace>()
  private readonly opening = new Map<number, Promise<UserWorkspace>>()

  constructor(
    dataDir: string,
    private readonly maxOpenHandles: number,
    explicitWebDavSecret: string | null,
    private readonly onWorkspaceOpened?: (ws: UserWorkspace) => void,
  ) {
    this.usersDir = join(dataDir, 'users')
    mkdirSync(this.usersDir, { recursive: true })
    this.webDavSecret = resolveWebDavSecret(dataDir, explicitWebDavSecret)
  }

  async getForUser(userId: number): Promise<UserWorkspace> {
    const existing = this.cache.get(userId)
    if (existing) {
      existing.lastUsedAt = Date.now()
      // 刷新 Map 顺序实现 LRU
      this.cache.delete(userId)
      this.cache.set(userId, existing)
      return existing
    }

    const pending = this.opening.get(userId)
    if (pending) return pending

    const promise = this.openWorkspace(userId).finally(() => {
      this.opening.delete(userId)
    })
    this.opening.set(userId, promise)
    return promise
  }

  private async openWorkspace(userId: number): Promise<UserWorkspace> {
    const userDir = join(this.usersDir, `user_${userId}`)
    mkdirSync(userDir, { recursive: true })
    const dbPath = join(userDir, 'schedule.sqlite')
    const db = await DesktopDatabase.open(dbPath)
    const changeBus = new ScheduleChangeBus()
    const repository = new ScheduleRepository(db, changeBus)
    const importCoordinator = new ImportCoordinator(db, repository, changeBus)
    const effectiveSchedule = new EffectiveScheduleService(repository)
    const settingsStore = new DesktopSettingsStore(db, changeBus)
    const webDavService = new ServerWebDavService(
      join(userDir, 'webdav-config.json'),
      `${this.webDavSecret}:user:${userId}`,
    )

    const workspace: UserWorkspace = {
      userId,
      db,
      changeBus,
      repository,
      importCoordinator,
      effectiveSchedule,
      settingsStore,
      webDavService,
      lastUsedAt: Date.now(),
    }

    this.cache.set(userId, workspace)
    this.onWorkspaceOpened?.(workspace)
    this.evictIfNeeded(userId)
    return workspace
  }

  private evictIfNeeded(keepUserId: number): void {
    while (this.cache.size > this.maxOpenHandles) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined || oldestKey === keepUserId) break
      const evicted = this.cache.get(oldestKey)
      this.cache.delete(oldestKey)
      if (evicted) {
        try {
          evicted.db.close()
        } catch {
          // 忽略关闭时的次生错误
        }
      }
    }
  }

  closeAll(): void {
    for (const workspace of this.cache.values()) {
      try {
        workspace.db.close()
      } catch {
        // ignore
      }
    }
    this.cache.clear()
  }
}
