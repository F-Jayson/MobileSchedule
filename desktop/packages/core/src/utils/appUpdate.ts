export type DesktopUpdateMirror = 'github' | 'gh-proxy' | 'ghproxy-net'

export interface DesktopReleaseAsset {
  name: string
  downloadUrl: string
  sizeBytes: number | null
  kind: 'setup' | 'portable' | 'zip' | 'checksums'
}

export interface DesktopUpdateCheckResult {
  currentVersion: string
  latestVersion: string
  tagName: string
  releaseTitle: string
  releaseNotes: string
  publishedAt: string | null
  releasePageUrl: string
  hasUpdate: boolean
  forceUpdate: boolean
  setupAsset: DesktopReleaseAsset | null
  portableAsset: DesktopReleaseAsset | null
  zipAsset: DesktopReleaseAsset | null
  checksumsAsset: DesktopReleaseAsset | null
}

interface ParsedSemver {
  parts: [number, number, number]
  preRelease: string[]
}

export function normalizeVersionLabel(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = normalizeVersionLabel(raw).split('+')[0]?.trim() ?? ''
  if (!cleaned) return null

  const dashIndex = cleaned.indexOf('-')
  const coreStr = dashIndex >= 0 ? cleaned.slice(0, dashIndex) : cleaned
  const preStr = dashIndex >= 0 ? cleaned.slice(dashIndex + 1) : ''

  const rawParts = coreStr.split('.')
  if (rawParts.length < 2 || rawParts.length > 3) return null
  const nums = rawParts.map((part) => (/^\d+$/.test(part) ? Number.parseInt(part, 10) : Number.NaN))
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null

  return {
    parts: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0],
    preRelease: preStr ? preStr.split('.').filter(Boolean) : [],
  }
}

export function compareSemverVersions(candidate: string, current: string): number {
  const a = parseSemver(candidate)
  const b = parseSemver(current)
  if (!a || !b) {
    return normalizeVersionLabel(candidate).localeCompare(normalizeVersionLabel(current))
  }

  for (let i = 0; i < 3; i += 1) {
    if (a.parts[i] > b.parts[i]) return 1
    if (a.parts[i] < b.parts[i]) return -1
  }

  if (a.preRelease.length === 0 && b.preRelease.length === 0) return 0
  if (a.preRelease.length === 0) return 1
  if (b.preRelease.length === 0) return -1

  const len = Math.max(a.preRelease.length, b.preRelease.length)
  for (let i = 0; i < len; i += 1) {
    const idA = a.preRelease[i]
    const idB = b.preRelease[i]
    if (idA === undefined) return -1
    if (idB === undefined) return 1

    const numA = /^\d+$/.test(idA) ? Number.parseInt(idA, 10) : null
    const numB = /^\d+$/.test(idB) ? Number.parseInt(idB, 10) : null
    if (numA !== null && numB !== null) {
      if (numA > numB) return 1
      if (numA < numB) return -1
    } else if (numA !== null) {
      return -1
    } else if (numB !== null) {
      return 1
    } else {
      const cmp = idA.localeCompare(idB)
      if (cmp !== 0) return cmp > 0 ? 1 : -1
    }
  }
  return 0
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareSemverVersions(candidate, current) > 0
}

export function isForceUpdateNotice(body: string): boolean {
  if (!body.trim()) return false
  return (
    /\[force-update\]/i.test(body) ||
    body.includes('【强制更新】') ||
    body.includes('必须更新')
  )
}

export function buildDesktopMirrorUrl(rawUrl: string, mirror: DesktopUpdateMirror): string {
  const trimmed = rawUrl.trim()
  if (!trimmed || mirror === 'github') return trimmed
  if (!trimmed.startsWith('https://github.com/')) return trimmed
  if (mirror === 'gh-proxy') return `https://gh-proxy.com/${trimmed}`
  if (mirror === 'ghproxy-net') return `https://ghproxy.net/${trimmed}`
  return trimmed
}

export interface GithubReleaseAssetInput {
  name?: string | null
  browser_download_url?: string | null
  size?: number | null
}

export function pickDesktopReleaseAssets(rawAssets: GithubReleaseAssetInput[]): {
  setupAsset: DesktopReleaseAsset | null
  portableAsset: DesktopReleaseAsset | null
  zipAsset: DesktopReleaseAsset | null
  checksumsAsset: DesktopReleaseAsset | null
} {
  let setupAsset: DesktopReleaseAsset | null = null
  let portableAsset: DesktopReleaseAsset | null = null
  let zipAsset: DesktopReleaseAsset | null = null
  let checksumsAsset: DesktopReleaseAsset | null = null

  for (const item of rawAssets) {
    const name = (item.name ?? '').trim()
    const downloadUrl = (item.browser_download_url ?? '').trim()
    if (!name || !downloadUrl) continue
    const sizeBytes = typeof item.size === 'number' && item.size > 0 ? item.size : null
    const lower = name.toLowerCase()

    if (lower === 'sha256sums.txt') {
      checksumsAsset = { name, downloadUrl, sizeBytes, kind: 'checksums' }
      continue
    }

    if (lower.endsWith('.exe')) {
      if (lower.includes('portable')) {
        if (!portableAsset) {
          portableAsset = { name, downloadUrl, sizeBytes, kind: 'portable' }
        }
      } else if (lower.includes('setup') || !setupAsset) {
        setupAsset = { name, downloadUrl, sizeBytes, kind: 'setup' }
      }
      continue
    }

    if (lower.endsWith('.zip') && !zipAsset) {
      zipAsset = { name, downloadUrl, sizeBytes, kind: 'zip' }
    }
  }

  return { setupAsset, portableAsset, zipAsset, checksumsAsset }
}

export function parseGithubReleaseUpdate(
  currentVersion: string,
  payload: unknown,
  fallbackRepoUrl = 'https://github.com/F-Jayson/MobileSchedule/releases',
): DesktopUpdateCheckResult {
  if (!payload || typeof payload !== 'object') {
    throw new Error('GitHub Release 响应格式无效')
  }
  const obj = payload as Record<string, unknown>
  const tagName = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : ''
  if (!tagName) {
    throw new Error('GitHub Release 缺少 tag_name 字段')
  }

  const rawTitle = typeof obj.name === 'string' ? obj.name.trim() : ''
  const releaseTitle = rawTitle || tagName
  const rawBody = typeof obj.body === 'string' ? obj.body.trim() : ''
  const releaseNotes = rawBody || '暂无更新说明。'
  const releasePageUrl =
    typeof obj.html_url === 'string' && obj.html_url.trim() ? obj.html_url.trim() : fallbackRepoUrl
  const publishedAt =
    typeof obj.published_at === 'string' && obj.published_at.trim()
      ? obj.published_at.trim()
      : null

  const rawAssets = Array.isArray(obj.assets) ? (obj.assets as GithubReleaseAssetInput[]) : []
  const picked = pickDesktopReleaseAssets(rawAssets)
  const latestVersion = normalizeVersionLabel(tagName)

  return {
    currentVersion: normalizeVersionLabel(currentVersion),
    latestVersion,
    tagName,
    releaseTitle,
    releaseNotes,
    publishedAt,
    releasePageUrl,
    hasUpdate: isNewerVersion(tagName, currentVersion),
    forceUpdate: isForceUpdateNotice(releaseNotes),
    ...picked,
  }
}
