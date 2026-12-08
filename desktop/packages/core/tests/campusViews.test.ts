import { describe, expect, it } from 'vitest'
import {
  buildForecastSchedule,
  buildRoomScheduleIndex,
  collectForecastOptions,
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
