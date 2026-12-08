import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClassTimetableArchiveService } from '../src/services/classTimetableArchiveService.js'

const SAMPLE_JSONL = JSON.stringify({
  class_id: '2024CS01',
  class_name: '2024级计算机科学1班',
  grade_id: '2024',
  college_name: '计算机与网络空间安全学院',
  major_name: '计算机科学与技术',
  campus: '旗山校区',
  course_count: 1,
  courses: [
    {
      title: '操作系统原理',
      teacher: '李老师',
      place: '笃行2-301',
      weekday: 2,
      sessions: '3-4节',
      weeks: '1-16周',
    },
  ],
})

describe('ClassTimetableArchiveService raw-text upload persistence', () => {
  it('persists main and forecast archives uploaded from raw text and hydrates across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-storage-archive-test-'))
    try {
      const svc = new ClassTimetableArchiveService(dir)
      const info = svc.loadFromRawText(SAMPLE_JSONL, 'timetables-2026-1.jsonl')
      expect(info.totalClasses).toBe(1)
      expect(info.classesWithCourses).toBe(1)
      expect(info.sourceName).toBe('timetables-2026-1.jsonl')

      const forecastInfo = svc.loadForecastArchiveFromRawText(
        SAMPLE_JSONL,
        'timetables-2025-2.jsonl',
      )
      expect(forecastInfo.loaded).toBe(true)
      expect(forecastInfo.isCustomReference).toBe(true)
      expect(forecastInfo.sourceName).toBe('timetables-2025-2.jsonl')

      // Simulate server restart and disk hydration
      const reloaded = new ClassTimetableArchiveService(dir)
      expect(reloaded.getInfo()?.totalClasses).toBe(1)
      expect(reloaded.getInfo()?.sourceName).toBe('timetables-2026-1.jsonl')
      expect(reloaded.getForecastSourceInfo().isCustomReference).toBe(true)
      expect(reloaded.getRoomIndexOverview().totalRooms).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clearMainArchive removes persisted files and empties memory indexes without touching custom reference', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-storage-clear-main-'))
    try {
      const svc = new ClassTimetableArchiveService(dir)
      svc.loadFromRawText(SAMPLE_JSONL, 'timetables-2026-1.jsonl')
      // 触发教室反建索引缓存
      expect(svc.getRoomIndexOverview().loaded).toBe(true)
      expect(svc.getForecastSourceInfo().sourceMode).toBe('main_archive')

      svc.clearMainArchive()

      expect(svc.getInfo()).toBeNull()
      expect(svc.getRoomIndexOverview().loaded).toBe(false)
      expect(svc.getRoomIndexOverview().totalRooms).toBe(0)
      expect(svc.listIndexedRooms({})).toHaveLength(0)
      expect(svc.getRoomScheduleDetail('笃行2-301')).toBeNull()
      expect(svc.search({})).toHaveLength(0)
      // 无独立参考档案时，前瞻数据源同步反映「无主档案」
      expect(svc.getForecastSourceInfo().loaded).toBe(false)
      expect(svc.getForecastSourceInfo().sourceMode).toBe('none')
      expect(svc.getForecastOptions()).toHaveLength(0)

      // 磁盘持久化文件已删除，重启后也不会再水合
      expect(existsSync(join(dir, 'active-class-timetables.jsonl'))).toBe(false)
      const restarted = new ClassTimetableArchiveService(dir)
      expect(restarted.getInfo()).toBeNull()
      expect(restarted.getRoomIndexOverview().loaded).toBe(false)
      expect(restarted.getForecastSourceInfo().loaded).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clearMainArchive keeps independently uploaded forecast reference usable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-storage-clear-main-forecast-'))
    try {
      const svc = new ClassTimetableArchiveService(dir)
      svc.loadFromRawText(SAMPLE_JSONL, 'timetables-2026-1.jsonl')
      svc.loadForecastArchiveFromRawText(SAMPLE_JSONL, 'timetables-2025-2.jsonl')

      svc.clearMainArchive()

      expect(svc.getInfo()).toBeNull()
      expect(svc.getRoomIndexOverview().loaded).toBe(false)
      const forecast = svc.getForecastSourceInfo()
      expect(forecast.loaded).toBe(true)
      expect(forecast.isCustomReference).toBe(true)
      expect(forecast.sourceMode).toBe('custom_reference')
      expect(forecast.sourceName).toBe('timetables-2025-2.jsonl')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
