import type { CourseNote } from '@fjnu-schedule/core'

export interface CourseColorStyle {
  index: number
  label: string
  swatch: string
  cardClass: string
  accentClass: string
}

export const COURSE_COLOR_PALETTE: readonly CourseColorStyle[] = [
  {
    index: 0,
    label: '晴空蓝',
    swatch: '#3b82f6',
    cardClass:
      'border-blue-200/90 bg-blue-50/90 text-blue-950 dark:border-blue-800/70 dark:bg-blue-950/55 dark:text-blue-100',
    accentClass: 'bg-blue-500',
  },
  {
    index: 1,
    label: '翠湖青',
    swatch: '#14b8a6',
    cardClass:
      'border-teal-200/90 bg-teal-50/90 text-teal-950 dark:border-teal-800/70 dark:bg-teal-950/55 dark:text-teal-100',
    accentClass: 'bg-teal-500',
  },
  {
    index: 2,
    label: '晚霞珊瑚',
    swatch: '#f43f5e',
    cardClass:
      'border-rose-200/90 bg-rose-50/90 text-rose-950 dark:border-rose-800/70 dark:bg-rose-950/55 dark:text-rose-100',
    accentClass: 'bg-rose-500',
  },
  {
    index: 3,
    label: '琥珀暖橘',
    swatch: '#f59e0b',
    cardClass:
      'border-amber-200/90 bg-amber-50/90 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/55 dark:text-amber-100',
    accentClass: 'bg-amber-500',
  },
  {
    index: 4,
    label: '鸢尾紫',
    swatch: '#8b5cf6',
    cardClass:
      'border-violet-200/90 bg-violet-50/90 text-violet-950 dark:border-violet-800/70 dark:bg-violet-950/55 dark:text-violet-100',
    accentClass: 'bg-violet-500',
  },
  {
    index: 5,
    label: '森野绿',
    swatch: '#10b981',
    cardClass:
      'border-emerald-200/90 bg-emerald-50/90 text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/55 dark:text-emerald-100',
    accentClass: 'bg-emerald-500',
  },
  {
    index: 6,
    label: '靛蓝夜空',
    swatch: '#6366f1',
    cardClass:
      'border-indigo-200/90 bg-indigo-50/90 text-indigo-950 dark:border-indigo-800/70 dark:bg-indigo-950/55 dark:text-indigo-100',
    accentClass: 'bg-indigo-500',
  },
  {
    index: 7,
    label: '青灰岩',
    swatch: '#0ea5e9',
    cardClass:
      'border-sky-200/90 bg-sky-50/90 text-sky-950 dark:border-sky-800/70 dark:bg-sky-950/55 dark:text-sky-100',
    accentClass: 'bg-sky-500',
  },
] as const

export function hashCourseColorIndex(courseName: string): number {
  const normalized = courseName.trim()
  let hash = 0
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % COURSE_COLOR_PALETTE.length
}

/** 唯一课程配色解析：优先读取 course_notes.customColorIndex，未设置则按课程名稳定哈希 */
export function resolveCourseColor(
  courseName: string,
  notes: readonly CourseNote[],
): CourseColorStyle {
  const normalized = courseName.trim()
  const note = notes.find((n) => n.courseName.trim() === normalized)
  const idx =
    note && note.customColorIndex !== null
      ? Math.max(0, Math.min(COURSE_COLOR_PALETTE.length - 1, note.customColorIndex))
      : hashCourseColorIndex(normalized)
  return COURSE_COLOR_PALETTE[idx]
}
