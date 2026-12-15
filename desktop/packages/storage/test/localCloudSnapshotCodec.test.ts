import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CloudSyncSemesterPayload, SemesterConfigDraft } from '@fjnu-schedule/core'
import { ScheduleChangeBus } from '../src/bus/scheduleChangeBus.js'
import { DesktopDatabase } from '../src/db/database.js'
import { ScheduleRepository } from '../src/repo/scheduleRepository.js'
import {
  CloudSnapshotValidationError,
  computeCloudSnapshotContentHash,
  exportLocalCloudSnapshot,
  replaceLocalWithCloudSnapshot,
} from '../src/services/localCloudSnapshotCodec.js'

const createdDirs: string[] = []
const openDatabases: DesktopDatabase[] = []

afterEach(() => {
  for (const db of openDatabases.splice(0)) {
    try {
      db.close()
    } catch {
      // 关闭失败不影响用例清理
    }
  }
  for (const dir of createdDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function createRepository(): Promise<{
  db: DesktopDatabase
  repository: ScheduleRepository
}> {
  const dir = mkdtempSync(join(tmpdir(), 'fjnu-cloud-snapshot-'))
  createdDirs.push(dir)
  const db = await DesktopDatabase.open(join(dir, 'schedule.sqlite'), { preferEngine: 'sql.js' })
  openDatabases.push(db)
  return { db, repository: new ScheduleRepository(db, new ScheduleChangeBus()) }
}

function buildConfig(displayName: string, totalWeeks = 20): SemesterConfigDraft {
  return {
    displayName,
    firstWeekMonday: '2026-09-07',
    totalWeeks,
    totalSections: 12,
    sectionTimes: Array.from({ length: 12 }, (_, index) => ({
      section: index + 1,
      start: `${String(8 + index).padStart(2, '0')}:00`,
      end: `${String(8 + index).padStart(2, '0')}:45`,
    })),
  }
}

/** 构造一份覆盖全部数据形态的本地库：两个学期、课程、备注、4 类调休、课程待办与全校待办。 */
async function seedRichDatabase(): Promise<{
  db: DesktopDatabase
  repository: ScheduleRepository
  activeSemesterId: number
  otherSemesterId: number
}> {
  const { db, repository } = await createRepository()

  const active = repository.createSemester(buildConfig('2026-2027 学年第 1 学期'))
  const other = repository.createSemester(buildConfig('2025-2026 学年第 2 学期', 18), false)
  repository.setActiveSemester(active.id)

  const dataStructure = repository.createCourse(active.id, {
    name: '数据结构',
    teacher: '王老师',
    location: '知明1-101',
    dayOfWeek: 1,
    startSection: 1,
    endSection: 2,
    weeks: [1, 2, 3, 4, 5],
  })
  const operatingSystem = repository.createCourse(active.id, {
    name: '操作系统',
    teacher: '李老师',
    location: '知明2-203',
    dayOfWeek: 3,
    startSection: 3,
    endSection: 4,
    weeks: [1, 2, 3, 4, 5, 6],
  })
  repository.createCourse(other.id, {
    name: '线性代数',
    teacher: '陈老师',
    location: '文科楼-301',
    dayOfWeek: 2,
    startSection: 5,
    endSection: 6,
    weeks: [1, 2, 3],
  })

  repository.saveCourseNote(active.id, '数据结构', '带习题册', 3)
  repository.saveCourseNote(active.id, '操作系统', '课后整理实验报告', null)

  // 4 种调休覆盖：全天放假、调休补课、单周停课、临时换教室与节次
  repository.createOverride({
    semesterId: active.id,
    type: 'HOLIDAY_OFF',
    sourceDate: '2026-10-01',
    reason: '国庆放假',
  })
  repository.createOverride({
    semesterId: active.id,
    type: 'MAKEUP_DAY',
    sourceDate: '2026-10-10',
    mappedDate: '2026-10-09',
    reason: '国庆调休补课',
  })
  repository.createOverride({
    semesterId: active.id,
    type: 'CANCEL_COURSE',
    targetCourseId: dataStructure.id,
    targetWeek: 3,
    reason: '临时停课',
  })
  repository.createOverride({
    semesterId: active.id,
    type: 'RESCHEDULE_COURSE',
    targetCourseId: operatingSystem.id,
    targetWeek: 2,
    overrideLocation: '理工楼-105',
    overrideStartSection: 5,
    overrideEndSection: 6,
    reason: '教室借用',
  })

  repository.createCourseTask({
    courseId: operatingSystem.id,
    title: '实验一：进程调度',
    content: '提交实验报告',
    deadlineEpochMillis: Date.parse('2026-10-20T00:00:00+08:00'),
    type: 'EXPERIMENT',
  })
  repository.createCourseTask({
    courseId: dataStructure.id,
    title: '课后习题 3',
    deadlineEpochMillis: Date.parse('2026-10-12T00:00:00+08:00'),
    type: 'HOMEWORK',
  })
  repository.createCampusTask({
    semesterId: active.id,
    title: '交实验报告',
    content: '第 8 周前',
    deadlineEpochMillis: Date.parse('2026-10-25T00:00:00+08:00'),
    type: 'CUSTOM',
  })
  repository.createCampusTask({
    semesterId: other.id,
    title: '期末考试周',
    deadlineEpochMillis: Date.parse('2026-06-15T00:00:00+08:00'),
    type: 'EXAM',
  })

  return {
    db,
    repository,
    activeSemesterId: active.id,
    otherSemesterId: other.id,
  }
}

describe('本地云快照编解码器 · 导出', () => {
  it('空库导出的学期列表为空，contentHash 与空快照一致', async () => {
    const { db } = await createRepository()

    const snapshot = exportLocalCloudSnapshot(db)

    expect(snapshot.semesters).toEqual([])
    expect(snapshot.semesterCount).toBe(0)
    expect(snapshot.totalCourses).toBe(0)
    expect(snapshot.contentHash).toBe(computeCloudSnapshotContentHash([]))
  })

  it('导出结构覆盖课程、备注、调休、课程待办与全校待办，并标记唯一激活学期', async () => {
    const { db, activeSemesterId } = await seedRichDatabase()

    const snapshot = exportLocalCloudSnapshot(db)

    expect(snapshot.semesterCount).toBe(2)
    expect(snapshot.totalCourses).toBe(3)

    const active = snapshot.semesters.find((sem) => sem.isActive)
    expect(active).toBeDefined()
    expect(active?.displayName).toBe('2026-2027 学年第 1 学期')
    expect(active?.totalWeeks).toBe(20)
    expect(active?.totalSections).toBe(12)
    expect(active?.sectionTimes).toHaveLength(12)
    expect(active?.arrangements.map((item) => item.name)).toEqual(['数据结构', '操作系统'])
    expect(active?.arrangements[0]?.weeks).toEqual([1, 2, 3, 4, 5])
    expect(active?.courseNotes).toHaveLength(2)
    expect(active?.courseNotes.find((note) => note.courseName === '数据结构')?.customColorIndex).toBe(3)

    // 4 种调休覆盖齐全，且课程级规则用 courseKey 而非主键引用课程
    const overrideTypes = active?.overrides.map((item) => item.type).sort()
    expect(overrideTypes).toEqual([
      'CANCEL_COURSE',
      'HOLIDAY_OFF',
      'MAKEUP_DAY',
      'RESCHEDULE_COURSE',
    ])
    const cancelOverride = active?.overrides.find((item) => item.type === 'CANCEL_COURSE')
    expect(cancelOverride?.targetCourseKey).toBe('数据结构|1|1|2')
    expect(cancelOverride?.targetWeek).toBe(3)
    const rescheduleOverride = active?.overrides.find(
      (item) => item.type === 'RESCHEDULE_COURSE',
    )
    expect(rescheduleOverride?.targetCourseKey).toBe('操作系统|3|3|4')
    expect(rescheduleOverride?.overrideLocation).toBe('理工楼-105')
    expect(rescheduleOverride?.overrideStartSection).toBe(5)

    // 课程待办通过 courseKey 关联宿主课程，全校待办归属于本学期
    const courseTasks = active?.courseTasks ?? []
    expect(courseTasks).toHaveLength(2)
    expect(courseTasks.map((task) => task.courseKey).sort()).toEqual([
      '操作系统|3|3|4',
      '数据结构|1|1|2',
    ])
    expect(courseTasks.find((task) => task.title === '实验一：进程调度')?.isCompleted).toBe(false)
    expect(active?.campusTasks.map((task) => task.title)).toEqual(['交实验报告'])

    // 只有一个学期被标记为激活
    expect(snapshot.semesters.filter((sem) => sem.isActive)).toHaveLength(1)
    expect(snapshot.semesters.find((sem) => sem.isActive)?.displayName).toBe(
      '2026-2027 学年第 1 学期',
    )

    const inactive = snapshot.semesters.find((sem) => !sem.isActive)
    expect(inactive?.displayName).toBe('2025-2026 学年第 2 学期')
    expect(inactive?.arrangements.map((item) => item.name)).toEqual(['线性代数'])
    expect(inactive?.campusTasks).toHaveLength(1)

    // 激活学期与本地激活指针一致
    const activeId = db.get<{ active_semester_id: number }>(
      'SELECT active_semester_id FROM app_settings WHERE id = 0',
    )?.active_semester_id
    expect(Number(activeId)).toBe(activeSemesterId)
  })
})

describe('本地云快照编解码器 · 替换与往返一致', () => {
  it('导出后替换导入到另一库，再次导出的 contentHash 与关联关系完全一致', async () => {
    const source = await seedRichDatabase()
    const exported = exportLocalCloudSnapshot(source.db)

    const { db: targetDb } = await createRepository()
    const replaced = replaceLocalWithCloudSnapshot(targetDb, { semesters: exported.semesters })
    expect(replaced.semesterCount).toBe(exported.semesterCount)
    expect(replaced.totalCourses).toBe(exported.totalCourses)

    const reExported = exportLocalCloudSnapshot(targetDb)
    expect(reExported.contentHash).toBe(exported.contentHash)
    expect(reExported.semesters).toEqual(exported.semesters)
    expect(reExported.semesterCount).toBe(exported.semesterCount)
    expect(reExported.totalCourses).toBe(exported.totalCourses)

    // 外键关联重建：调休与课程待办指向新库中真实的课程主键
    const activePayload = exported.semesters.find((sem) => sem.isActive)
    const targetSemester = targetDb.get<{ id: number }>(
      'SELECT id FROM semesters WHERE display_name = ?',
      [activePayload?.displayName],
    )
    expect(targetSemester).toBeDefined()

    const overrideRows = targetDb.all<{ override_type: string; target_course_id: number | null }>(
      'SELECT override_type, target_course_id FROM schedule_overrides WHERE semester_id = ?',
      [Number(targetSemester?.id)],
    )
    const cancelRow = overrideRows.find((row) => row.override_type === 'CANCEL_COURSE')
    expect(cancelRow?.target_course_id).toBeGreaterThan(0)
    const cancelCourse = targetDb.get<{ name: string; day_of_week: number }>(
      'SELECT name, day_of_week FROM courses WHERE id = ?',
      [Number(cancelRow?.target_course_id)],
    )
    expect(cancelCourse?.name).toBe('数据结构')
    expect(Number(cancelCourse?.day_of_week)).toBe(1)

    const taskRows = targetDb.all<{ title: string; course_id: number }>(
      'SELECT title, course_id FROM course_tasks',
    )
    expect(taskRows).toHaveLength(2)
    const experimentTask = taskRows.find((row) => row.title === '实验一：进程调度')
    const hostCourse = targetDb.get<{ name: string }>('SELECT name FROM courses WHERE id = ?', [
      Number(experimentTask?.course_id),
    ])
    expect(hostCourse?.name).toBe('操作系统')

    // 唯一激活学期：直接读取 app_settings 指针指向激活学期
    const activeRow = targetDb.get<{ active_semester_id: number }>(
      'SELECT active_semester_id FROM app_settings WHERE id = 0',
    )
    const activeSemester = targetDb.get<{ display_name: string }>(
      'SELECT display_name FROM semesters WHERE id = ?',
      [Number(activeRow?.active_semester_id)],
    )
    expect(activeSemester?.display_name).toBe('2026-2027 学年第 1 学期')

    // 全校待办归属正确
    const campusTasks = targetDb.all<{ title: string; semester_id: number }>(
      'SELECT title, semester_id FROM campus_tasks',
    )
    expect(campusTasks).toHaveLength(2)
    expect(
      campusTasks.find((task) => task.title === '交实验报告')?.semester_id,
    ).toBe(Number(targetSemester?.id))
  })

  it('替换是原子的：覆盖已有本地数据后只保留快照内容', async () => {
    const source = await seedRichDatabase()
    const exported = exportLocalCloudSnapshot(source.db)

    const { db: targetDb, repository } = await createRepository()
    const stale = repository.createSemester(buildConfig('待被覆盖的旧学期'))
    repository.createCourse(stale.id, {
      name: '旧课程',
      dayOfWeek: 4,
      startSection: 1,
      endSection: 2,
      weeks: [1, 2],
    })
    repository.createCampusTask({
      semesterId: stale.id,
      title: '旧待办',
      deadlineEpochMillis: Date.parse('2026-09-30T00:00:00+08:00'),
      type: 'CUSTOM',
    })

    replaceLocalWithCloudSnapshot(targetDb, { semesters: exported.semesters })

    const snapshot = exportLocalCloudSnapshot(targetDb)
    expect(snapshot.contentHash).toBe(exported.contentHash)
    expect(snapshot.semesters.map((sem) => sem.displayName)).not.toContain('待被覆盖的旧学期')
    expect(snapshot.semesters.flatMap((sem) => sem.arrangements).map((item) => item.name)).not.toContain(
      '旧课程',
    )
  })

  it('快照未标记激活学期时回落到第一个学期，且快照为空时清空激活指针', async () => {
    const { db } = await createRepository()
    const semesters: CloudSyncSemesterPayload[] = [
      {
        displayName: '2026-2027 学年第 1 学期',
        isActive: false,
        firstWeekMonday: '2026-09-07',
        totalWeeks: 20,
        totalSections: 2,
        sectionTimes: [
          { section: 1, start: '08:00', end: '08:45' },
          { section: 2, start: '08:55', end: '09:40' },
        ],
        arrangements: [],
        courseNotes: [],
        overrides: [],
        courseTasks: [],
        campusTasks: [],
      },
    ]

    replaceLocalWithCloudSnapshot(db, { semesters })
    const activeId = db.get<{ active_semester_id: number | null }>(
      'SELECT active_semester_id FROM app_settings WHERE id = 0',
    )?.active_semester_id
    expect(Number(activeId)).toBeGreaterThan(0)

    replaceLocalWithCloudSnapshot(db, { semesters: [] })
    const clearedId = db.get<{ active_semester_id: number | null }>(
      'SELECT active_semester_id FROM app_settings WHERE id = 0',
    )?.active_semester_id
    expect(clearedId).toBeNull()
    expect(exportLocalCloudSnapshot(db).semesters).toHaveLength(0)
  })
})

describe('本地云快照编解码器 · 畸形快照拦截', () => {
  /** 取一份合法的真实快照作为基底，再局部破坏，避免用例本身结构不合法。 */
  async function buildValidSnapshot(): Promise<CloudSyncSemesterPayload[]> {
    const { db } = await seedRichDatabase()
    return exportLocalCloudSnapshot(db).semesters
  }

  async function expectRejected(
    mutate: (semesters: CloudSyncSemesterPayload[]) => CloudSyncSemesterPayload[],
    expected: RegExp,
  ): Promise<void> {
    const valid = await buildValidSnapshot()
    const broken = mutate(structuredClone(valid))

    const { db, repository } = await createRepository()
    const existing = repository.createSemester(buildConfig('原有学期'))
    repository.createCourse(existing.id, {
      name: '原有课程',
      dayOfWeek: 2,
      startSection: 3,
      endSection: 4,
      weeks: [1, 2],
    })
    repository.createCampusTask({
      semesterId: existing.id,
      title: '原有待办',
      deadlineEpochMillis: Date.parse('2026-11-01T00:00:00+08:00'),
      type: 'CUSTOM',
    })
    const before = exportLocalCloudSnapshot(db)

    expect(() => replaceLocalWithCloudSnapshot(db, { semesters: broken })).toThrow(
      CloudSnapshotValidationError,
    )
    expect(() => replaceLocalWithCloudSnapshot(db, { semesters: broken })).toThrow(expected)

    // 校验失败必须发生在清空之前：原有数据一条都不能少
    const after = exportLocalCloudSnapshot(db)
    expect(after.contentHash).toBe(before.contentHash)
    expect(after.semesters).toEqual(before.semesters)
    expect(after.semesters.map((sem) => sem.displayName)).toEqual(['原有学期'])
  }

  it('拒绝作息时间数量与总节数不一致的快照', async () => {
    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      active?.sectionTimes.pop()
      return semesters
    }, /作息时间数量（11）与总节数（12）不一致/)
  })

  it('拒绝周次超出学期总周数但仍在库级 1-60 范围内的快照', async () => {
    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      const arrangement = active?.arrangements[0]
      // 40 落在库级 1-60 触发器允许范围内，但已超过本学期 totalWeeks（20），必须由业务层拦截。
      if (arrangement) arrangement.weeks = [1, 2, 40]
      return semesters
    }, /周次超出学期总周数（20）/)
  })

  it('拒绝节次范围超过学期总节数的快照', async () => {
    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      const arrangement = active?.arrangements[0]
      if (arrangement) {
        arrangement.startSection = 11
        arrangement.endSection = 13
      }
      return semesters
    }, /超过学期总节数/)
  })

  it('拒绝基础配置不完整或缺少配置却携带作息时间的快照', async () => {
    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      if (active) active.totalWeeks = null
      return semesters
    }, /学期基础配置不完整，缺少：totalWeeks/)

    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      if (active) {
        active.firstWeekMonday = null
        active.totalWeeks = null
        active.totalSections = null
      }
      return semesters
    }, /提供了作息时间但缺少学期基础配置/)
  })

  it('拒绝多个激活学期与结构性越界的快照', async () => {
    await expectRejected((semesters) => {
      for (const sem of semesters) sem.isActive = true
      return semesters
    }, /只能有一个激活学期/)

    await expectRejected((semesters) => {
      const active = semesters.find((sem) => sem.isActive)
      const arrangement = active?.arrangements[0]
      if (arrangement) arrangement.dayOfWeek = 9
      return semesters
    }, /云快照格式校验失败/)
  })
})
