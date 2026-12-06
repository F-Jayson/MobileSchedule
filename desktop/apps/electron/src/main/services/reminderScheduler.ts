import { Notification } from 'electron'
import {
  formatLocalIsoDate,
  formatLocalTimeHm,
  parseTimeHmToMinutes,
  type TodayCourseItem,
  type TodaySchedule,
} from '@fjnu-schedule/core'
import type { EffectiveScheduleService } from './effectiveScheduleService.js'
import type { DesktopSettingsStore } from '../repo/desktopSettingsStore.js'

export interface DueCourseReminder {
  key: string
  courseId: number
  courseName: string
  startTime: string
  endTime: string
  location: string
  minutesUntilStart: number
}

/** 纯函数：基于已应用 ScheduleOverrideRules 的今日课表计算此刻应触发的课前提醒 */
export function findDueCourseReminders(
  todaySchedule: TodaySchedule,
  nowHm: string,
  advanceMinutes: number,
  notifiedKeys: ReadonlySet<string>,
): DueCourseReminder[] {
  if (todaySchedule.kind !== 'ready') return []
  const nowMin = parseTimeHmToMinutes(nowHm)
  if (nowMin === null) return []

  const due: DueCourseReminder[] = []
  for (const item of todaySchedule.courses) {
    const reminder = evaluateCourseItem(todaySchedule.date, item, nowMin, advanceMinutes, notifiedKeys)
    if (reminder) due.push(reminder)
  }
  return due
}

function evaluateCourseItem(
  dateIso: string,
  item: TodayCourseItem,
  nowMin: number,
  advanceMinutes: number,
  notifiedKeys: ReadonlySet<string>,
): DueCourseReminder | null {
  if (!item.startTime || !item.endTime) return null
  const startMin = parseTimeHmToMinutes(item.startTime)
  if (startMin === null) return null

  const diff = startMin - nowMin
  if (diff < 0 || diff > advanceMinutes) return null

  const key = `${dateIso}:${item.arrangement.id}:${item.arrangement.startSection}`
  if (notifiedKeys.has(key)) return null

  return {
    key,
    courseId: item.arrangement.id,
    courseName: item.arrangement.name,
    startTime: item.startTime,
    endTime: item.endTime,
    location: item.arrangement.location?.trim() || '未指定教室',
    minutesUntilStart: diff,
  }
}

/** 主进程课前提醒调度器（每 30 秒巡检 + 数据变更立即重检，自动遵守调休与放假规则） */
export class ReminderScheduler {
  private timer: NodeJS.Timeout | null = null
  private readonly notifiedKeys = new Set<string>()
  private lastDate = formatLocalIsoDate()

  constructor(
    private readonly effectiveSchedule: EffectiveScheduleService,
    private readonly settingsStore: DesktopSettingsStore,
    private readonly onFocusMainWindow: () => void,
  ) {}

  start(): void {
    this.stop()
    this.tick()
    this.timer = setInterval(() => this.tick(), 30_000)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  tick(now: Date = new Date()): void {
    const prefs = this.settingsStore.getPreferences()
    if (!prefs.reminderEnabled || !Notification.isSupported()) {
      return
    }

    const todayIso = formatLocalIsoDate(now)
    if (todayIso !== this.lastDate) {
      this.notifiedKeys.clear()
      this.lastDate = todayIso
    }

    const nowHm = formatLocalTimeHm(now)
    const schedule = this.effectiveSchedule.getTodaySchedule(todayIso, nowHm)
    const dueList = findDueCourseReminders(
      schedule,
      nowHm,
      prefs.reminderAdvanceMinutes,
      this.notifiedKeys,
    )

    for (const item of dueList) {
      this.notifiedKeys.add(item.key)
      const leadText =
        item.minutesUntilStart === 0
          ? '即将开始上课'
          : `${item.minutesUntilStart} 分钟后上课`
      const notification = new Notification({
        title: `【课前提醒】${item.courseName}`,
        body: `${leadText} · ${item.startTime}-${item.endTime} · ${item.location}`,
      })
      notification.on('click', () => this.onFocusMainWindow())
      notification.show()
    }
  }
}
