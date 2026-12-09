import { CalendarDays, CheckCircle2, Clock3, Loader2, Star, Trash2 } from 'lucide-react'
import type { ClassArchiveTermSummary } from '@fjnu-schedule/core'
import { formatTimestamp, shortTermLabel } from './webAdminLabels'

interface WebAdminTermListProps {
  terms: ClassArchiveTermSummary[]
  loading: boolean
  loadedOnce: boolean
  activatingTermKey: string | null
  confirmDeleteTermKey: string | null
  deletingTermKey: string | null
  onActivate: (term: ClassArchiveTermSummary) => void
  onDelete: (term: ClassArchiveTermSummary) => void
  onRequestDelete: (termKey: string) => void
  onCancelDelete: () => void
}

/** 已上传的多个学期档案列表：切换默认学期与删除。 */
export function WebAdminTermList({
  terms,
  loading,
  loadedOnce,
  activatingTermKey,
  confirmDeleteTermKey,
  deletingTermKey,
  onActivate,
  onDelete,
  onRequestDelete,
  onCancelDelete,
}: WebAdminTermListProps) {
  return (
    <>
            {/* 已上传多学期列表 */}
            {terms.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-xs text-slate-400 dark:border-slate-700">
                {loading && !loadedOnce
                  ? '正在加载学期档案...'
                  : '多学期课表库为空，请先上传至少一个学期的全校课表 .jsonl 档案'}
              </div>
            ) : (
              <div className="space-y-2">
                {terms.map((term) => {
                  const confirmingDelete = confirmDeleteTermKey === term.termKey
                  const activating = activatingTermKey === term.termKey
                  const deleting = deletingTermKey === term.termKey
                  const rowBusy = activating || deleting
                  return (
                    <div
                      key={term.termKey}
                      className={`rounded-xl border px-3.5 py-3 transition ${
                        term.isActive
                          ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/25'
                          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {term.termLabel}
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {term.termKey}
                            </span>
                            {term.isActive && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
                                <Star className="h-2.5 w-2.5" />
                                当前默认学期
                              </span>
                            )}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="max-w-64 truncate">
                              来源：{term.sourceName ?? '未记录'}
                            </span>
                            <span>
                              班级 {term.classesWithCourses}/{term.totalClasses} 有课
                            </span>
                            <span>
                              反建教室 {term.totalRooms} 间 · 教学楼 {term.totalBuildings} 栋
                            </span>
                            <span>学院 {term.colleges.length} 个</span>
                            <span className="inline-flex items-center gap-1">
                              <Clock3 className="h-3 w-3" />
                              {formatTimestamp(term.savedAt)}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {!term.isActive && !confirmingDelete && (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => onActivate(term)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                            >
                              {activating ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              设为当前默认学期
                            </button>
                          )}
                          {!confirmingDelete ? (
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => onRequestDelete(term.termKey)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              删除该学期
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 dark:border-rose-900 dark:bg-rose-950/40">
                              <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                确认删除「{shortTermLabel(term.termLabel, term.termKey)}」？
                              </span>
                              <button
                                type="button"
                                disabled={deleting}
                                onClick={() => onDelete(term)}
                                className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                {deleting && <Loader2 className="h-3 w-3 animate-spin" />}
                                确认删除
                              </button>
                              <button
                                type="button"
                                onClick={() => onCancelDelete()}
                                className="rounded px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-white dark:text-slate-400 dark:hover:bg-slate-800"
                              >
                                取消
                              </button>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
    </>
  )
}
