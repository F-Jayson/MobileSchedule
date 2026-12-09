import { Clock3, History, RefreshCw } from 'lucide-react'
import type { CampusAuditLogEntry } from '@fjnu-schedule/core'
import { ACTION_LABELS, DATASET_LABELS, formatTimestamp } from './webAdminLabels'

interface WebAdminAuditLogProps {
  logs: CampusAuditLogEntry[]
  loading: boolean
  onRefresh: () => void
}

/** 管理员对校园共享数据集的操作审计列表（最近 N 条）。 */
export function WebAdminAuditLog({ logs, loading, onRefresh }: WebAdminAuditLogProps) {
  return (
      <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <History className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-xs font-semibold">操作审计日志</h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                最近 {logs.length} 条管理员对校园共享数据集的操作记录
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            刷新日志
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-400">
            {loading ? '正在加载审计日志...' : '暂无操作记录'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        log.action === 'upload'
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      }`}
                    >
                      {ACTION_LABELS[log.action] ?? log.action}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {DATASET_LABELS[log.datasetType] ?? log.datasetType}
                    </span>
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      {log.operatorNickname}
                    </span>
                    {log.sourceName && (
                      <span className="max-w-60 truncate rounded bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                        {log.sourceName}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {log.summary}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-slate-400 dark:text-slate-500">
                  <Clock3 className="h-3 w-3" />
                  {formatTimestamp(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
  )
}
