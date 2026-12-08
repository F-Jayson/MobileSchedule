import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SECRET_BYTE_LENGTH = 32
const SECRET_HEX_MIN_LENGTH = SECRET_BYTE_LENGTH * 2

/**
 * 解析（必要时生成并落盘）服务端本地密钥。
 *
 * 未显式配置密钥时，不能用可推导的值（如 dataDir 路径）充当加密种子：
 * 攻击者只要拿到数据库文件即可还原密文。这里与 `.webdav-secret` 采用同一策略，
 * 首次启动生成 32 字节随机密钥并以 0600 权限落盘，后续复用。
 */
export function resolvePersistedSecret(
  dataDir: string,
  fileName: string,
  explicitSecret: string | null,
): string {
  if (explicitSecret) return explicitSecret
  mkdirSync(dataDir, { recursive: true })
  const keyFile = join(dataDir, fileName)
  if (existsSync(keyFile)) {
    const existing = readFileSync(keyFile, 'utf8').trim()
    if (existing.length >= SECRET_HEX_MIN_LENGTH) return existing
  }
  const generated = randomBytes(SECRET_BYTE_LENGTH).toString('hex')
  writeFileSync(keyFile, generated, { encoding: 'utf8', mode: 0o600 })
  return generated
}
