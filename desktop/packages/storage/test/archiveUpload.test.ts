import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

/** 构造某个学期、某个年级的班级课表 JSONL（用于多学期库测试） */
function buildTermJsonl(input: {
  yearStart: number
  term: 1 | 2
  gradeYear: number
  className: string
  courseTitle: string
  teacher: string
  place: string
  weekday: number
}): string {
  return JSON.stringify({
    class_id: `${input.className}-id`,
    class_name: input.className,
    grade_id: String(input.gradeYear),
    college_name: '计算机与网络空间安全学院',
    major_name: '软件工程',
    campus: '旗山校区',
    // 让内容自带学期字段，覆盖「由内容推断学期」的主路径
    xnm: String(input.yearStart),
    xqm: input.term === 1 ? '3' : '12',
    courses: [
      {
        title: input.courseTitle,
        teacher: input.teacher,
        place: input.place,
        weekday: input.weekday,
        list_sessions: [1, 2],
        list_weeks: [1, 16],
      },
    ],
  })
}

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
      expect(restarted.listTerms().terms).toHaveLength(0)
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

describe('ClassTimetableArchiveService multi-term archive library', () => {
  const buildService = (): { dir: string; svc: ClassTimetableArchiveService } => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-storage-multi-term-'))
    return { dir, svc: new ClassTimetableArchiveService(dir) }
  }

  it('uploads multiple terms, derives term keys, persists index and hydrates across restarts', () => {
    const { dir, svc } = buildService()
    try {
      const spring2025 = svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        { sourceName: 'timetables-2025-2.jsonl', setAsActive: false },
      )
      expect(spring2025.termKey).toBe('2025-2')
      expect(spring2025.termLabel).toBe('2025-2026 学年第 2 学期')
      expect(spring2025.totalClasses).toBe(1)
      expect(spring2025.totalRooms).toBe(1)

      const autumn2026 = svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        { sourceName: 'timetables-2026-1.jsonl', setAsActive: true },
      )
      expect(autumn2026.termKey).toBe('2026-1')

      const overview = svc.listTerms()
      expect(overview.activeTermKey).toBe('2026-1')
      expect(overview.terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
      expect(overview.terms.map((t) => t.isActive)).toEqual([true, false])

      // 磁盘结构：terms/index.json + terms/<termKey>.jsonl
      expect(existsSync(join(dir, 'terms', 'index.json'))).toBe(true)
      expect(existsSync(join(dir, 'terms', '2026-1.jsonl'))).toBe(true)
      expect(existsSync(join(dir, 'terms', '2025-2.jsonl'))).toBe(true)
      // 旧版单档案文件不再产生
      expect(existsSync(join(dir, 'active-class-timetables.jsonl'))).toBe(false)

      // 重启后水合多学期库
      const restarted = new ClassTimetableArchiveService(dir)
      const rehydrated = restarted.listTerms()
      expect(rehydrated.activeTermKey).toBe('2026-1')
      expect(rehydrated.terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
      expect(restarted.getInfo()?.sourceName).toBe('timetables-2026-1.jsonl')
      expect(restarted.getInfo('2025-2')?.totalClasses).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('queries school schedule, room index and forecast per termKey', () => {
    const { dir, svc } = buildService()
    try {
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        { sourceName: 'timetables-2025-2.jsonl' },
      )
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        { sourceName: 'timetables-2026-1.jsonl' },
      )

      // 默认活跃学期 = 最后上传的 2026-1
      expect(svc.getActiveTermKey()).toBe('2026-1')
      expect(svc.getInfo()?.sourceName).toBe('timetables-2026-1.jsonl')
      expect(svc.getInfo('2025-2')?.sourceName).toBe('timetables-2025-2.jsonl')

      // 全校班级检索按学期隔离
      const autumnClasses = svc.search({ keyword: '软件工程' })
      expect(autumnClasses).toHaveLength(1)
      expect(autumnClasses[0].className).toBe('2025级软件工程1班')
      const springClasses = svc.search({ keyword: '软件工程' }, '2025-2')
      expect(springClasses).toHaveLength(1)
      expect(springClasses[0].className).toBe('2024级软件工程1班')

      // 按 classKey + termKey 查班级课表
      const springDetail = svc.getClassSchedule(springClasses[0].key, '2025-2')
      expect(springDetail?.courses[0].name).toBe('软件工程导论')
      expect(springDetail?.courses[0].location).toBe('笃行1-201')
      const autumnDetail = svc.getClassSchedule(autumnClasses[0].key, '2026-1')
      expect(autumnDetail?.courses[0].name).toBe('数据结构与算法')

      // 教室索引按学期隔离
      expect(svc.getRoomIndexOverview().totalRooms).toBe(1)
      expect(svc.getRoomIndexOverview('2025-2').totalRooms).toBe(1)
      expect(svc.listIndexedRooms({})[0].roomName).toBe('理工3-305')
      expect(svc.listIndexedRooms({}, '2025-2')[0].roomName).toBe('笃行1-201')
      expect(svc.getRoomScheduleDetail('笃行1-201')).toBeNull()
      expect(
        svc.getRoomScheduleDetail('笃行1-201', '2025-2')?.slots[0].courseName,
      ).toBe('软件工程导论')

      // 前瞻参考数据源按学期切换（custom reference 优先，否则复用指定学期）
      const autumnForecastInfo = svc.getForecastSourceInfo('2026-1')
      expect(autumnForecastInfo.loaded).toBe(true)
      expect(autumnForecastInfo.sourceName).toBe('timetables-2026-1.jsonl')
      expect(autumnForecastInfo.availableGrades).toEqual([2025])
      const springForecastInfo = svc.getForecastSourceInfo('2025-2')
      expect(springForecastInfo.availableGrades).toEqual([2024])
      expect(svc.getForecastOptions('2025-2')[0].availableGrades).toEqual([2024])
      expect(svc.getForecastOptions('2026-1')[0].availableGrades).toEqual([2025])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('switches the active term and recomputes lookahead targets', () => {
    const { dir, svc } = buildService()
    try {
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        { sourceName: 'timetables-2025-2.jsonl', setAsActive: false },
      )
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        { sourceName: 'timetables-2026-1.jsonl', setAsActive: true },
      )

      // 2026-1 为活跃学期：未来 4 个连续学期全部可推算
      const targets = svc.getForecastTermTargets()
      expect(targets.map((t) => t.targetTermKey)).toEqual([
        '2026-2',
        '2027-1',
        '2027-2',
        '2028-1',
      ])
      expect(targets.map((t) => t.defaultGradeDelta)).toEqual([-1, -1, -2, -2])

      // 切换到 2025-2 后，基准学期变化 -> 目标学期整体前移
      const afterSwitch = svc.setActiveTerm('2025-2')
      expect(afterSwitch.activeTermKey).toBe('2025-2')
      const springTargets = svc.getForecastTermTargets()
      // 基准学期 2025-2：2026-1 本身即库中最新秋季学期，不能作为自身的历史参考源，故被跳过；
      // 2026-2(春)、2027-1(秋)、2027-2(春) 均存在更早的同季节历史学期，可正常推算。
      expect(springTargets.map((t) => t.targetTermKey)).toEqual([
        '2026-2',
        '2027-1',
        '2027-2',
      ])
      expect(springTargets.map((t) => t.targetTerm)).toEqual([2, 1, 2])
      expect(springTargets.map((t) => t.defaultGradeDelta)).toEqual([-1, -1, -2])

      // 按 targetTermKey 直接推算：自动解析默认参考学期与届次差
      const forecastViaTarget = svc.computeForecast({
        majorName: '软件工程',
        targetGrade: 2025,
        targetTermKey: '2027-2',
      })
      // 2027-2 默认参考 2025-2（gradeDelta=-2），参考届次 = 2025 - 2 = 2023
      expect(forecastViaTarget.referenceGrade).toBe(2023)
      expect(forecastViaTarget.matchMode).toBe('NOT_FOUND')

      // 显式指定 referenceTermKey 时以其为准
      const forecastViaReference = svc.computeForecast({
        majorName: '软件工程',
        targetGrade: 2025,
        referenceTermKey: '2025-2',
        gradeDelta: -1,
      })
      expect(forecastViaReference.referenceGrade).toBe(2024)
      expect(forecastViaReference.matchMode).toBe('EXACT_MAJOR')
      expect(forecastViaReference.courses[0].arrangement.name).toBe('软件工程导论')

      // 未知学期抛出明确错误
      expect(() => svc.setActiveTerm('2030-1')).toThrow(/未找到学期/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('deletes a single term while keeping the rest of the library intact', () => {
    const { dir, svc } = buildService()
    try {
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        { sourceName: 'timetables-2025-2.jsonl' },
      )
      svc.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        { sourceName: 'timetables-2026-1.jsonl' },
      )

      const afterDelete = svc.deleteTerm('2026-1')
      expect(afterDelete.terms.map((t) => t.termKey)).toEqual(['2025-2'])
      // 活跃学期自动回落为剩余最新学期
      expect(afterDelete.activeTermKey).toBe('2025-2')
      expect(existsSync(join(dir, 'terms', '2026-1.jsonl'))).toBe(false)
      expect(existsSync(join(dir, 'terms', '2025-2.jsonl'))).toBe(true)
      expect(svc.getInfo('2026-1')).toBeNull()
      // 仅剩 2025-2（春季）时，只能推算未来春季学期（2027-2 由 2025-2 推，gradeDelta=-2）
      const remainingTargets = svc.getForecastTermTargets()
      expect(remainingTargets.map((t) => t.targetTermKey)).toEqual(['2026-2', '2027-2'])
      expect(remainingTargets.every((t) => t.targetTerm === 2)).toBe(true)

      // 删除最后学期后库为空
      const empty = svc.deleteTerm('2025-2')
      expect(empty.terms).toHaveLength(0)
      expect(empty.activeTermKey).toBeNull()
      expect(() => svc.deleteTerm('2025-2')).toThrow(/未找到学期/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('smoothly migrates the legacy single-archive files into the multi-term library', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-storage-legacy-migration-'))
    try {
      // 模拟线上旧版数据：active + forecast 两个单档案文件
      writeFileSync(join(dir, 'active-class-timetables.jsonl'), SAMPLE_JSONL, 'utf8')
      writeFileSync(
        join(dir, 'active-class-timetables.meta.json'),
        JSON.stringify({
          originalPath: 'timetables-2026-1.jsonl',
          sourceName: 'timetables-2026-1.jsonl',
          savedAt: 1,
        }),
        'utf8',
      )
      writeFileSync(join(dir, 'forecast-class-timetables.jsonl'), SAMPLE_JSONL, 'utf8')
      writeFileSync(
        join(dir, 'forecast-class-timetables.meta.json'),
        JSON.stringify({
          originalPath: 'timetables-2025-2.jsonl',
          sourceName: 'timetables-2025-2.jsonl',
          savedAt: 1,
        }),
        'utf8',
      )

      const svc = new ClassTimetableArchiveService(dir)
      const overview = svc.listTerms()
      // 旧版 active 迁移为活跃学期 2026-1，旧版 forecast 迁移为历史学期 2025-2
      expect(overview.activeTermKey).toBe('2026-1')
      expect(overview.terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
      expect(svc.getInfo()?.sourceName).toBe('timetables-2026-1.jsonl')
      expect(svc.getRoomIndexOverview().totalRooms).toBe(1)

      // 旧版独立前瞻参考档案仍作为 custom_reference 兼容可用
      const forecastInfo = svc.getForecastSourceInfo()
      expect(forecastInfo.loaded).toBe(true)
      expect(forecastInfo.isCustomReference).toBe(true)
      expect(forecastInfo.sourceName).toBe('timetables-2025-2.jsonl')

      // 迁移后即可自动生成多学期前瞻目标
      expect(svc.getForecastTermTargets().map((t) => t.targetTermKey)).toEqual([
        '2026-2',
        '2027-1',
        '2027-2',
        '2028-1',
      ])

      // active 旧文件已清理，forecast 旧文件保留（向后兼容 custom_reference）
      expect(existsSync(join(dir, 'active-class-timetables.jsonl'))).toBe(false)
      expect(existsSync(join(dir, 'terms', 'index.json'))).toBe(true)

      // 重启后不会重复迁移或产生脏数据
      const restarted = new ClassTimetableArchiveService(dir)
      expect(restarted.listTerms().terms.map((t) => t.termKey)).toEqual(['2026-1', '2025-2'])
      expect(restarted.getForecastSourceInfo().isCustomReference).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('课表文件读取上限', () => {
  it('超过 64MB 的文件在读取前就被拒绝，不会整份读进内存', () => {
    const dir = mkdtempSync(join(tmpdir(), 'class-archive-size-'))
    try {
      const filePath = join(dir, 'huge.jsonl')
      // 64MB + 1 字节：足以触发上限，同时避免写更多无用数据
      writeFileSync(filePath, Buffer.alloc(64 * 1024 * 1024 + 1, 0x20))
      const service = new ClassTimetableArchiveService(join(dir, 'storage'))
      expect(() => service.loadFromFile(filePath)).toThrow(/课表文件过大/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('多学期索引写入去重', () => {
  it('索引内容未变化时不再整份重写 terms/index.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'class-archive-index-dedupe-'))
    try {
      const service = new ClassTimetableArchiveService(dir)
      service.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2025,
          term: 2,
          gradeYear: 2024,
          className: '2024级软件工程1班',
          courseTitle: '软件工程导论',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
        }),
        { sourceName: 'timetables-2025-2.jsonl', setAsActive: false },
      )
      service.upsertTermFromRawText(
        buildTermJsonl({
          yearStart: 2026,
          term: 1,
          gradeYear: 2025,
          className: '2025级软件工程1班',
          courseTitle: '数据结构与算法',
          teacher: '林老师',
          place: '理工3-305',
          weekday: 3,
        }),
        { sourceName: 'timetables-2026-1.jsonl', setAsActive: true },
      )

      const indexPath = join(dir, 'terms', 'index.json')
      const before = readFileSync(indexPath, 'utf8')
      expect(JSON.parse(before).activeTermKey).toBe('2026-1')

      // 重新水合后把活跃学期设置为当前值：语义没变，索引不应被重写（updatedAt 保持不变）
      const restarted = new ClassTimetableArchiveService(dir)
      restarted.setActiveTerm('2026-1')
      expect(readFileSync(indexPath, 'utf8')).toBe(before)

      // 真正切换活跃学期时必须写盘
      restarted.setActiveTerm('2025-2')
      const after = readFileSync(indexPath, 'utf8')
      expect(after).not.toBe(before)
      expect(JSON.parse(after).activeTermKey).toBe('2025-2')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('班级检索按 key 去重', () => {
  it('档案中同一班级重复出现时，search 按 key 去重并保留课程数更高的条目', () => {
    const dir = mkdtempSync(join(tmpdir(), 'class-archive-search-dedupe-'))
    try {
      const service = new ClassTimetableArchiveService(dir)
      const firstLine = JSON.stringify({
        class_id: '1B49CCF227C5CA23E06302C14D3B203A',
        class_name: '2024级网络空间安全1班',
        grade_id: '2024',
        college_name: '计算机与网络空间安全学院（软件学院）',
        major_name: '网络空间安全',
        campus: '旗山校区',
        course_count: 1,
        courses: [
          {
            title: '计算机网络',
            teacher: '陈老师',
            place: '计网楼203',
            weekday: 1,
            start_section: 1,
            end_section: 2,
            weeks: [1, 2, 3],
          },
        ],
      })
      const duplicateLine = JSON.stringify({
        class_id: '1B49CCF227C5CA23E06302C14D3B203A',
        class_name: '2024级网络空间安全1班',
        grade_id: '2024',
        college_name: '计算机与网络空间安全学院（软件学院）',
        major_name: '网络空间安全',
        campus: '旗山校区',
        course_count: 2,
        courses: [
          {
            title: '计算机网络',
            teacher: '陈老师',
            place: '计网楼203',
            weekday: 1,
            start_section: 1,
            end_section: 2,
            weeks: [1, 2, 3],
          },
          {
            title: '密码学基础',
            teacher: '王老师',
            place: '计网楼301',
            weekday: 3,
            start_section: 3,
            end_section: 4,
            weeks: [1, 2, 3],
          },
        ],
      })
      service.upsertTermFromRawText(`${firstLine}\n${duplicateLine}\n`, {
        sourceName: 'timetables-2026-1.jsonl',
        setAsActive: true,
      })

      const results = service.search(
        { college: '计算机与网络空间安全学院（软件学院）', onlyWithCourses: true, limit: 50 },
        '2026-1',
      )
      expect(results).toHaveLength(1)
      expect(results[0]?.className).toBe('2024级网络空间安全1班')
      expect(results[0]?.courseCount).toBe(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
