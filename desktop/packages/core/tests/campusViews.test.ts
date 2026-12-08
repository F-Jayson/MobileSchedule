import { describe, expect, it } from 'vitest'
import {
  buildForecastSchedule,
  buildForecastTermTargets,
  buildRoomScheduleIndex,
  collectForecastOptions,
  inferArchiveTermFromJsonl,
  parseCampusSnapshot,
  parseClassTimetablesJsonl,
  type ClassArchiveTermSummary,
} from '../src/index.js'

const sampleJsonl = [
  JSON.stringify({
    key: 'K-2023-SE-1',
    class_id: 'C1',
    class_name: '2023级软件工程1班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '软件工程',
    campus: '旗山校区',
    count: 2,
    courses: [
      {
        title: '软件工程导论',
        teacher: '张教授',
        place: '笃行1-201',
        weekday: 1,
        list_sessions: [1, 2],
        list_weeks: [1, 2, 3, 4],
      },
      {
        title: '软件测试实验',
        teacher: '林老师',
        place: '理工3-305',
        weekday: 3,
        list_sessions: [5, 6],
        list_weeks: [1, 2],
      },
    ],
  }),
  JSON.stringify({
    key: 'K-2023-SE-2',
    class_id: 'C2',
    class_name: '2023级软件工程2班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '软件工程',
    campus: '旗山校区',
    count: 1,
    courses: [
      {
        title: '软件工程导论',
        teacher: '张教授',
        place: '笃行1-201',
        weekday: 1,
        list_sessions: [1, 2],
        list_weeks: [1, 2, 3, 4],
      },
    ],
  }),
  JSON.stringify({
    key: 'K-2024-SE-1',
    class_id: 'C3',
    class_name: '2024级软件工程1班',
    grade_id: '2024',
    college_name: '计算机与网络空间安全学院',
    major_name: '软件工程',
    campus: '旗山校区',
    count: 0,
    courses: [],
  }),
].join('\n')

describe('RoomScheduleIndex & ForecastSchedule engines', () => {
  it('merges joint classes sharing the same classroom and timeslot cleanly', () => {
    const archive = parseClassTimetablesJsonl(sampleJsonl)
    const index = buildRoomScheduleIndex(archive)
    expect(index.totalRooms).toBe(2)

    const duxing = index.rooms.find((r) => r.roomName === '笃行1-201')
    expect(duxing).toBeDefined()
    expect(duxing?.building).toBe('笃行')
    expect(duxing?.slots).toHaveLength(1)
    expect(duxing?.slots[0].classNames).toEqual(['2023级软件工程1班', '2023级软件工程2班'])
  })

  it('infers 2024 grade forecast schedule from 2023 same-major classes and marks common courses', () => {
    const archive = parseClassTimetablesJsonl(sampleJsonl)
    const options = collectForecastOptions(archive)
    expect(options).toHaveLength(1)
    expect(options[0].availableGrades).toEqual([2024, 2023])

    const forecast = buildForecastSchedule(archive, {
      collegeName: '计算机与网络空间安全学院',
      majorName: '软件工程',
      targetGrade: 2024,
    })
    expect(forecast.matchMode).toBe('EXACT_MAJOR')
    expect(forecast.referenceGrade).toBe(2023)
    expect(forecast.referenceClasses).toHaveLength(2)
    expect(forecast.courses).toHaveLength(2)

    const intro = forecast.courses.find((c) => c.arrangement.name === '软件工程导论')
    expect(intro?.matchedClassCount).toBe(2)
    expect(intro?.isCommonRequired).toBe(true)

    const lab = forecast.courses.find((c) => c.arrangement.name === '软件测试实验')
    expect(lab?.matchedClassCount).toBe(1)
    expect(lab?.isCommonRequired).toBe(false)
  })
})

// ==================== 多学期全校课表库与前瞻目标推算 ====================

describe('inferArchiveTermFromJsonl multi-term inference', () => {
  const record = (extra: Record<string, unknown>): string =>
    JSON.stringify({
      key: 'K-1',
      class_id: 'C1',
      class_name: '2024级软件工程1班',
      grade_id: '2024',
      college_name: '计算机与网络空间安全学院',
      major_name: '软件工程',
      campus: '旗山校区',
      ...extra,
      courses: [
        {
          title: '数据结构',
          teacher: '张教授',
          place: '笃行1-201',
          weekday: 1,
          list_sessions: [1, 2],
          list_weeks: [1, 2],
        },
      ],
    })

  it('reads xnm/academic_year + xqm (zhengfang 3/12) from the JSONL content', () => {
    // 秋季学期：xqm=3
    const autumn = inferArchiveTermFromJsonl(record({ xnm: '2026', xqm: '3' }))
    expect(autumn).toEqual({
      termKey: '2026-1',
      yearStart: 2026,
      term: 1,
      termLabel: '2026-2027 学年第 1 学期',
    })

    // 春季学期：xqm=12
    const spring = inferArchiveTermFromJsonl(record({ academic_year: '2025', term: '12' }))
    expect(spring.termKey).toBe('2025-2')
    expect(spring.termLabel).toBe('2025-2026 学年第 2 学期')

    // academicYear + term 使用 1/2 口径
    const springViaTerm = inferArchiveTermFromJsonl(
      record({ academicYear: '2025-2026', term: 2 }),
      // 内容优先于文件名
      'timetables-2030-1.jsonl',
    )
    expect(springViaTerm.termKey).toBe('2025-2')
    expect(springViaTerm.term).toBe(2)
  })

  it('falls back to file name patterns when the content has no term fields', () => {
    expect(inferArchiveTermFromJsonl(record({}), 'timetables-2026-1.jsonl')).toMatchObject({
      termKey: '2026-1',
      yearStart: 2026,
      term: 1,
    })
    expect(inferArchiveTermFromJsonl(record({}), '2025-2026-2.jsonl')).toMatchObject({
      termKey: '2025-2',
      yearStart: 2025,
      term: 2,
    })
    expect(inferArchiveTermFromJsonl(record({}), '全校课表_2024学年_第2学期.jsonl')).toMatchObject(
      { termKey: '2024-2', yearStart: 2024, term: 2 },
    )
  })

  it('exposes the inferred term on the parsed archive and always returns a usable fallback', () => {
    const parsed = parseClassTimetablesJsonl(record({ xnm: '2026', xqm: '3' }), {
      sourceName: 'timetables-2026-1.jsonl',
    })
    expect(parsed.inferredTerm).toMatchObject({ termKey: '2026-1', term: 1 })

    // 内容与文件名都无法推断时，兜底当前正方学期（仍返回合法结构）
    const fallback = inferArchiveTermFromJsonl(record({}))
    expect(fallback.termKey).toMatch(/^\d{4}-[12]$/)
    expect([1, 2]).toContain(fallback.term)
    expect(fallback.termLabel).toContain('学年第')
  })
})

describe('buildForecastTermTargets multi-term lookahead', () => {
  const termSummary = (
    yearStart: number,
    term: 1 | 2,
  ): ClassArchiveTermSummary => ({
    termKey: `${yearStart}-${term}`,
    yearStart,
    term,
    termLabel: `${yearStart}-${yearStart + 1} 学年第 ${term} 学期`,
    sourceName: `timetables-${yearStart}-${term}.jsonl`,
    totalClasses: 1,
    classesWithCourses: 1,
    colleges: ['计算机与网络空间安全学院'],
    grades: [yearStart],
    totalRooms: 1,
    totalBuildings: 1,
    savedAt: 0,
    isActive: false,
  })

  it('produces four consecutive future terms from two archives of odd semester distance', () => {
    // 上传 2025-2（春季）+ 2026-1（秋季），活跃学期 2026-1
    const targets = buildForecastTermTargets(
      [termSummary(2025, 2), termSummary(2026, 1)],
      '2026-1',
      4,
    )

    expect(targets.map((t) => t.targetTermKey)).toEqual([
      '2026-2',
      '2027-1',
      '2027-2',
      '2028-1',
    ])
    expect(targets.map((t) => t.offsetSemesters)).toEqual([1, 2, 3, 4])
    // 同季节跨学年对应：2026-2 由 2025-2 推（-1），2027-2 由 2025-2 推（-2）
    expect(targets.map((t) => t.defaultGradeDelta)).toEqual([-1, -1, -2, -2])
    expect(targets.map((t) => t.defaultReferenceTermKey)).toEqual([
      '2025-2',
      '2026-1',
      '2025-2',
      '2026-1',
    ])
    expect(targets[0].targetTermLabel).toBe('2026-2027 学年第 2 学期')
    expect(targets[0].availableReferenceTerms).toEqual([
      { termKey: '2025-2', termLabel: '2025-2026 学年第 2 学期', gradeDelta: -1 },
    ])
  })

  it('keeps every same-season historical term as a switchable reference source', () => {
    const targets = buildForecastTermTargets(
      [termSummary(2023, 2), termSummary(2024, 2), termSummary(2025, 2), termSummary(2026, 1)],
      '2026-1',
      4,
    )
    const spring2027 = targets.find((t) => t.targetTermKey === '2027-2')
    expect(spring2027).toBeDefined()
    // 默认绑定最近的春季学期 2025-2，届次差 -2
    expect(spring2027?.defaultReferenceTermKey).toBe('2025-2')
    expect(spring2027?.defaultGradeDelta).toBe(-2)
    // 全部可选历史春季学期均保留，按年份倒序，并可自由切换
    expect(spring2027?.availableReferenceTerms).toEqual([
      { termKey: '2025-2', termLabel: '2025-2026 学年第 2 学期', gradeDelta: -2 },
      { termKey: '2024-2', termLabel: '2024-2025 学年第 2 学期', gradeDelta: -3 },
      { termKey: '2023-2', termLabel: '2023-2024 学年第 2 学期', gradeDelta: -4 },
    ])
  })

  it('skips future terms that have no same-season historical archive yet', () => {
    // 仅有秋季 2026-1：只能推算未来秋季学期，春季目标被跳过
    const targets = buildForecastTermTargets([termSummary(2026, 1)], '2026-1', 4)
    expect(targets.map((t) => t.targetTermKey)).toEqual(['2027-1', '2028-1'])
    expect(targets.every((t) => t.targetTerm === 1)).toBe(true)
    // 空库返回空数组
    expect(buildForecastTermTargets([], null, 4)).toEqual([])
  })
})

describe('parseCampusSnapshot lossless passthrough', () => {
  it('keeps Android CampusSnapshotCodec fields untouched instead of stripping them', () => {
    const raw = {
      formatVersion: 1,
      academicYear: '2026-2027',
      term: 1,
      xnm: '2026',
      xqm: '1',
      sourceDigest: 'A1B2C3D4E5F60718',
      sourceFingerprints: { classDirectory: 'fp-1', timetable: 'fp-2' },
      verifiedWeeks: [1, 2, 3],
      retainedUnverifiedWeeks: [20, 21],
      verifiedSections: [1, 2, 3, 4],
      generatedAt: '2026-11-30T12:00:00.000Z',
      rooms: [
        {
          id: 'r1',
          name: '笃行1-101',
          campus: '旗山校区',
          building: '笃行楼',
          category: '多媒体教室',
          capacity: 80,
          coverage: 'CONFIRMED',
          extraAndroidField: 'keep-me',
        },
      ],
      occupancy: { r1: '1:2:3,1:2:4' },
      diagnostics: {
        classDirectoryCount: 2,
        uniqueDirectoryKeys: 2,
        timetableCount: 2,
        timetablesWithCourses: 1,
        timetablesWithoutCourses: 1,
        courseRows: 1,
        skippedCourseRows: 0,
        uniqueTimetableKeys: 2,
        duplicateKeys: [],
        timetableExportsTjkbzxsdm: false,
        recordsAwaitingClassVerification: 0,
        placeCombinations: 1,
        uniquePlaceMatches: 1,
        ambiguousPlaces: [],
        unmatchedPlaces: [],
        normalizationAssists: [],
        rawCellsOnlyInTimetable: 0,
        rawCellsOnlyInUsage: 0,
        normalizedCellCount: 1,
        normalizedCellsMatch: true,
        roomIndexedCellCount: 1,
        observedWeeks: [1, 2, 3],
        observedSections: [1, 2, 3, 4],
        commonTeachingWeekMax: 20,
        sourceTermConsistent: true,
        emptyTimetableImpact: '有 1 条班级课表未返回课程。',
        calendarNote: '来源未附带校历。',
      },
    }

    const snapshot = parseCampusSnapshot(JSON.stringify(raw)) as typeof raw

    expect(snapshot.xnm).toBe('2026')
    expect(snapshot.xqm).toBe('1')
    expect(snapshot.sourceDigest).toBe('A1B2C3D4E5F60718')
    expect(snapshot.sourceFingerprints).toEqual({ classDirectory: 'fp-1', timetable: 'fp-2' })
    expect(snapshot.retainedUnverifiedWeeks).toEqual([20, 21])
    expect(snapshot.generatedAt).toBe('2026-11-30T12:00:00.000Z')
    expect(snapshot.diagnostics).toMatchObject({
      classDirectoryCount: 2,
      calendarNote: '来源未附带校历。',
      observedWeeks: [1, 2, 3],
    })
    // 房间级别的未知字段也不应被剥掉
    expect((snapshot.rooms[0] as Record<string, unknown>).extraAndroidField).toBe('keep-me')
    // 落盘再读回仍然无损（apiRouter / storage 中会做一次 JSON 序列化）
    const roundTripped = parseCampusSnapshot(JSON.stringify(snapshot)) as typeof raw
    expect(roundTripped.sourceDigest).toBe('A1B2C3D4E5F60718')
    expect(roundTripped.retainedUnverifiedWeeks).toEqual([20, 21])
  })
})
