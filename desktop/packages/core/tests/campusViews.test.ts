import { describe, expect, it } from 'vitest'
import {
  buildForecastSchedule,
  buildRoomScheduleIndex,
  collectForecastOptions,
  parseCampusSnapshot,
  parseClassTimetablesJsonl,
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
