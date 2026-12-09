import { describe, expect, it } from 'vitest'

import {
  DATASET_LABELS,
  formatTimestamp,
  offsetDescription,
  shortDigest,
  shortTermLabel,
} from '../src/components/webAdminLabels'

describe('管理台文案与格式化', () => {
  it('数据集标签覆盖三种档案类型', () => {
    expect(Object.keys(DATASET_LABELS).sort()).toEqual([
      'campus_snapshot',
      'class_archive',
      'forecast_reference',
    ])
  })

  it('时间戳按本地时间补零，空值显示占位符', () => {
    const stamp = new Date(2026, 11, 9, 8, 5).getTime()
    expect(formatTimestamp(stamp)).toBe('2026-12-09 08:05')
    expect(formatTimestamp(0)).toBe('—')
  })

  it('摘要过长时截断并加省略号', () => {
    expect(shortDigest(null)).toBe('—')
    expect(shortDigest('abc')).toBe('abc')
    expect(shortDigest('0123456789abcdef')).toBe('0123456789ab…')
  })

  it('学期名压缩掉「学年」与多余空格', () => {
    expect(shortTermLabel('2026-2027 学年第 1 学期', '—')).toBe('2026-2027 第1学期')
    expect(shortTermLabel('   ', '2026-2027 第1学期')).toBe('2026-2027 第1学期')
    expect(shortTermLabel(null, '—')).toBe('—')
  })

  it('学期偏移描述区分当前、下个与更远', () => {
    expect(offsetDescription(0)).toBe('当前学期')
    expect(offsetDescription(-1)).toBe('当前学期')
    expect(offsetDescription(1)).toBe('下学期')
    expect(offsetDescription(2)).toBe('一年后')
    expect(offsetDescription(5)).toBe('5 个学期后')
  })
})
