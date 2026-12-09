import type { CampusAuditLogEntry, CampusDatasetType } from '@fjnu-schedule/core'

export type DatasetKey = CampusDatasetType

export const DATASET_LABELS: Record<CampusDatasetType, string> = {
  class_archive: '全校课表档案',
  campus_snapshot: '空教室离线快照',
  forecast_reference: '前瞻课表参考档案',
}

export const ACTION_LABELS: Record<CampusAuditLogEntry['action'], string> = {
  upload: '导入',
  clear: '清除',
}

export const SOURCE_MODE_LABELS: Record<string, string> = {
  none: '暂无数据源',
  main_archive: '复用全校课表档案',
  custom_reference: '独立历史参考档案',
}

export const DATASET_ACCEPT: Record<DatasetKey, string> = {
  class_archive: '.jsonl,.json,.txt',
  campus_snapshot: '.json,application/json',
  forecast_reference: '.jsonl,.json,.txt',
}

export const TERM_ACCEPT = '.jsonl,.json,.txt'

export function formatTimestamp(ts: number): string {
  if (!ts) return '—'
  try {
    const d = new Date(ts)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return '—'
  }
}

export function shortDigest(digest: string | null): string {
  if (!digest) return '—'
  return digest.length > 12 ? `${digest.slice(0, 12)}…` : digest
}

/** 简短学期名（如 2026-2027 学年第 1 学期 => 2026-2027 第1学期） */
export function shortTermLabel(label: string | null | undefined, fallback: string): string {
  if (!label) return fallback
  const compact = label
    .replace(/\s*学年\s*/g, ' ')
    .replace(/\s*第\s*(\d)\s*学期\s*/g, ' 第$1学期')
    .replace(/\s+/g, ' ')
    .trim()
  return compact || fallback
}

/** 学期相对偏移的人类可读描述 */
export function offsetDescription(offset: number): string {
  if (offset <= 0) return '当前学期'
  if (offset === 1) return '下学期'
  if (offset === 2) return '一年后'
  return `${offset} 个学期后`
}
