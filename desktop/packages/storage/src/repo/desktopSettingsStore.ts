import { z } from 'zod'
import type { DesktopPreferences } from '@fjnu-schedule/core'
import type { DesktopDatabase } from '../db/database.js'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'

export type { DesktopPreferences }

export const DesktopPreferencesSchema = z.object({
  reminderEnabled: z.boolean().default(true),
  reminderAdvanceMinutes: z.number().int().min(5).max(60).default(15),
  minimizeToTrayOnClose: z.boolean().default(true),
  autoLaunch: z.boolean().default(false),
  widgetEnabled: z.boolean().default(false),
  widgetAlwaysOnTop: z.boolean().default(false),
  widgetOpacity: z.number().min(0.4).max(1).default(0.92),
  widgetShowAllCourses: z.boolean().default(false),
  widgetBounds: z
    .object({
      x: z.number().int(),
      y: z.number().int(),
      width: z.number().int().min(240).max(800),
      height: z.number().int().min(180).max(900),
    })
    .optional(),
})

/** 统一持久化于 app_settings.preferences_json 的桌面偏好存储 */
export class DesktopSettingsStore {
  constructor(
    private readonly db: DesktopDatabase,
    private readonly changeBus: ScheduleChangeBus,
  ) {}

  getPreferences(): DesktopPreferences {
    const row = this.db.get<{ preferences_json: string }>(
      'SELECT preferences_json FROM app_settings WHERE id = 0',
    )
    if (!row?.preferences_json) {
      return DesktopPreferencesSchema.parse({})
    }
    try {
      return DesktopPreferencesSchema.parse(JSON.parse(row.preferences_json))
    } catch {
      return DesktopPreferencesSchema.parse({})
    }
  }

  updatePreferences(patch: Partial<DesktopPreferences>): DesktopPreferences {
    // 读-改-写必须在同一事务内完成：主窗口与挂件/服务端可能同时写 preferences_json，
    // 分开执行会让后写者基于过期快照覆盖前者刚写入的字段。
    const merged = this.db.transaction(() => {
      const current = this.getPreferences()
      const next = DesktopPreferencesSchema.parse({ ...current, ...patch })
      this.db.run('UPDATE app_settings SET preferences_json = ? WHERE id = 0', [
        JSON.stringify(next),
      ])
      return next
    })
    this.changeBus.emitChange('settings', null)
    return merged
  }
}
