import { mkdtempSync, rmSync } from 'node:fs'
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
})
