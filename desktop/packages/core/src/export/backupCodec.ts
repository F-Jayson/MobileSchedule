import { z } from 'zod'
import {
  IsoDateSchema,
  TimeHmSchema,
  type CourseArrangement,
  type Semester,
} from '../models/schedule.js'

const BackupSectionTimeSchema = z.object({
  section: z.number().int().min(1).max(99),
  start: TimeHmSchema,
  end: TimeHmSchema,
})

const BackupOriginSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('MANUAL') }),
  z.object({ type: z.literal('LEGACY') }),
  z.object({
    type: z.literal('SCHOOL_IMPORT'),
    schoolId: z.string().min(1),
    sourceId: z.string().min(1),
    sourceTermId: z.string().min(1),
    sourceEntryId: z.string().nullable().optional(),
  }),
])

/** 单份备份允许的课程条数上限：防止误导入超大文件把主进程内存打满。 */
export const MAX_BACKUP_ARRANGEMENTS = 5000

const BackupArrangementSchema = z.object({
  name: z.string().trim().min(1).max(160),
  teacher: z.string().max(160).nullable().optional(),
  location: z.string().max(160).nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7),
  startSection: z.number().int().min(1).max(99),
  endSection: z.number().int().min(1).max(99),
  weeks: z
    .array(z.number().int().min(1).max(60))
    .min(1)
    .max(60)
    // 重复周次会让同一门课在周视图里叠两条，导入前直接拒绝。
    .refine((weeks) => new Set(weeks).size === weeks.length, {
      message: '周次不能重复',
    }),
  origin: BackupOriginSchema.optional().default({ type: 'MANUAL' }),
})

export const SemesterBackupSnapshotSchema = z.object({
  formatVersion: z.literal(1),
  semester: z.object({
    displayName: z.string().trim().min(1).max(120),
    firstWeekMonday: IsoDateSchema.optional(),
    totalWeeks: z.number().int().min(1).max(60).optional(),
    totalSections: z.number().int().min(1).max(99).optional(),
    sectionTimes: z.array(BackupSectionTimeSchema).max(99).optional(),
  }),
  arrangements: z.array(BackupArrangementSchema).max(MAX_BACKUP_ARRANGEMENTS),
})

export type SemesterBackupSnapshot = z.infer<typeof SemesterBackupSnapshotSchema>

/** 序列化学期为与移动端互通的 formatVersion=1 JSON 备份 */
export function serializeSemesterBackup(
  semester: Semester,
  arrangements: readonly CourseArrangement[],
): string {
  const snapshot: SemesterBackupSnapshot = {
    formatVersion: 1,
    semester: {
      displayName: semester.displayName,
      ...(semester.config
        ? {
            firstWeekMonday: semester.config.firstWeekMonday,
            totalWeeks: semester.config.totalWeeks,
            totalSections: semester.config.totalSections,
            sectionTimes: semester.config.sectionTimes.map((t) => ({
              section: t.section,
              start: t.start,
              end: t.end,
            })),
          }
        : {}),
    },
    arrangements: arrangements.map((course) => ({
      name: course.name,
      teacher: course.teacher,
      location: course.location,
      dayOfWeek: course.dayOfWeek,
      startSection: course.startSection,
      endSection: course.endSection,
      weeks: Array.from(new Set(course.weeks)).sort((a, b) => a - b),
      origin:
        course.originType === 'SCHOOL_IMPORT' && course.sourceScope
          ? {
              type: 'SCHOOL_IMPORT',
              schoolId: course.sourceScope.schoolId,
              sourceId: course.sourceScope.sourceId,
              sourceTermId: course.sourceScope.sourceTermId,
              sourceEntryId: course.sourceEntryId ?? null,
            }
          : course.originType === 'LEGACY'
            ? { type: 'LEGACY' }
            : { type: 'MANUAL' },
    })),
  }

  return JSON.stringify(snapshot, null, 2)
}

/** 严格解析并校验 formatVersion=1 课表备份 JSON */
export function parseSemesterBackup(rawJson: string): SemesterBackupSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式')
  }
  const result = SemesterBackupSnapshotSchema.safeParse(parsed)
  if (!result.success) {
    const firstIssue = result.error.issues[0]
    throw new Error(
      `备份格式校验失败：${firstIssue?.path.join('.') || 'root'} - ${firstIssue?.message ?? '未知错误'}`,
    )
  }
  return result.data
}
