import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ClassTimetableArchiveService } from '../src/main/services/classTimetableArchiveService.js'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-archive-views-'))
  tempDirs.push(dir)
  return dir
}

const SAMPLE_MAIN_JSONL = [
  JSON.stringify({
    key: 'c2023_1',
    class_id: '202301',
    class_name: '2023级计算机科学与技术1班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '计算机科学与技术',
    campus: '旗山校区',
    courses: [
      {
        title: '操作系统',
        teacher: '林老师',
        place: '致广1-104',
        weekday: 1,
        list_sessions: [1, 2],
        list_weeks: [1, 2, 3, 4],
      },
      {
        title: '编译原理',
        teacher: '陈老师',
        place: '笃行2-201',
        weekday: 3,
        list_sessions: [3, 4],
        list_weeks: [1, 2, 3, 4],
      },
    ],
  }),
  JSON.stringify({
    key: 'c2023_2',
    class_id: '202302',
    class_name: '2023级计算机科学与技术2班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '计算机科学与技术',
    campus: '旗山校区',
    courses: [
      {
        title: '操作系统',
        teacher: '林老师',
        place: '致广1-104',
        weekday: 1,
        list_sessions: [1, 2],
        list_weeks: [1, 2, 3, 4],
      },
    ],
  }),
  JSON.stringify({
    key: 'c2024_1',
    class_id: '202401',
    class_name: '2024级计算机科学与技术1班',
    grade_id: '2024',
    college_name: '计算机与网络空间安全学院',
    major_name: '计算机科学与技术',
    campus: '旗山校区',
    courses: [
      {
        title: '数据结构',
        teacher: '张老师',
        place: '致广1-104',
        weekday: 2,
        list_sessions: [3, 4],
        list_weeks: [1, 2, 3, 4],
      },
    ],
  }),
].join('\n')

const SAMPLE_FORECAST_JSONL = [
  JSON.stringify({
    key: 'f2023_spring',
    class_id: '202399',
    class_name: '2023级计算机科学与技术1班',
    grade_id: '2023',
    college_name: '计算机与网络空间安全学院',
    major_name: '计算机科学与技术',
    campus: '旗山校区',
    courses: [
      {
        title: '计算机网络',
        teacher: '王老师',
        place: '理工3-305',
        weekday: 4,
        list_sessions: [5, 6],
        list_weeks: [1, 2, 3, 4, 5, 6],
      },
    ],
  }),
].join('\n')

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('ClassTimetableArchiveService 多维查询与持久化', () => {
  it('支持持久化恢复、全校班级课表查询、教室合班合并与独立前瞻参考档案切换', () => {
    const dir = makeTempDir()
    const storageDir = join(dir, 'store')
    const mainFile = join(dir, 'timetables-main.jsonl')
    const forecastFile = join(dir, 'timetables-last-spring.jsonl')
    writeFileSync(mainFile, SAMPLE_MAIN_JSONL, 'utf8')
    writeFileSync(forecastFile, SAMPLE_FORECAST_JSONL, 'utf8')

    const service = new ClassTimetableArchiveService(storageDir)
    const loadInfo = service.loadFromFile(mainFile)
    expect(loadInfo.totalClasses).toBe(3)
    expect(loadInfo.grades).toEqual(['2024', '2023'])
    expect(loadInfo.persisted).toBe(true)

    // 按年级检索全校班级
    const grade2024 = service.search({ grade: '2024' })
    expect(grade2024).toHaveLength(1)
    expect(grade2024[0].key).toBe('c2024_1')

    // 单个班级课表详情
    const detail = service.getClassSchedule('c2023_1')
    expect(detail?.courses).toHaveLength(2)

    // 教室倒排索引自动合并合班
    const roomOverview = service.getRoomIndexOverview()
    expect(roomOverview.loaded).toBe(true)
    expect(roomOverview.totalRooms).toBe(2)
    const zhiguang = service.getRoomScheduleDetail('致广1-104')
    expect(zhiguang?.slots).toHaveLength(2)
    const osSlot = zhiguang?.slots.find((s) => s.courseName === '操作系统')
    expect(osSlot?.classNames).toHaveLength(2)

    // 默认复用主档案推算 2024 级 -> 参考 2023 级
    const defaultForecast = service.computeForecast({
      majorName: '计算机科学与技术',
      targetGrade: 2024,
    })
    expect(defaultForecast.referenceGrade).toBe(2023)
    expect(defaultForecast.courses.some((c) => c.arrangement.name === '操作系统')).toBe(true)

    // 加载独立的历史学期档案作为前瞻参考源
    const forecastSource = service.loadForecastArchiveFromFile(forecastFile)
    expect(forecastSource.isCustomReference).toBe(true)
    const springForecast = service.computeForecast({
      majorName: '计算机科学与技术',
      targetGrade: 2024,
    })
    expect(springForecast.courses).toHaveLength(1)
    expect(springForecast.courses[0].arrangement.name).toBe('计算机网络')

    // 模拟客户端重启，验证两份档案均能从磁盘自动恢复
    const restarted = new ClassTimetableArchiveService(storageDir)
    expect(restarted.getInfo()?.totalClasses).toBe(3)
    expect(restarted.getForecastSourceInfo().isCustomReference).toBe(true)
    expect(
      restarted.computeForecast({ majorName: '计算机科学与技术', targetGrade: 2024 }).courses[0]
        .arrangement.name,
    ).toBe('计算机网络')

    // 清除独立前瞻档案后回退到主档案
    const cleared = restarted.clearForecastArchive()
    expect(cleared.isCustomReference).toBe(false)
    expect(cleared.loaded).toBe(true)
    expect(
      restarted
        .computeForecast({ majorName: '计算机科学与技术', targetGrade: 2024 })
        .courses.some((c) => c.arrangement.name === '操作系统'),
    ).toBe(true)
  })
})
