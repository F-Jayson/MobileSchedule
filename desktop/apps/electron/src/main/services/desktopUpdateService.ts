import {
  normalizeVersionLabel,
  parseGithubReleaseUpdate,
  type DesktopUpdateCheckResult,
} from '@fjnu-schedule/core'

export const DEFAULT_GITHUB_RELEASE_API =
  'https://api.github.com/repos/F-Jayson/MobileSchedule/releases/latest'

export interface CheckDesktopUpdateOptions {
  currentVersion: string
  endpoint?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
}

export async function checkForDesktopUpdate({
  currentVersion,
  endpoint = DEFAULT_GITHUB_RELEASE_API,
  fetchFn = fetch,
  timeoutMs = 10_000,
}: CheckDesktopUpdateOptions): Promise<DesktopUpdateCheckResult> {
  const normalizedCurrent = normalizeVersionLabel(currentVersion)
  let response: Response
  try {
    response = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': `MobileSchedule-Desktop/${normalizedCurrent}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`无法连接到 GitHub 更新服务器，请检查网络后重试（${detail}）`)
  }

  if (response.status === 404) {
    throw new Error(`暂无已发布的桌面版本。当前版本：${normalizedCurrent}`)
  }
  if (!response.ok) {
    throw new Error(`检查更新失败（HTTP ${response.status}），请稍后重试`)
  }

  const payload = (await response.json()) as unknown
  return parseGithubReleaseUpdate(normalizedCurrent, payload)
}
