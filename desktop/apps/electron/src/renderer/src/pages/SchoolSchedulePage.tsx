import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Building2,
  CalendarDays,
  CheckCircle2,
  Download,
  FileJson,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react'
import type {
  ClassArchiveLoadInfo,
  ClassArchiveTermsOverview,
  ClassTimetableSummary,
  ImportPreviewSummary,
  SchoolClassScheduleDetail,
} from '@fjnu-schedule/core'
import {
  ReadOnlyWeekGrid,
  type ReadOnlyGridItem,
} from '../components/schedule/ReadOnlyWeekGrid'
import { useScheduleStore } from '../stores/scheduleStore'
import { useAppStore } from '../stores/appStore'

export function SchoolSchedulePage() {
  const { activeWeek, refreshAll } = useScheduleStore()
  const activeSemester = activeWeek?.semester ?? null
  const { setActiveTab } = useAppStore()

  const [archiveInfo, setArchiveInfo] = useState<ClassArchiveLoadInfo | null>(null)
  const [termsOverview, setTermsOverview] = useState<ClassArchiveTermsOverview | null>(null)
  const [selectedTermKey, setSelectedTermKey] = useState<string | null>(null)
  const [college, setCollege] = useState<string>('ALL')
  const [grade, setGrade] = useState<string>('ALL')
  const [keyword, setKeyword] = useState<string>('')
  const [classes, setClasses] = useState<ClassTimetableSummary[]>([])
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<SchoolClassScheduleDetail | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [pendingPreview, setPendingPreview] = useState<ImportPreviewSummary | null>(null)
  const [committing, setCommitting] = useState<boolean>(false)

  // 校园档案上传/清除仅在 Electron 离线桌面端可用；Web 端由管理端统一维护
  const isWebRuntime = window.scheduleApi?.capabilities?.runtime === 'web'
  const allowLocalCampusImport =
    !isWebRuntime && (window.scheduleApi?.capabilities?.canManageCampusArchive ?? true)

  const terms = useMemo(() => termsOverview?.terms ?? [], [termsOverview])
  const selectedTerm = useMemo(
    () => terms.find((item) => item.termKey === selectedTermKey) ?? null,
    [terms, selectedTermKey],
  )

  /** 重新拉取多学期课表库总览，并在必要时同步当前选中学期 */
  const refreshTerms = useCallback(async (preferTermKey?: string | null) => {
    const api = window.scheduleApi
    if (!api?.listCampusTerms) return null
    const overview = await api.listCampusTerms()
    setTermsOverview(overview)
    setSelectedTermKey((prev) => {
      const wanted = preferTermKey ?? prev
      if (wanted && overview.terms.some((item) => item.termKey === wanted)) return wanted
      if (overview.activeTermKey && overview.terms.some((t) => t.termKey === overview.activeTermKey)) {
        return overview.activeTermKey
      }
      return overview.terms[0]?.termKey ?? null
    })
    return overview
  }, [])

  const loadClasses = useCallback(
    async (opts?: {
      college?: string
      grade?: string
      keyword?: string
      termKey?: string | null
    }) => {
      const api = window.scheduleApi
      if (!api) return
      const termKey = opts?.termKey ?? selectedTermKey ?? undefined
      const rows = await api.searchClassJsonl({
        college: opts?.college ?? college,
        grade: opts?.grade ?? grade,
        keyword: opts?.keyword ?? keyword,
        onlyWithCourses: true,
        limit: 200,
        ...(termKey ? { termKey } : {}),
      })
      setClasses(rows)
      setSelectedKey((prev) => {
        if (prev && rows.some((r) => r.key === prev)) return prev
        return rows[0]?.key ?? null
      })
    },
    [college, grade, keyword, selectedTermKey],
  )

  // 启动：并行加载多学期总览与当前活跃学期档案信息
  useEffect(() => {
    const api = window.scheduleApi
    if (!api) return
    let cancelled = false
    void (async () => {
      try {
        const overview = api.listCampusTerms ? await api.listCampusTerms() : null
        if (cancelled) return
        if (overview) {
          setTermsOverview(overview)
          const initial =
            overview.activeTermKey && overview.terms.some((t) => t.termKey === overview.activeTermKey)
              ? overview.activeTermKey
              : overview.terms[0]?.termKey ?? null
          setSelectedTermKey(initial)
        }
      } catch (err: unknown) {
        if (!cancelled) setErrorMessage(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // 选中学期变化时，重新加载该学期的档案信息
  useEffect(() => {
    const api = window.scheduleApi
    if (!api) return
    let cancelled = false
    api
      .getClassJsonlInfo(selectedTermKey ?? undefined)
      .then((info) => {
        if (cancelled) return
        setArchiveInfo(info)
      })
      .catch((err: unknown) => {
        if (!cancelled) setErrorMessage(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [selectedTermKey])

  useEffect(() => {
    if (!archiveInfo) {
      setClasses([])
      setSelectedKey(null)
      setDetail(null)
      return
    }
    const timer = window.setTimeout(() => {
      void loadClasses({ college, grade, keyword, termKey: selectedTermKey })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [archiveInfo, college, grade, keyword, selectedTermKey, loadClasses])

  useEffect(() => {
    const api = window.scheduleApi
    if (!api || !selectedKey) {
      setDetail(null)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .getSchoolClassSchedule(selectedKey, selectedTermKey ?? undefined)
      .then((res) => {
        if (!cancelled) {
          setDetail(res)
          setErrorMessage(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : String(err))
          setDetail(null)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedKey, selectedTermKey])

  const handlePickFile = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const info = await api.pickClassJsonlFile()
      if (!info) return
      await refreshTerms(null)
      setCollege('ALL')
      setGrade('ALL')
      setKeyword('')
      setStatusMessage(
        `已加载全校课表档案：共 ${info.totalClasses} 个班级（${info.classesWithCourses} 个有课），覆盖 ${info.colleges.length} 个学院。`,
      )
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSelectTerm = (termKey: string) => {
    if (termKey === selectedTermKey) return
    setSelectedTermKey(termKey)
    setCollege('ALL')
    setGrade('ALL')
    setKeyword('')
    setSelectedKey(null)
    setDetail(null)
  }

  const handlePrepareImport = async () => {
    const api = window.scheduleApi
    if (!api || !detail) return
    if (!activeSemester) {
      setErrorMessage('请先在「周课表」或「设置中心」创建并激活一个学期后再导入。')
      return
    }
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const preview = await api.prepareClassJsonlPreview(
        activeSemester.id,
        detail.summary.key,
        selectedTermKey ?? undefined,
      )
      setPendingPreview(preview)
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handleConfirmImport = async () => {
    const api = window.scheduleApi
    if (!api || !pendingPreview) return
    setCommitting(true)
    try {
      const receipt = await api.commitImportPreview(pendingPreview.previewId)
      setPendingPreview(null)
      await refreshAll(null)
      setStatusMessage(
        `已导入「${detail?.summary.className ?? ''}」到当前学期（写入 ${receipt.savedCount} 门，替换旧同步 ${receipt.removedCount} 门）。`,
      )
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setCommitting(false)
    }
  }

  const handleDiscardPreview = async () => {
    const api = window.scheduleApi
    if (api && pendingPreview) {
      await api.discardImportPreview(pendingPreview.previewId).catch(() => {})
    }
    setPendingPreview(null)
  }

  const gridItems: ReadOnlyGridItem[] = useMemo(() => {
    if (!detail) return []
    return detail.courses.map((course) => ({
      id: `school-${course.id}`,
      title: course.name,
      subtitle: course.location,
      secondaryText: course.teacher,
      dayOfWeek: course.dayOfWeek,
      startSection: course.startSection,
      endSection: course.endSection,
      weeks: course.weeks,
      detailLines: [
        { label: '所属班级', value: detail.summary.className },
        {
          label: '学院 / 专业',
          value: `${detail.summary.collegeName}${detail.summary.majorName ? ` · ${detail.summary.majorName}` : ''}`,
        },
        ...(detail.summary.campus ? [{ label: '校区', value: detail.summary.campus }] : []),
      ],
    }))
  }, [detail])

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden p-4">
      {/* 顶部档案状态栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                全校课表浏览器
              </h2>
              {selectedTerm && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                  {selectedTerm.termLabel}
                </span>
              )}
              {archiveInfo && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  {archiveInfo.classesWithCourses} 个有课班级 · {archiveInfo.colleges.length} 个学院
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {archiveInfo
                ? `当前数据源：${archiveInfo.sourceName ?? archiveInfo.filePath}${isWebRuntime ? '（由管理员在管理端统一发布）' : '（已缓存，重启自动恢复）'}`
                : isWebRuntime
                  ? '全校课表档案由管理员在管理端统一维护与发布，当前暂未发布，请稍后重试'
                  : '加载 timetables-*.jsonl 后可按学院、年级与专业检索并预览全校任意班级课表'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 多学期下拉选择器 */}
          {terms.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/50">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">学期</span>
              <select
                aria-label="选择学期"
                value={selectedTermKey ?? ''}
                onChange={(e) => handleSelectTerm(e.target.value)}
                className="max-w-56 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {terms.map((item) => (
                  <option key={item.termKey} value={item.termKey}>
                    {item.termLabel}
                    {item.isActive ? '（默认）' : ''}
                  </option>
                ))}
              </select>
              {selectedTerm?.isActive && (
                <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  默认
                </span>
              )}
              {terms.length > 1 && (
                <span className="shrink-0 rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  共 {terms.length} 学期
                </span>
              )}
            </div>
          )}
          {terms.length === 0 && (
            <span className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-400">
              <CalendarDays className="h-3.5 w-3.5" />
              暂未加载任何学期档案
            </span>
          )}

          {allowLocalCampusImport && (
            <button
              type="button"
              onClick={() => void handlePickFile()}
              className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:opacity-95"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <FileJson className="h-4 w-4" />
              <span>{archiveInfo ? '切换全校课表 (.jsonl)' : '加载全校课表 (.jsonl)'}</span>
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className="shrink-0 font-semibold underline hover:opacity-80"
          >
            前往我的周课表
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300">
          {errorMessage}
        </div>
      )}

      {/* 主体两栏：左检索列表 + 右只读周课表 */}
      {!archiveInfo ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300">
            <BookOpen className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            {isWebRuntime ? '管理员暂未发布全校课表档案' : '尚未加载全校课表档案'}
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {isWebRuntime
              ? '全校课表档案由管理员在管理端统一维护与发布，发布后本页面即可只读检索任意班级的完整周课表。当前暂未发布，请稍后再来查看。'
              : '点击上方「加载全校课表 (.jsonl)」选择抓取的 timetables-*.jsonl 文件。加载后将自动共享给「全校课表」「教室课表」「前瞻课表」及「教务导入」。'}
          </p>
          {allowLocalCampusImport ? (
            <button
              type="button"
              onClick={() => void handlePickFile()}
              className="mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs"
              style={{ backgroundColor: 'var(--brand-primary)' }}
            >
              <FileJson className="h-4 w-4" />
              立即选择 timetables-*.jsonl
            </button>
          ) : (
            <p className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              <BookOpen className="h-3.5 w-3.5" />
              本页为只读浏览，如需发布档案请联系管理员
            </p>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
          {/* 左侧筛选与班级列表 */}
          <div className="flex w-80 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索班级、专业、校区..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="筛选学院"
                  value={college}
                  onChange={(e) => setCollege(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="ALL">全部学院</option>
                  {archiveInfo.colleges.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="筛选年级"
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="ALL">全部年级</option>
                  {(archiveInfo.grades ?? []).map((g) => (
                    <option key={g} value={g}>
                      {g} 级
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>匹配 {classes.length} 个班级</span>
                {(college !== 'ALL' || grade !== 'ALL' || keyword) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCollege('ALL')
                      setGrade('ALL')
                      setKeyword('')
                    }}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    重置筛选
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {classes.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  没有符合条件的班级
                </div>
              ) : (
                <div className="space-y-1">
                  {classes.map((item) => {
                    const active = item.key === selectedKey
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setSelectedKey(item.key)}
                        className={`w-full rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? 'border-blue-500 bg-blue-50/90 text-blue-900 shadow-2xs dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-100'
                            : 'border-transparent hover:border-slate-200 hover:bg-slate-50 dark:hover:border-slate-800 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-xs font-semibold">
                            {item.className}
                          </span>
                          <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {item.courseCount} 门
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          <Building2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">{item.collegeName}</span>
                          {item.campus && <span className="shrink-0">· {item.campus}</span>}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 右侧只读周课表 */}
          <div className="min-w-0 flex-1">
            {loading ? (
              <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                正在解析班级周课表...
              </div>
            ) : detail ? (
              <ReadOnlyWeekGrid
                key={detail.summary.key}
                items={gridItems}
                maxWeek={detail.maxWeek}
                defaultWeek={0}
                headerTitle={detail.summary.className}
                headerSubtitle={`${detail.summary.collegeName}${detail.summary.majorName ? ` · ${detail.summary.majorName}` : ''}${detail.summary.campus ? ` · ${detail.summary.campus}` : ''}`}
                toolbarRight={
                  <button
                    type="button"
                    onClick={() => void handlePrepareImport()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-emerald-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导入到当前学期
                  </button>
                }
              />
            ) : (
              <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                请从左侧选择一个班级以查看完整周课表
              </div>
            )}
          </div>
        </div>
      )}

      {/* 两阶段导入确认弹窗 */}
      {pendingPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              确认导入班级课表到当前学期
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              即将把 <strong>{pendingPreview.sourceTermLabel}</strong> 导入到学期「
              <strong>{activeSemester?.displayName}</strong>」（保留手工添加的课程，仅同步该来源课程）。
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs dark:bg-slate-950">
              <div>
                <div className="text-base font-bold text-emerald-600">
                  {pendingPreview.candidateCount}
                </div>
                <div className="text-[11px] text-slate-500">待写入课程</div>
              </div>
              <div>
                <div className="text-base font-bold text-blue-600">
                  {pendingPreview.previousImportedCount}
                </div>
                <div className="text-[11px] text-slate-500">同源将被替换</div>
              </div>
              <div>
                <div className="text-base font-bold text-slate-600 dark:text-slate-300">
                  {pendingPreview.preservedManualCount}
                </div>
                <div className="text-[11px] text-slate-500">保留手工课程</div>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleDiscardPreview()}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {committing ? '正在写入...' : '确认导入'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
