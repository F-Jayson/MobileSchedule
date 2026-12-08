import { useEffect, useState } from 'react'
import { Cloud, CloudDownload, CloudUpload, RefreshCw, Trash2 } from 'lucide-react'
import type { WebDavBackupItem, WebDavConfig } from '@fjnu-schedule/core'
import { useScheduleStore } from '../../stores/scheduleStore'

export function WebDavSyncCard() {
  const { activeWeek, refreshAll } = useScheduleStore()
  const [config, setConfig] = useState<WebDavConfig>({
    serverUrl: '',
    username: '',
    password: '',
    remoteDir: '/MobileSchedule/',
  })
  const [backups, setBackups] = useState<WebDavBackupItem[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.scheduleApi
      ?.getWebDavConfig()
      .then((loaded) => setConfig(loaded))
      .catch(() => undefined)
    window.scheduleApi
      ?.getWebDavConfigError?.()
      .then((problem: string | null) => {
        if (problem) setError(problem)
      })
      .catch(() => undefined)
  }, [])

  const runAction = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-blue-600" />
          <div>
            <h2 className="text-base font-semibold">WebDAV 云备份同步</h2>
            <p className="text-xs text-slate-500">
              {window.scheduleApi?.capabilities?.runtime === 'web'
                ? '服务端安全中转（免浏览器 CORS，支持坚果云等标准 HTTPS WebDAV），凭据经 AES-256-GCM 加密存储'
                : '主进程直连（支持坚果云等标准 WebDAV），密码由操作系统凭据库（DPAPI / Keychain）加密保护'}
            </p>
          </div>
        </div>
      </div>

      {message && (
        <div className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid gap-3 text-xs md:grid-cols-2">
        <input
          type="url"
          value={config.serverUrl}
          onChange={(e) => setConfig({ ...config, serverUrl: e.target.value })}
          placeholder="服务器地址（如 https://dav.jianguoyun.com/dav）"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="text"
          value={config.remoteDir}
          onChange={(e) => setConfig({ ...config, remoteDir: e.target.value })}
          placeholder="远程目录（默认 /MobileSchedule/）"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="text"
          value={config.username}
          onChange={(e) => setConfig({ ...config, username: e.target.value })}
          placeholder="WebDAV 用户名 / 邮箱"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="password"
          value={config.password}
          onChange={(e) => setConfig({ ...config, password: e.target.value })}
          placeholder="应用专用密码"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void runAction(async () => {
              const saved = await window.scheduleApi?.saveWebDavConfig(config)
              await window.scheduleApi?.testWebDavConnection(config)
              const list = (await window.scheduleApi?.listWebDavBackups()) ?? []
              setBackups(list)
              setMessage(
                saved?.persistedPasswordSecurely
                  ? '连接成功，配置与加密凭据已安全保存'
                  : '连接成功（当前系统不支持凭据加密，密码仅在本次会话内存中保留）',
              )
            })
          }
          className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
        >
          保存并测试连接
        </button>

        <button
          type="button"
          disabled={busy || !activeWeek}
          onClick={() =>
            void runAction(async () => {
              if (!activeWeek) return
              await window.scheduleApi?.saveWebDavConfig(config)
              const uploaded = await window.scheduleApi?.backupSemesterToWebDav(
                activeWeek.semester.id,
              )
              const list = (await window.scheduleApi?.listWebDavBackups()) ?? []
              setBackups(list)
              setMessage(`已上传备份：${uploaded?.fileName ?? ''}`)
            })
          }
          className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-45"
          style={{ backgroundColor: 'var(--brand-primary)' }}
        >
          <CloudUpload className="h-3.5 w-3.5" />
          备份当前学期到云端
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void runAction(async () => {
              await window.scheduleApi?.saveWebDavConfig(config)
              const list = (await window.scheduleApi?.listWebDavBackups()) ?? []
              setBackups(list)
              setMessage(`已刷新云端列表，共 ${list.length} 份备份`)
            })
          }
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          拉取云端列表
        </button>
      </div>

      {backups.length > 0 && (
        <div className="mt-4 space-y-2">
          {backups.map((item) => (
            <div
              key={item.fileName}
              className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">{item.fileName}</div>
                <div className="text-[11px] text-slate-400">
                  {(item.contentLength / 1024).toFixed(1)} KB
                  {item.lastModified ? ` · ${item.lastModified}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await window.scheduleApi?.restoreWebDavBackup(item.fileName)
                      await refreshAll(null)
                      setMessage(
                        `已恢复云端备份「${res?.semester.displayName ?? ''}」（${res?.importedCount ?? 0} 门课）`,
                      )
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  <CloudDownload className="h-3 w-3" />
                  恢复
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      await window.scheduleApi?.deleteWebDavBackup(item.fileName)
                      const list = (await window.scheduleApi?.listWebDavBackups()) ?? []
                      setBackups(list)
                      setMessage(`已删除云端备份 ${item.fileName}`)
                    })
                  }
                  className="rounded-lg p-1 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
