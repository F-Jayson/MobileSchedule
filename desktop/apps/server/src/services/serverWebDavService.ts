import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { WebDavBackupItem, WebDavConfig } from '@fjnu-schedule/core'

const BACKUP_PREFIX = 'backup_semester_'

/** 元数据类请求（PROPFIND/MKCOL/DELETE）的超时时间。 */
const WEBDAV_TIMEOUT_MS = 15_000
/** 上传/下载按体积放宽，但仍必须有上限，避免远端挂起时长期占用请求。 */
const WEBDAV_TRANSFER_TIMEOUT_MS = 60_000

/**
 * 带超时的 fetch 包装。
 *
 * 远端 WebDAV 可能因 DNS 黑洞、TLS 握手卡住或服务端不响应而永久挂起，
 * 没有超时会让 Express 请求线程被无限占用（用户只能重启服务端）。
 */
async function fetchWebDav(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = WEBDAV_TIMEOUT_MS, ...rest } = init
  try {
    return await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new Error(
        `WebDAV 服务器无响应（超过 ${Math.round(timeoutMs / 1000)} 秒），请检查网络或服务器状态后重试`,
      )
    }
    throw error
  }
}


interface PersistedWebDavConfig {
  serverUrl: string
  username: string
  passwordEncryptedBase64: string | null
  remoteDir: string
}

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

function isDisallowedWebDavHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true
    }
  }
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true
  }
  return false
}

function assertSafeWebDavUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('WebDAV 服务器地址格式无效')
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('服务端 WebDAV 仅支持 HTTPS 地址')
  }
  if (isDisallowedWebDavHost(parsed.hostname)) {
    throw new Error('不允许连接内网或本机 WebDAV 地址')
  }
  return parsed
}

export function parseWebDavMultiStatusXml(xml: string): WebDavBackupItem[] {
  const items: WebDavBackupItem[] = []
  const responseRegex =
    /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
  let match: RegExpExecArray | null

  while ((match = responseRegex.exec(xml)) !== null) {
    const block = match[1]
    if (/<(?:[a-zA-Z0-9_-]+:)?collection\b/i.test(block)) continue

    const hrefMatch =
      /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i.exec(block)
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

export class ServerWebDavService {
  private readonly key: Buffer

  constructor(
    private readonly configFilePath: string,
    secretSeed: string,
  ) {
    this.key = createHash('sha256').update(secretSeed).digest()
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return Buffer.concat([iv, tag, encrypted]).toString('base64')
  }

  private decrypt(encoded: string): string {
    const buf = Buffer.from(encoded, 'base64')
    if (buf.length < 28) return ''
    const iv = buf.subarray(0, 12)
    const tag = buf.subarray(12, 28)
    const ciphertext = buf.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  }

  getConfig(): WebDavConfig {
    if (!existsSync(this.configFilePath)) {
      return { serverUrl: '', username: '', password: '', remoteDir: '/MobileSchedule/' }
    }
    try {
      const raw = JSON.parse(readFileSync(this.configFilePath, 'utf8')) as PersistedWebDavConfig
      const password = raw.passwordEncryptedBase64 ? this.decrypt(raw.passwordEncryptedBase64) : ''
      return {
        serverUrl: raw.serverUrl ?? '',
        username: raw.username ?? '',
        password,
        remoteDir: normalizeRemoteDir(raw.remoteDir ?? '/MobileSchedule/'),
      }
    } catch {
      return { serverUrl: '', username: '', password: '', remoteDir: '/MobileSchedule/' }
    }
  }

  saveConfig(config: WebDavConfig): { persistedPasswordSecurely: boolean } {
    const trimmedUrl = config.serverUrl.trim().replace(/\/+$/, '')
    if (trimmedUrl) {
      assertSafeWebDavUrl(trimmedUrl)
    }
    const normalized: WebDavConfig = {
      serverUrl: trimmedUrl,
      username: config.username.trim(),
      password: config.password,
      remoteDir: normalizeRemoteDir(config.remoteDir),
    }
    const payload: PersistedWebDavConfig = {
      serverUrl: normalized.serverUrl,
      username: normalized.username,
      passwordEncryptedBase64: normalized.password ? this.encrypt(normalized.password) : null,
      remoteDir: normalized.remoteDir,
    }
    mkdirSync(dirname(this.configFilePath), { recursive: true })
    writeFileSync(this.configFilePath, JSON.stringify(payload, null, 2), 'utf8')
    return { persistedPasswordSecurely: Boolean(payload.passwordEncryptedBase64) }
  }

  private resolveTarget(override?: Partial<WebDavConfig>): WebDavConfig {
    const stored = this.getConfig()
    const merged: WebDavConfig = {
      serverUrl: (override?.serverUrl ?? stored.serverUrl).trim().replace(/\/+$/, ''),
      username: (override?.username ?? stored.username).trim(),
      password: override?.password ?? stored.password,
      remoteDir: normalizeRemoteDir(override?.remoteDir ?? stored.remoteDir),
    }
    if (!merged.serverUrl || !merged.username || !merged.password) {
      throw new Error('请先完整填写 WebDAV 服务器地址、账号与密码')
    }
    assertSafeWebDavUrl(merged.serverUrl)
    return merged
  }

  private buildRemoteUrl(cfg: WebDavConfig, fileName?: string): string {
    const base = cfg.serverUrl.replace(/\/+$/, '')
    const dir = normalizeRemoteDir(cfg.remoteDir)
    return fileName ? `${base}${dir}${encodeURIComponent(fileName)}` : `${base}${dir}`
  }

  async ensureRemoteDirectory(cfg: WebDavConfig): Promise<void> {
    const dirUrl = this.buildRemoteUrl(cfg)
    const res = await fetchWebDav(dirUrl, {
      method: 'MKCOL',
      headers: { Authorization: buildAuthHeader(cfg.username, cfg.password) },
    })
    if (![200, 201, 204, 301, 405].includes(res.status)) {
      throw new Error(`创建远端 WebDAV 目录失败（HTTP ${res.status}）`)
    }
  }

  async testConnection(override?: Partial<WebDavConfig>): Promise<{ ok: boolean; message: string }> {
    const cfg = this.resolveTarget(override)
    const res = await fetchWebDav(this.buildRemoteUrl(cfg), {
      method: 'PROPFIND',
      headers: {
        Authorization: buildAuthHeader(cfg.username, cfg.password),
        Depth: '0',
      },
    })
    if (res.status === 404) {
      await this.ensureRemoteDirectory(cfg)
      return { ok: true, message: '连接成功，已自动创建远端备份目录' }
    }
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, message: `连接成功（HTTP ${res.status}）` }
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: 'WebDAV 认证失败，请检查账号或应用专用密码' }
    }
    return { ok: false, message: `远端服务器返回 HTTP ${res.status}` }
  }

  async listBackups(override?: Partial<WebDavConfig>): Promise<WebDavBackupItem[]> {
    const cfg = this.resolveTarget(override)
    const res = await fetchWebDav(this.buildRemoteUrl(cfg), {
      method: 'PROPFIND',
      headers: {
        Authorization: buildAuthHeader(cfg.username, cfg.password),
        Depth: '1',
      },
    })
    if (res.status === 404) return []
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`读取 WebDAV 备份列表失败（HTTP ${res.status}）`)
    }
    const xml = await res.text()
    return parseWebDavMultiStatusXml(xml)
  }

  async uploadBackup(
    semesterName: string,
    backupJson: string,
    override?: Partial<WebDavConfig>,
  ): Promise<{ fileName: string; sizeBytes: number }> {
    const cfg = this.resolveTarget(override)
    await this.ensureRemoteDirectory(cfg)
    const safeSlug =
      semesterName
        .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_')
        .slice(0, 32) || 'semester'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `${BACKUP_PREFIX}${stamp}_${safeSlug}.json`
    const payload = Buffer.from(backupJson, 'utf8')
    const res = await fetchWebDav(this.buildRemoteUrl(cfg, fileName), {
      method: 'PUT',
      timeoutMs: WEBDAV_TRANSFER_TIMEOUT_MS,
      headers: {
        Authorization: buildAuthHeader(cfg.username, cfg.password),
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: payload,
    })
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`上传 WebDAV 备份失败（HTTP ${res.status}）`)
    }
    return { fileName, sizeBytes: payload.byteLength }
  }

  async downloadBackup(fileName: string, override?: Partial<WebDavConfig>): Promise<string> {
    if (!fileName.startsWith(BACKUP_PREFIX) || !fileName.endsWith('.json') || fileName.includes('/')) {
      throw new Error('非法的备份文件名')
    }
    const cfg = this.resolveTarget(override)
    const res = await fetchWebDav(this.buildRemoteUrl(cfg, fileName), {
      method: 'GET',
      timeoutMs: WEBDAV_TRANSFER_TIMEOUT_MS,
      headers: { Authorization: buildAuthHeader(cfg.username, cfg.password) },
    })
    if (!res.ok) {
      throw new Error(`下载 WebDAV 备份失败（HTTP ${res.status}）`)
    }
    return await res.text()
  }

  async deleteBackup(fileName: string, override?: Partial<WebDavConfig>): Promise<void> {
    if (!fileName.startsWith(BACKUP_PREFIX) || !fileName.endsWith('.json') || fileName.includes('/')) {
      throw new Error('非法的备份文件名')
    }
    const cfg = this.resolveTarget(override)
    const res = await fetchWebDav(this.buildRemoteUrl(cfg, fileName), {
      method: 'DELETE',
      headers: { Authorization: buildAuthHeader(cfg.username, cfg.password) },
    })
    if (!res.ok && res.status !== 404) {
      throw new Error(`删除 WebDAV 备份失败（HTTP ${res.status}）`)
    }
  }
}
