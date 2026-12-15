import { useState } from 'react'
import {
  buildDesktopMirrorUrl,
  type DesktopReleaseAsset,
  type DesktopUpdateCheckResult,
  type DesktopUpdateMirror,
} from '@fjnu-schedule/core'
import { AlertTriangle, CheckCircle2, Download, ExternalLink, RefreshCw } from 'lucide-react'

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return ''
  const mb = bytes / (1024 * 1024)
  return ` (${mb.toFixed(1)} MB)`
}

function formatDateTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('zh-CN', { hour12: false })
}

export function DesktopUpdateCard({ currentVersion }: { currentVersion?: string }) {
  const [mirror, setMirror] = useState<DesktopUpdateMirror>('github')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<DesktopUpdateCheckResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleCheckUpdate = async () => {
    const checkFn = window.scheduleApi?.checkDesktopUpdate
    if (!checkFn) return
    setChecking(true)
    setError(null)
    try {
      const next = await checkFn()
      setResult(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setChecking(false)
    }
  }

  const openUrl = async (rawUrl: string) => {
    const targetUrl = buildDesktopMirrorUrl(rawUrl, mirror)
    try {
      if (window.scheduleApi?.openExternalUrl) {
        await window.scheduleApi.openExternalUrl(targetUrl)
      } else {
        window.open(targetUrl, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const renderAssetButton = (asset: DesktopReleaseAsset | null, label: string, primary = false) => {
    if (!asset) return null
    return (
      <button
        type="button"
        onClick={() => void openUrl(asset.downloadUrl)}
        className={
          primary
            ? 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white'
            : 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
        }
        style={primary ? { backgroundColor: 'var(--brand-primary)' } : undefined}
      >
        <Download className="h-3.5 w-3.5" />
        {label}
        {formatBytes(asset.sizeBytes)}
      </button>
    )
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">桌面版本与更新检查</h2>
          <p className="text-xs text-slate-500">
            当前版本：{currentVersion ?? result?.currentVersion ?? '-'} · 从 GitHub Releases 检查最新安装向导版与便携版
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="下载源"
            value={mirror}
            onChange={(e) => setMirror(e.target.value as DesktopUpdateMirror)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="github">GitHub 官方直连</option>
            <option value="gh-proxy">gh-proxy.com 加速</option>
            <option value="ghproxy-net">ghproxy.net 加速</option>
          </select>

          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheckUpdate()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? '正在检查...' : '检查更新'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {result && !error && (
        <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs dark:border-slate-800 dark:bg-slate-800/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {result.hasUpdate ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-medium text-white">
                  发现新版本 v{result.latestVersion}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-medium text-white">
                  <CheckCircle2 className="h-3 w-3" />
                  已是最新版本（v{result.latestVersion}）
                </span>
              )}

              {result.forceUpdate && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-medium text-white">
                  <AlertTriangle className="h-3 w-3" />
                  强制更新
                </span>
              )}

              <span className="font-medium text-slate-700 dark:text-slate-200">
                {result.releaseTitle}
              </span>
            </div>

            {result.publishedAt && (
              <span className="text-[11px] text-slate-500">
                发布于 {formatDateTime(result.publishedAt)}
              </span>
            )}
          </div>

          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-sans text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
            {result.releaseNotes}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            {renderAssetButton(result.setupAsset, '下载安装向导版 (Setup)', true)}
            {renderAssetButton(result.portableAsset, '下载便携版 (Portable)')}
            {renderAssetButton(result.zipAsset, '下载压缩包 (Zip)')}
            <button
              type="button"
              onClick={() => void openUrl(result.releasePageUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              打开发布页面
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
