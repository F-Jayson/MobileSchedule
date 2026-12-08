import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'
import type { WebDavBackupItem, WebDavConfig } from '@fjnu-schedule/core'

export type { WebDavBackupItem, WebDavConfig }

interface PersistedWebDavConfig {
  serverUrl: string
  username: string
  passwordEncryptedBase64: string | null
  remoteDir: string
}

const BACKUP_PREFIX = 'backup_semester_'

function normalizeRemoteDir(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '/') return '/MobileSchedule/'
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withLead.endsWith('/') ? withLead : `${withLead}/`
}

function buildAuthHeader(username: string, password: string): string {
  const token = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
  return `Basic ${token}`
}

/** 纯 JS 安全解析 WebDAV PROPFIND multistatus XML（不启用任何外部实体，免疫 XXE） */
export function parseWebDavMultiStatusXml(xml: string): WebDavBackupItem[] {
  const items: WebDavBackupItem[] = []
  const responseRegex = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  let match: RegExpExecArray | null

  while ((match = responseRegex.exec(xml)) !== null) {
    const block = match[1]
    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(block)
    if (isCollection) continue

    const hrefMatch = /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i.exec(block)
    const href = hrefMatch?.[1]?.trim() ?? ''
    if (!href) continue

    const rawName = decodeURIComponent(href.replace(/\/+$/, '').split('/').pop() ?? '')
    if (!rawName.startsWith(BACKUP_PREFIX) || !rawName.endsWith('.json')) continue

    const lenMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i.exec(
        block,
      )
    const modMatch =
      /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i.exec(
        block,
      )

    items.push({
      fileName: rawName,
      href,
      contentLength: lenMatch ? Number(lenMatch[1]) : 0,
      lastModified: modMatch?.[1]?.trim() ?? null,
    })
  }

  return items.sort((a, b) => b.fileName.localeCompare(a.fileName))
}

/**
 * WebDAV 云同步服务（主进程直连，无浏览器 CORS 限制）。
 * 密码优先通过 Electron safeStorage（Windows DPAPI / macOS Keychain）系统级加密存储；
 * 当系统加密不可用时不落盘明文，仅在本次运行内存中保留。
 */
export class WebDavService {
  private memoryPassword = ''

  constructor(private readonly configFilePath: string) {}

  getConfig(): WebDavConfig {
    if (!existsSync(this.configFilePath)) {
      return {
        serverUrl: '',
        username: '',
        password: this.memoryPassword,
        remoteDir: '/MobileSchedule/',
      }
    }
    try {
      const raw = JSON.parse(readFileSync(this.configFilePath, 'utf8')) as PersistedWebDavConfig
      let password = this.memoryPassword
      if (raw.passwordEncryptedBase64 && this.canUseSafeStorage()) {
        const encrypted = Buffer.from(raw.passwordEncryptedBase64, 'base64')
        password = safeStorage.decryptString(encrypted)
      }
      return {
        serverUrl: raw.serverUrl ?? '',
        username: raw.username ?? '',
        password,
        remoteDir: normalizeRemoteDir(raw.remoteDir ?? '/MobileSchedule/'),
      }
    } catch {
      return {
        serverUrl: '',
        username: '',
        password: this.memoryPassword,
        remoteDir: '/MobileSchedule/',
      }
    }
  }

  saveConfig(config: WebDavConfig): { persistedPasswordSecurely: boolean } {
    const normalized: WebDavConfig = {
      serverUrl: config.serverUrl.trim().replace(/\/+$/, ''),
      username: config.username.trim(),
      password: config.password,
      remoteDir: normalizeRemoteDir(config.remoteDir),
    }
    this.memoryPassword = normalized.password

    let passwordEncryptedBase64: string | null = null
    let persistedPasswordSecurely = false
    if (normalized.password && this.canUseSafeStorage()) {
      passwordEncryptedBase64 = safeStorage.encryptString(normalized.password).toString('base64')
      persistedPasswordSecurely = true
    }

    mkdirSync(dirname(this.configFilePath), { recursive: true })
    const payload: PersistedWebDavConfig = {
      serverUrl: normalized.serverUrl,
      username: normalized.username,
      passwordEncryptedBase64,
      remoteDir: normalized.remoteDir,
    }
    writeFileSync(this.configFilePath, JSON.stringify(payload, null, 2), 'utf8')
    return { persistedPasswordSecurely }
  }

  async testConnection(config: WebDavConfig = this.getConfig()): Promise<void> {
    this.assertConfigured(config)
    const url = config.serverUrl.trim().replace(/\/+$/, '')
    const res = await fetch(url, {
      method: 'PROPFIND',
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
        Depth: '0',
      },
    })
    if (res.status === 401) throw new Error('WebDAV 用户名或应用密码错误 (HTTP 401)')
    if (res.status === 403) throw new Error('WebDAV 权限不足 (HTTP 403)')
    if (![200, 204, 207, 404].includes(res.status)) {
      throw new Error(`WebDAV 服务器返回异常状态码 HTTP ${res.status}`)
    }
    await this.ensureRemoteDir(config)
  }

  async ensureRemoteDir(config: WebDavConfig): Promise<void> {
    const segments = normalizeRemoteDir(config.remoteDir).split('/').filter(Boolean)
    let current = config.serverUrl.trim().replace(/\/+$/, '')
    for (const seg of segments) {
      current = `${current}/${encodeURIComponent(seg)}`
      const res = await fetch(current, {
        method: 'MKCOL',
        headers: {
          Authorization: buildAuthHeader(config.username, config.password),
        },
      })
      if (![200, 201, 204, 405].includes(res.status)) {
        const probe = await fetch(current, {
          method: 'PROPFIND',
          headers: {
            Authorization: buildAuthHeader(config.username, config.password),
            Depth: '0',
          },
        })
        if (![200, 204, 207].includes(probe.status)) {
          throw new Error(`创建 WebDAV 远程目录失败 (HTTP ${res.status})`)
        }
      }
    }
  }

  async uploadBackup(
    semesterDisplayName: string,
    jsonContent: string,
    config: WebDavConfig = this.getConfig(),
  ): Promise<WebDavBackupItem> {
    this.assertConfigured(config)
    await this.ensureRemoteDir(config)
    const safeName = semesterDisplayName.replace(/[\\/:*?"<>|\s]+/g, '_')
    const now = new Date()
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate(),
    ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes(),
    ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
    const fileName = `${BACKUP_PREFIX}${safeName}_${stamp}.json`
    const fileUrl = `${config.serverUrl.trim().replace(/\/+$/, '')}${normalizeRemoteDir(
      config.remoteDir,
    )}${encodeURIComponent(fileName)}`

    const res = await fetch(fileUrl, {
      method: 'PUT',
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: jsonContent,
    })
    if (![200, 201, 204].includes(res.status)) {
      throw new Error(`上传至 WebDAV 失败 (HTTP ${res.status})`)
    }
    return {
      fileName,
      href: fileUrl,
      contentLength: Buffer.byteLength(jsonContent, 'utf8'),
      lastModified: now.toUTCString(),
    }
  }

  async listBackups(config: WebDavConfig = this.getConfig()): Promise<WebDavBackupItem[]> {
    this.assertConfigured(config)
    const collectionUrl = `${config.serverUrl.trim().replace(/\/+$/, '')}${normalizeRemoteDir(
      config.remoteDir,
    )}`
    const res = await fetch(collectionUrl, {
      method: 'PROPFIND',
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
        Depth: '1',
      },
    })
    if (res.status === 404) return []
    if (res.status === 401) throw new Error('WebDAV 鉴权失败 (HTTP 401)')
    if (![200, 207].includes(res.status)) {
      throw new Error(`拉取云端备份列表失败 (HTTP ${res.status})`)
    }
    const xml = await res.text()
    return parseWebDavMultiStatusXml(xml)
  }

  async downloadBackup(fileName: string, config: WebDavConfig = this.getConfig()): Promise<string> {
    this.assertConfigured(config)
    const fileUrl = `${config.serverUrl.trim().replace(/\/+$/, '')}${normalizeRemoteDir(
      config.remoteDir,
    )}${encodeURIComponent(fileName)}`
    const res = await fetch(fileUrl, {
      method: 'GET',
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
      },
    })
    if (!res.ok) {
      throw new Error(`下载云端备份失败 (HTTP ${res.status})`)
    }
    return await res.text()
  }

  async deleteBackup(fileName: string, config: WebDavConfig = this.getConfig()): Promise<void> {
    this.assertConfigured(config)
    const fileUrl = `${config.serverUrl.trim().replace(/\/+$/, '')}${normalizeRemoteDir(
      config.remoteDir,
    )}${encodeURIComponent(fileName)}`
    const res = await fetch(fileUrl, {
      method: 'DELETE',
      headers: {
        Authorization: buildAuthHeader(config.username, config.password),
      },
    })
    if (![200, 204, 404].includes(res.status)) {
      throw new Error(`删除云端备份失败 (HTTP ${res.status})`)
    }
  }

  private assertConfigured(config: WebDavConfig): void {
    if (!config.serverUrl.trim() || !config.username.trim() || !config.password) {
      throw new Error('请填写完整的 WebDAV 服务器地址、用户名及应用密码')
    }
  }

  private canUseSafeStorage(): boolean {
    try {
      return Boolean(safeStorage && safeStorage.isEncryptionAvailable())
    } catch {
      return false
    }
  }
}
