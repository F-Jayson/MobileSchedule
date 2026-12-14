import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Compass,
  Download,
  FileJson,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react'
import type {
  ClassArchiveTermsOverview,
  ForecastScheduleResult,
  ForecastSourceInfo,
  ForecastTargetOption,
  ForecastTermTarget,
  ImportPreviewSummary,
} from '@fjnu-schedule/core'
import { formatWeekInterval, mergeForecastCourseSegments } from '@fjnu-schedule/core'
import {
  ReadOnlyWeekGrid,
  type ReadOnlyGridItem,
} from '../components/schedule/ReadOnlyWeekGrid'
import { useScheduleStore } from '../stores/scheduleStore'
import { useAppStore } from '../stores/appStore'

/** 学期相对偏移的人类可读描述 */
function offsetDescription(offset: number): string {
  if (offset <= 0) return '当前学期'
  if (offset === 1) return '下学期'
  if (offset === 2) return '一年后'
  return `${offset} 个学期后`
}

/** 智能挑选一个最适合作为默认的学院/专业组合（优先含相邻两个年级者） */
function pickPreferredOption(opts: ForecastTargetOption[]): ForecastTargetOption {
  return (
    opts.find((o) => o.availableGrades.includes(2023) && o.availableGrades.includes(2024)) ??
    opts.find((o) => o.availableGrades.length >= 2) ??
    opts[0]
  )
}

export function ForecastSchedulePage() {
  const { activeWeek, refreshAll } = useScheduleStore()
  const activeSemester = activeWeek?.semester ?? null
  const { setActiveTab } = useAppStore()

  const [sourceInfo, setSourceInfo] = useState<ForecastSourceInfo | null>(null)
  const [options, setOptions] = useState<ForecastTargetOption[]>([])

  // 多学期前瞻：自动推算的目标学期与可选参考学期
  const [termsOverview, setTermsOverview] = useState<ClassArchiveTermsOverview | null>(null)
  const [forecastTargets, setForecastTargets] = useState<ForecastTermTarget[]>([])
  const [selectedTargetTermKey, setSelectedTargetTermKey] = useState<string | null>(null)
  const [selectedReferenceTermKey, setSelectedReferenceTermKey] = useState<string | null>(null)

  const [college, setCollege] = useState<string>('ALL')
  const [majorSearch, setMajorSearch] = useState<string>('')
  const [selectedMajor, setSelectedMajor] = useState<string>('')
  const [targetGrade, setTargetGrade] = useState<number>(2024)
  const [gradeDelta, setGradeDelta] = useState<number>(-1)
  const [selectedRefClassKey, setSelectedRefClassKey] = useState<string | null>(null)
  const [onlyCommonRequired, setOnlyCommonRequired] = useState<boolean>(false)

  const [result, setResult] = useState<ForecastScheduleResult | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [pendingPreview, setPendingPreview] = useState<ImportPreviewSummary | null>(null)
  const [committing, setCommitting] = useState<boolean>(false)

  // 前瞻参考档案上传/清除仅在 Electron 离线桌面端可用；Web 端由管理端统一维护
  const isWebRuntime = window.scheduleApi?.capabilities?.runtime === 'web'
  const allowLocalCampusImport =
    !isWebRuntime && (window.scheduleApi?.capabilities?.canManageCampusArchive ?? true)

  const terms = useMemo(() => termsOverview?.terms ?? [], [termsOverview])
  /** 当前选中的预测目标学期（多学期模式） */
  const selectedTarget = useMemo(
    () => forecastTargets.find((item) => item.targetTermKey === selectedTargetTermKey) ?? null,
    [forecastTargets, selectedTargetTermKey],
  )
  /** 当前生效的参考学期（多学期模式）；默认取目标学期的 defaultReferenceTermKey */
  const effectiveReferenceTermKey = useMemo(() => {
    if (!selectedTarget) return null
    return (
      selectedReferenceTermKey ??
      selectedTarget.defaultReferenceTermKey ??
      selectedTarget.availableReferenceTerms[0]?.termKey ??
      null
    )
  }, [selectedReferenceTermKey, selectedTarget])
  /** 当前参考学期对应的届次差 */
  const effectiveReferenceGradeDelta = useMemo(() => {
    if (!selectedTarget) return gradeDelta
    const matched = selectedTarget.availableReferenceTerms.find(
      (item) => item.termKey === effectiveReferenceTermKey,
    )
    return matched?.gradeDelta ?? selectedTarget.defaultGradeDelta
  }, [effectiveReferenceTermKey, gradeDelta, selectedTarget])

  const hydrateSource = useCallback(async () => {
    const api = window.scheduleApi
    if (!api) return
    const referenceTermKey = effectiveReferenceTermKey ?? undefined
    const [info, opts] = await Promise.all([
      api.getForecastSourceInfo(referenceTermKey),
      api.getForecastOptions(referenceTermKey),
    ])
    setSourceInfo(info)
    setOptions(opts)

    if (info.loaded && opts.length > 0) {
      // 切换参考学期时优先保留用户已选的专业/学院，仅在失效时回退到智能默认
      setCollege((prevCollege) => {
        const collegeValid =
          prevCollege === 'ALL' || opts.some((o) => o.collegeName === prevCollege)
        if (collegeValid) return prevCollege
        return pickPreferredOption(opts).collegeName
      })
      setSelectedMajor((prevMajor) => {
        if (prevMajor && opts.some((o) => o.majorName === prevMajor)) return prevMajor
        return pickPreferredOption(opts).majorName
      })
      setTargetGrade((prevGrade) => {
        if (opts.some((o) => o.availableGrades.includes(prevGrade))) return prevGrade
        const preferred = pickPreferredOption(opts)
        if (preferred.availableGrades.includes(2023)) return 2024
        if (preferred.availableGrades.length > 0) {
          const latest = preferred.availableGrades[0]
          const hasPrev = preferred.availableGrades.includes(latest - 1)
          return hasPrev ? latest : latest + 1
        }
        return prevGrade
      })
      setSelectedRefClassKey(null)
    }
  }, [effectiveReferenceTermKey])

  // 启动：并行加载多学期目标学期 + 学期库总览，再水合数据源
  useEffect(() => {
    const api = window.scheduleApi
    if (!api) return
    let cancelled = false
    void (async () => {
      try {
        const [targets, overview] = await Promise.all([
          api.getForecastTermTargets ? api.getForecastTermTargets() : Promise.resolve([]),
          api.listCampusTerms ? api.listCampusTerms() : Promise.resolve(null),
        ])
        if (cancelled) return
        const targetList = Array.isArray(targets) ? targets : []
        setForecastTargets(targetList)
        setTermsOverview(overview)
        if (targetList.length > 0) {
          const first = targetList[0]
          setSelectedTargetTermKey(first.targetTermKey)
          setSelectedReferenceTermKey(first.defaultReferenceTermKey)
          setGradeDelta(first.defaultGradeDelta)
        }
      } catch (err: unknown) {
        if (!cancelled) setErrorMessage(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    void hydrateSource().catch((err: unknown) => {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    })
  }, [hydrateSource])

  const filteredOptions = useMemo(() => {
    const kw = majorSearch.trim().toLowerCase()
    return options.filter((o) => {
      if (college !== 'ALL' && o.collegeName !== college) return false
      if (kw && !`${o.majorName} ${o.collegeName}`.toLowerCase().includes(kw)) return false
      return true
    })
  }, [options, college, majorSearch])

  // 当切换学院导致当前专业不在筛选列表内时，自动切到第一个可用专业
  useEffect(() => {
    if (filteredOptions.length === 0) return
    if (!filteredOptions.some((o) => o.majorName === selectedMajor)) {
      setSelectedMajor(filteredOptions[0].majorName)
      setSelectedRefClassKey(null)
    }
  }, [filteredOptions, selectedMajor])

  // 可选的“我的年级”列表（包含档案已有年级以及最大年级+1，便于新生或下学年推算）
  const gradeChoices = useMemo(() => {
    const set = new Set<number>(sourceInfo?.availableGrades ?? [])
    if (set.size > 0) {
      const maxG = Math.max(...set)
      set.add(maxG + 1)
    } else {
      set.add(2025)
      set.add(2024)
      set.add(2023)
    }
    set.add(targetGrade)
    return Array.from(set).sort((a, b) => b - a)
  }, [sourceInfo, targetGrade])

  // 执行前瞻推算（多学期模式自动带上 targetTermKey / referenceTermKey）
  useEffect(() => {
    const api = window.scheduleApi
    if (!api || !sourceInfo?.loaded || !selectedMajor) {
      setResult(null)
      return
    }
    let cancelled = false
    setLoading(true)
    api
      .computeForecastSchedule({
        collegeName: college === 'ALL' ? undefined : college,
        majorName: selectedMajor,
        targetGrade,
        gradeDelta: effectiveReferenceGradeDelta,
        selectedReferenceClassKey: selectedRefClassKey,
        ...(selectedTarget ? { targetTermKey: selectedTarget.targetTermKey } : {}),
        ...(selectedTarget && effectiveReferenceTermKey
          ? { referenceTermKey: effectiveReferenceTermKey }
          : {}),
      })
      .then((res) => {
        if (!cancelled) {
          setResult(res)
          setErrorMessage(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : String(err))
          setResult(null)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [
    sourceInfo,
    college,
    selectedMajor,
    targetGrade,
    effectiveReferenceGradeDelta,
    effectiveReferenceTermKey,
    selectedTarget,
    selectedRefClassKey,
  ])

  /** 切换预测目标学期：自动同步默认参考学期与届次差 */
  const handleSelectTargetTerm = (targetTermKey: string) => {
    const target = forecastTargets.find((item) => item.targetTermKey === targetTermKey) ?? null
    setSelectedTargetTermKey(targetTermKey)
    setSelectedReferenceTermKey(target?.defaultReferenceTermKey ?? null)
    if (target) setGradeDelta(target.defaultGradeDelta)
    setSelectedRefClassKey(null)
    setResult(null)
  }

  /** 切换历史参考学期（同一目标学期下多个同季节历史档案时） */
  const handleSelectReferenceTerm = (referenceTermKey: string) => {
    setSelectedReferenceTermKey(referenceTermKey)
    const matched = selectedTarget?.availableReferenceTerms.find(
      (item) => item.termKey === referenceTermKey,
    )
    if (matched) setGradeDelta(matched.gradeDelta)
    setSelectedRefClassKey(null)
    setResult(null)
  }

  const handlePickMainArchive = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const loaded = await api.pickClassJsonlFile()
      if (!loaded) return
      await hydrateSource()
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handlePickReferenceArchive = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const loaded = await api.pickForecastReferenceJsonlFile()
      if (!loaded) return
      await hydrateSource()
      setStatusMessage(
        `已切换独立前瞻参考档案：${loaded.sourceName ?? loaded.filePath}（不影响当前全校课表主档案）。`,
      )
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handleClearReferenceArchive = async () => {
    const api = window.scheduleApi
    if (!api || !allowLocalCampusImport) return
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      await api.clearForecastReferenceArchive()
      await hydrateSource()
      setStatusMessage('已切回复用主全校课表档案作为前瞻数据源。')
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    }
  }

  const handlePrepareImportRefClass = async () => {
    const api = window.scheduleApi
    if (!api || !selectedRefClassKey) return
    if (!activeSemester) {
      setErrorMessage('请先在「周课表」或「设置中心」创建并激活一个学期后再导入。')
      return
    }
    setErrorMessage(null)
    setStatusMessage(null)
    try {
      const preview = await api.prepareClassJsonlPreview(
        activeSemester.id,
        selectedRefClassKey,
        effectiveReferenceTermKey ?? undefined,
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
        `已将前瞻参考班课表导入为当前学期草稿（写入 ${receipt.savedCount} 门，替换旧同步 ${receipt.removedCount} 门）。`,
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

  const displayedCourses = useMemo(() => {
    if (!result) return []
    if (!onlyCommonRequired) return result.courses
    return result.courses.filter((c) => c.isCommonRequired)
  }, [result, onlyCommonRequired])

  const commonRequiredCount = useMemo(
    () => (result ? result.courses.filter((c) => c.isCommonRequired).length : 0),
    [result],
  )

  const mergedCourses = useMemo(
    () => mergeForecastCourseSegments(displayedCourses),
    [displayedCourses],
  )

  const gridItems: ReadOnlyGridItem[] = useMemo(() => {
    if (!result) return []
    return mergedCourses.map((item) => {
      const multiSibling = item.totalSiblingClasses > 1
      const coveragePct =
        item.totalSiblingClasses > 0
          ? Math.round((item.matchedClassCount / item.totalSiblingClasses) * 100)
          : 0
      const baseBadgeText = multiSibling
        ? item.isCommonRequired
          ? `共修 ${item.matchedClassCount}/${item.totalSiblingClasses}班`
          : `${item.matchedClassCount}/${item.totalSiblingClasses}班`
        : '前瞻参考'
      const badgeText =
        item.segments.length > 1
          ? `${baseBadgeText} · ${item.segments.length}段`
          : baseBadgeText
      const locationText =
        item.locations.length > 1
          ? `${item.locations[0]} 等 ${item.locations.length} 处`
          : (item.locations[0] ?? null)
      const teacherText =
        item.teachers.length > 1
          ? `${item.teachers[0]} 等 ${item.teachers.length} 人`
          : (item.teachers[0] ?? null)
      const segmentLines = item.segments.map((segment) => {
        const teacher = segment.arrangement.teacher?.trim() || '教师未标注'
        const location = segment.arrangement.location?.trim() || '地点未标注'
        return `${formatWeekInterval(segment.arrangement.weeks)} · ${teacher} · ${location}`
      })

      return {
        // 未合并的单条安排沿用旧 id，保留用户此前在本地隐藏的课程；
        // 合并项使用内容键，避免不同分段互相覆盖。
        id:
          item.segments.length === 1
            ? `forecast-${item.segments[0].arrangement.id}`
            : item.key,
        title: item.name,
        subtitle: locationText,
        secondaryText: teacherText,
        dayOfWeek: item.dayOfWeek,
        startSection: item.startSection,
        endSection: item.endSection,
        weeks: item.weeks,
        badgeText,
        badgeTone: multiSibling ? (item.isCommonRequired ? 'emerald' : 'amber') : 'blue',
        dimmed: multiSibling && !item.isCommonRequired,
        detailLines: [
          {
            label: '前瞻推算依据',
            value: `基于 ${result.referenceGrade} 级「${result.majorName}」历史排课推算 ${result.targetGrade} 级课程`,
          },
          {
            label: `开设覆盖率（${coveragePct}%）`,
            value: `${item.matchedClassCount} / ${item.totalSiblingClasses} 个参考班开设 · ${
              item.isCommonRequired ? '高概率共同必修' : '分班/选修课程'
            }`,
          },
          ...(item.segments.length > 1 &&
          (item.teachers.length > 1 || item.locations.length > 1)
            ? [
                {
                  label: `分段安排（${item.segments.length} 段）`,
                  value: segmentLines.join('；'),
                },
              ]
            : []),
          {
            label: '来源历史班级',
            value: item.sourceClassNames.join('、'),
          },
        ],
      }
    })
  }, [mergedCourses, result])

  const referenceGrade = targetGrade + effectiveReferenceGradeDelta
  /** 当前生效参考学期的可读标签 */
  const effectiveReferenceTermLabel = useMemo(() => {
    if (!selectedTarget || !effectiveReferenceTermKey) return null
    return (
      selectedTarget.availableReferenceTerms.find(
        (item) => item.termKey === effectiveReferenceTermKey,
      )?.termLabel ?? effectiveReferenceTermKey
    )
  }, [effectiveReferenceTermKey, selectedTarget])

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden p-4">
      {/* 顶部标题与数据源控制 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                前瞻课表推算
              </h2>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                参考往届同专业 · 仅供选课与规划参考
              </span>
              {sourceInfo?.loaded && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {sourceInfo.isCustomReference ? '独立历史参考档案' : '复用全校课表档案'}：
                  {sourceInfo.sourceName}
                </span>
              )}
              {forecastTargets.length > 0 && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  已解锁 {forecastTargets.length} 个未来学期
                </span>
              )}
              {terms.length > 0 && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  课表库 {terms.length} 个学期
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedTarget
                ? `基于已上传的多学期全校课表，复用历史同季节学期推算「${selectedTarget.targetTermLabel}」可能课程`
                : '官方课表尚未发布前，根据一年前同专业上一年级历史课表（如 2024 级参考 2023 级）推算下学期可能课程'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 多学期「预测目标学期」选择器（仅当存在自动推算目标时显示） */}
          {forecastTargets.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/80 px-2.5 py-1.5 dark:border-amber-800 dark:bg-amber-950/40">
              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="shrink-0 text-[11px] font-medium text-amber-900 dark:text-amber-200">
                预测目标学期
              </span>
              <select
                aria-label="选择预测目标学期"
                value={selectedTargetTermKey ?? ''}
                onChange={(e) => handleSelectTargetTerm(e.target.value)}
                className="max-w-72 truncate rounded-lg border border-amber-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-amber-500 dark:border-amber-900 dark:bg-slate-950 dark:text-slate-100"
              >
                {forecastTargets.map((target) => (
                  <option key={target.targetTermKey} value={target.targetTermKey}>
                    {target.targetTermLabel}（{offsetDescription(target.offsetSemesters)} · 复用{' '}
                    {target.defaultReferenceTermLabel}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* 历史参考学期切换（同一目标学期有多个同季节历史档案时） */}
          {selectedTarget && selectedTarget.availableReferenceTerms.length > 1 && (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800/50">
              <span className="shrink-0 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                参考学期
              </span>
              <select
                aria-label="选择历史参考学期"
                value={effectiveReferenceTermKey ?? ''}
                onChange={(e) => handleSelectReferenceTerm(e.target.value)}
                className="max-w-64 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-amber-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {selectedTarget.availableReferenceTerms.map((item) => (
                  <option key={item.termKey} value={item.termKey}>
                    {item.termLabel}（届次差 {item.gradeDelta}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {allowLocalCampusImport && (
            <div className="flex flex-wrap items-center gap-2">
              {sourceInfo?.isCustomReference && (
                <button
                  type="button"
                  onClick={() => void handleClearReferenceArchive()}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  切回主档案
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePickReferenceArchive()}
                className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:opacity-95"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <FileJson className="h-4 w-4" />
                <span>
                  {sourceInfo?.loaded ? '另选历史学期档案 (.jsonl)' : '加载历史课表 (.jsonl)'}
                </span>
              </button>
            </div>
          )}
          {isWebRuntime && (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              <Compass className="h-3.5 w-3.5" />
              数据源由管理员在管理端统一发布（只读）
            </span>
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

      {!sourceInfo?.loaded ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
            <Compass className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            {isWebRuntime ? '管理员暂未发布前瞻课表数据源' : '请先加载一份历史学期全校课表 (.jsonl)'}
          </h3>
          <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {isWebRuntime ? (
              '前瞻课表推算所选用的全校课表档案 / 独立历史参考档案均由管理员在管理端统一维护与发布。发布后你可以按学院、专业与年级只读查看推算结果。当前暂未发布，请稍后再来查看。'
            ) : (
              <>
                例如你是 <strong>2024 级</strong>，想提前查看下学期可能的课表，可加载一年前对应学期的{' '}
                <code>timetables-*.jsonl</code>，系统将自动匹配 <strong>2023 级同专业</strong> 的历史排课并标注多班共修必修课。
              </>
            )}
          </p>
          {allowLocalCampusImport ? (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handlePickMainArchive()}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-xs"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                <FileJson className="h-4 w-4" />
                加载全校共享课表档案
              </button>
              <button
                type="button"
                onClick={() => void handlePickReferenceArchive()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                仅作为前瞻参考档案加载
              </button>
            </div>
          ) : (
            <p className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
              <Compass className="h-3.5 w-3.5" />
              本页为只读推算，如需发布数据源请联系管理员
            </p>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
          {/* 左侧推算条件配置区 */}
          <div className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            {/* 推算映射可视化卡片 */}
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
              <div className="flex items-center justify-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                <span className="rounded-lg bg-white px-2 py-1 shadow-2xs dark:bg-slate-900">
                  我的：{targetGrade} 级
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-amber-600" />
                <span className="rounded-lg bg-amber-600 px-2 py-1 text-white">
                  参考：{referenceGrade} 级
                </span>
              </div>
              <p className="mt-2 text-center text-[11px] text-amber-800/90 dark:text-amber-300/90">
                自动提取同专业 {referenceGrade} 级历史排课作为前瞻预览
              </p>
              {selectedTarget && (
                <div className="mt-2 space-y-1 border-t border-amber-200/70 pt-2 text-center text-[10px] text-amber-900/90 dark:border-amber-900/60 dark:text-amber-200/90">
                  <div className="font-semibold">
                    目标学期：{selectedTarget.targetTermLabel}
                  </div>
                  {effectiveReferenceTermLabel && (
                    <div>
                      参考学期：{effectiveReferenceTermLabel}（届次差{' '}
                      {effectiveReferenceGradeDelta}）
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 年级与届次偏移 */}
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  我的年级
                </span>
                <select
                  value={targetGrade}
                  onChange={(e) => {
                    setTargetGrade(Number(e.target.value))
                    setSelectedRefClassKey(null)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {gradeChoices.map((g) => (
                    <option key={g} value={g}>
                      {g} 级
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  参考届次
                </span>
                <select
                  value={effectiveReferenceGradeDelta}
                  disabled={Boolean(selectedTarget) && Boolean(effectiveReferenceTermKey)}
                  onChange={(e) => {
                    setGradeDelta(Number(e.target.value))
                    setSelectedRefClassKey(null)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800/60"
                >
                  <option value={-1}>前 1 届（一年前）</option>
                  <option value={-2}>前 2 届（两年前）</option>
                  <option value={-3}>前 3 届（三年前）</option>
                  <option value={0}>同届（当前档案）</option>
                </select>
                {selectedTarget && effectiveReferenceTermKey && (
                  <span className="mt-1 block text-[10px] leading-relaxed text-slate-400 dark:text-slate-500">
                    由所选参考学期自动决定，如需修改请在上方切换「参考学期」
                  </span>
                )}
              </label>
            </div>

            {/* 学院与专业 */}
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  所属学院
                </span>
                <select
                  value={college}
                  onChange={(e) => {
                    setCollege(e.target.value)
                    setSelectedRefClassKey(null)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="ALL">全部学院</option>
                  {sourceInfo.colleges.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <div>
                <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  目标专业（共 {filteredOptions.length} 个）
                </span>
                <div className="relative mb-1.5">
                  <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={majorSearch}
                    onChange={(e) => setMajorSearch(e.target.value)}
                    placeholder="过滤专业名称..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs text-slate-800 outline-none focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <select
                  aria-label="选择目标专业"
                  value={selectedMajor}
                  onChange={(e) => {
                    setSelectedMajor(e.target.value)
                    setSelectedRefClassKey(null)
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {filteredOptions.map((o) => (
                    <option key={`${o.collegeName}||${o.majorName}`} value={o.majorName}>
                      {o.majorName}（含 {o.availableGrades.join('/')} 级）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 参考班级切换 */}
            {result && result.referenceClasses.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  <span>参考班级范围（{result.referenceClasses.length} 个班）</span>
                </div>
                <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedRefClassKey(null)}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                      selectedRefClassKey === null
                        ? 'border-blue-500 bg-blue-50 font-semibold text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    综合全部 {result.referenceClasses.length} 个同专业班级（标注共修率）
                  </button>
                  {result.referenceClasses.map((cls) => (
                    <button
                      key={cls.key}
                      type="button"
                      onClick={() => setSelectedRefClassKey(cls.key)}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                        selectedRefClassKey === cls.key
                          ? 'border-blue-500 bg-blue-50 font-semibold text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <span className="truncate">{cls.className}</span>
                      <span className="ml-2 shrink-0 text-[10px] opacity-75">
                        {cls.courseCount} 门
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 筛选与统计 */}
            {result && result.courses.length > 0 && (
              <div className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                {result.referenceClasses.length > 1 && selectedRefClassKey === null && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={onlyCommonRequired}
                      onChange={(e) => setOnlyCommonRequired(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>仅看高概率共修必修（≥60% 班开设）</span>
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-center dark:bg-slate-950">
                  <div>
                    <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {result.courses.length}
                    </div>
                    <div className="text-[10px] text-slate-500">推算总排课</div>
                  </div>
                  <div>
                    <div className="text-base font-bold text-emerald-600">
                      {commonRequiredCount}
                    </div>
                    <div className="text-[10px] text-slate-500">高概率共修课</div>
                  </div>
                </div>

                {mergedCourses.length < displayedCourses.length && (
                  <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
                    同一课程不同周次的分段已合并：{mergedCourses.length} 门课程（原始{' '}
                    {displayedCourses.length} 条排课）
                  </p>
                )}

                {selectedRefClassKey && (
                  <button
                    type="button"
                    onClick={() => void handlePrepareImportRefClass()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-emerald-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导入此参考班为当前学期草稿
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 右侧前瞻课表展示区 */}
          <div className="flex min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
            {result && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  result.matchMode === 'NOT_FOUND'
                    ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                    : 'border-amber-200 bg-amber-50/85 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200'
                }`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="leading-relaxed">{result.notice}</span>
              </div>
            )}

            <div className="min-h-0 flex-1">
              {loading ? (
                <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  正在推算前瞻课表...
                </div>
              ) : result ? (
                <ReadOnlyWeekGrid
                  key={`${selectedTarget?.targetTermKey ?? 'legacy'}-${effectiveReferenceTermKey ?? 'default'}-${result.targetGrade}-${result.referenceGrade}-${result.majorName}-${result.selectedReferenceClassKey ?? 'all'}`}
                  items={gridItems}
                  mergedFromCount={displayedCourses.length}
                  defaultWeek={0}
                  headerTitle={
                    selectedTarget
                      ? `${selectedTarget.targetTermLabel} · ${result.targetGrade} 级「${result.majorName}」前瞻课表`
                      : `${result.targetGrade} 级「${result.majorName}」前瞻参考课表`
                  }
                  headerSubtitle={
                    selectedTarget && effectiveReferenceTermLabel
                      ? `${result.collegeName} · 复用 ${effectiveReferenceTermLabel} 的 ${result.referenceGrade} 级同专业历史课表推算`
                      : `${result.collegeName} · 依据 ${result.referenceGrade} 级同专业历史课表推算`
                  }
                  emptyMessage={
                    result.matchMode === 'NOT_FOUND'
                      ? `当前档案中未找到 ${result.referenceGrade} 级「${result.majorName}」历史排课，请尝试切换年级或加载对应学年档案`
                      : '当前筛选条件下暂无前瞻课程'
                  }
                />
              ) : (
                <div className="flex h-full items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                  请在左侧选择专业与年级以生成前瞻参考课表
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 导入参考班为草稿确认弹窗 */}
      {pendingPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4 text-amber-600" />
              导入前瞻参考课表为草稿
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              即将把历史参考班 <strong>{pendingPreview.sourceTermLabel}</strong> 导入到当前学期「
              <strong>{activeSemester?.displayName}</strong>」作为提前规划草稿。正式课表发布后，你可以随时通过正方教务重新同步覆盖。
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
                {committing ? '正在写入...' : '确认导入草稿'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
