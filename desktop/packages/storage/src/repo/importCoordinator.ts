import { randomUUID } from 'node:crypto'
import type {
  ImportCommitReceipt,
  ImportPreviewSummary,
  ParsedZhengfangSchedule,
} from '@fjnu-schedule/core'
import type { DesktopDatabase } from '../db/database.js'
import type { ScheduleChangeBus } from '../bus/scheduleChangeBus.js'
import type { ScheduleRepository } from './scheduleRepository.js'

interface PendingImportSession {
  semesterId: number
  parsed: ParsedZhengfangSchedule
  createdAt: number
}

/** 预览会话的存活时间：过期后必须重新读取课表，避免旧解析结果被误提交。 */
const PREVIEW_TTL_MS = 30 * 60 * 1000

/** 同时保留的预览会话上限；超出时淘汰最早创建的会话。 */
const MAX_PENDING_PREVIEWS = 8

/**
 * 教务导入两阶段协调器（Prepare 预览 -> Commit 事务落库），
 * 按 SourceScope 精确替换同源旧批次课程，严格保护用户手动课程与其他来源数据。
 */
export class ImportCoordinator {
  private readonly pending = new Map<string, PendingImportSession>()

  constructor(
    private readonly db: DesktopDatabase,
    private readonly repository: ScheduleRepository,
    private readonly changeBus: ScheduleChangeBus,
  ) {}

  preparePreview(semesterId: number, parsed: ParsedZhengfangSchedule): ImportPreviewSummary {
    const semester = this.repository.getSemester(semesterId)
    if (!semester) {
      throw new Error(`目标学期不存在：${semesterId}`)
    }
    if (!semester.config) {
      throw new Error('目标学期尚未完成基础配置，请先配置学期周数与作息')
    }

    const existingCourses = this.repository.listSemesterCourses(semesterId)
    const preservedManualCount = existingCourses.filter((c) => c.originType === 'MANUAL').length

    const prevCountRow = this.db.get<{ total: number }>(
      `
      SELECT COUNT(*) AS total
      FROM courses c
      INNER JOIN import_batches b ON b.id = c.import_batch_id AND b.semester_id = c.semester_id
      WHERE c.semester_id = ?
        AND b.school_id = ?
        AND b.source_id = ?
        AND b.source_term_id = ?
      `,
      [semesterId, parsed.scope.schoolId, parsed.scope.sourceId, parsed.scope.sourceTermId],
    )
    const previousImportedCount = Number(prevCountRow?.total ?? 0)

    const previewId = randomUUID()
    this.evictStalePreviews()
    this.pending.set(previewId, {
      semesterId,
      parsed,
      createdAt: Date.now(),
    })

    return {
      previewId,
      semesterId,
      scope: parsed.scope,
      sourceTermLabel: parsed.sourceTermLabel,
      reportedRowCount: parsed.reportedRowCount,
      candidateCount: parsed.candidates.length,
      previousImportedCount,
      preservedManualCount,
      candidates: parsed.candidates,
      diagnostics: parsed.diagnostics,
    }
  }

  /**
   * 清理过期与超量的预览会话。
   *
   * 预览会把整份解析结果（含候选课程与诊断信息）驻留内存，客户端只 prepare 不 commit 时
   * 会无限增长；这里按 TTL 与容量双重上限回收。
   */
  private evictStalePreviews(): void {
    const now = Date.now()
    for (const [id, session] of this.pending) {
      if (now - session.createdAt > PREVIEW_TTL_MS) {
        this.pending.delete(id)
      }
    }
    while (this.pending.size >= MAX_PENDING_PREVIEWS) {
      let oldestId: string | null = null
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [id, session] of this.pending) {
        if (session.createdAt < oldestAt) {
          oldestAt = session.createdAt
          oldestId = id
        }
      }
      if (!oldestId) break
      this.pending.delete(oldestId)
    }
  }

  commitPreview(previewId: string): ImportCommitReceipt {
    const session = this.pending.get(previewId)
    if (session && Date.now() - session.createdAt > PREVIEW_TTL_MS) {
      this.pending.delete(previewId)
      throw new Error('导入预览已过期，请重新读取课表')
    }
    if (!session) {
      throw new Error('导入预览已过期或不存在，请重新读取课表')
    }

    const { semesterId, parsed } = session
    const semester = this.repository.getSemester(semesterId)
    if (!semester?.config) {
      throw new Error('目标学期不存在或未完成配置')
    }
    const maxWeek = semester.config.totalWeeks
    const maxSection = semester.config.totalSections

    const batchId = randomUUID()
    const committedAt = Date.now()
    let reboundFromSemesterId: number | null = null
    let reboundClearedCourseCount = 0

    const receipt = this.db.transaction((): ImportCommitReceipt => {
      // 1. 维护 source_bindings 绑定
      const existingBinding = this.db.get<{ semester_id: number }>(
        `
        SELECT semester_id FROM source_bindings
        WHERE school_id = ? AND source_id = ? AND source_term_id = ?
        `,
        [parsed.scope.schoolId, parsed.scope.sourceId, parsed.scope.sourceTermId],
      )
      if (existingBinding) {
        const boundSemesterId = Number(existingBinding.semester_id)
        if (boundSemesterId !== semesterId) {
          // 换绑：同一教务学期改绑到另一个本地学期。import_batches 以复合外键
          // ON DELETE RESTRICT 引用 source_bindings，直接 DELETE 绑定会被外键拒绝，
          // 因此必须按「课程 → 批次 → 绑定」的顺序先清掉旧学期的同源数据。
          const staleBatches = this.db.all<{ id: string }>(
            `
            SELECT id FROM import_batches
            WHERE semester_id = ? AND school_id = ? AND source_id = ? AND source_term_id = ?
            `,
            [
              boundSemesterId,
              parsed.scope.schoolId,
              parsed.scope.sourceId,
              parsed.scope.sourceTermId,
            ],
          )
          for (const stale of staleBatches) {
            const deleted = this.db.run(
              'DELETE FROM courses WHERE semester_id = ? AND import_batch_id = ?',
              [boundSemesterId, stale.id],
            )
            reboundClearedCourseCount += deleted.changes
          }
          this.db.run(
            `
            DELETE FROM import_batches
            WHERE semester_id = ? AND school_id = ? AND source_id = ? AND source_term_id = ?
            `,
            [
              boundSemesterId,
              parsed.scope.schoolId,
              parsed.scope.sourceId,
              parsed.scope.sourceTermId,
            ],
          )
          this.db.run(
            `
            DELETE FROM source_bindings
            WHERE school_id = ? AND source_id = ? AND source_term_id = ?
            `,
            [parsed.scope.schoolId, parsed.scope.sourceId, parsed.scope.sourceTermId],
          )
          reboundFromSemesterId = boundSemesterId
          this.db.run(
            `
            INSERT INTO source_bindings (school_id, source_id, source_term_id, semester_id, source_term_label)
            VALUES (?, ?, ?, ?, ?)
            `,
            [
              parsed.scope.schoolId,
              parsed.scope.sourceId,
              parsed.scope.sourceTermId,
              semesterId,
              parsed.sourceTermLabel,
            ],
          )
        } else {
          this.db.run(
            `
            UPDATE source_bindings
            SET source_term_label = ?
            WHERE school_id = ? AND source_id = ? AND source_term_id = ?
            `,
            [
              parsed.sourceTermLabel,
              parsed.scope.schoolId,
              parsed.scope.sourceId,
              parsed.scope.sourceTermId,
            ],
          )
        }
      } else {
        this.db.run(
          `
          INSERT INTO source_bindings (school_id, source_id, source_term_id, semester_id, source_term_label)
          VALUES (?, ?, ?, ?, ?)
          `,
          [
            parsed.scope.schoolId,
            parsed.scope.sourceId,
            parsed.scope.sourceTermId,
            semesterId,
            parsed.sourceTermLabel,
          ],
        )
      }

      // 2. 删除同源旧批次课程（不触碰 MANUAL 手动课程）
      const oldBatches = this.db.all<{ id: string }>(
        `
        SELECT id FROM import_batches
        WHERE semester_id = ? AND school_id = ? AND source_id = ? AND source_term_id = ?
        `,
        [semesterId, parsed.scope.schoolId, parsed.scope.sourceId, parsed.scope.sourceTermId],
      )
      let removedCount = 0
      for (const old of oldBatches) {
        const del = this.db.run(
          'DELETE FROM courses WHERE semester_id = ? AND import_batch_id = ?',
          [semesterId, old.id],
        )
        removedCount += del.changes
      }

      // 3. 记录本次导入批次
      this.db.run(
        `
        INSERT INTO import_batches (
          id, semester_id, school_id, source_id, source_term_id,
          committed_at, saved_count, removed_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          batchId,
          semesterId,
          parsed.scope.schoolId,
          parsed.scope.sourceId,
          parsed.scope.sourceTermId,
          committedAt,
          parsed.candidates.length,
          removedCount,
        ],
      )

      // 4. 写入新课程与周次（自动裁切至学期有效节次/周次范围）
      let savedCount = 0
      for (const candidate of parsed.candidates) {
        const startSec = Math.max(1, Math.min(maxSection, candidate.draft.startSection))
        const endSec = Math.max(startSec, Math.min(maxSection, candidate.draft.endSection))
        const validWeeks = candidate.draft.weeks.filter((w) => w >= 1 && w <= maxWeek)
        if (validWeeks.length === 0) continue

        const ins = this.db.run(
          `
          INSERT INTO courses (
            name, teacher, location, day_of_week, start_section, end_section,
            semester_id, origin_type, import_batch_id, source_entry_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SCHOOL_IMPORT', ?, ?)
          `,
          [
            candidate.draft.name.trim(),
            candidate.draft.teacher?.trim() || null,
            candidate.draft.location?.trim() || null,
            candidate.draft.dayOfWeek,
            startSec,
            endSec,
            semesterId,
            batchId,
            candidate.sourceEntryId,
          ],
        )
        const courseId = ins.lastInsertRowid
        for (const week of validWeeks) {
          this.db.run('INSERT INTO course_weeks (course_id, week) VALUES (?, ?)', [courseId, week])
        }
        savedCount += 1
      }

      const receipt: ImportCommitReceipt = {
        batchId,
        semesterId,
        savedCount,
        removedCount,
        committedAt,
      }
      if (reboundFromSemesterId !== null) {
        receipt.reboundFromSemesterId = reboundFromSemesterId
        receipt.reboundClearedCourseCount = reboundClearedCourseCount
      }
      return receipt
    })

    this.pending.delete(previewId)
    this.changeBus.emitChange('import', semesterId)
    return receipt
  }

  discardPreview(previewId: string): void {
    this.pending.delete(previewId)
  }
}
