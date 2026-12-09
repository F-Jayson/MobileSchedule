package com.example.mobileschedule.data.repository

import androidx.room.withTransaction
import com.example.mobileschedule.data.local.AppDatabase
import com.example.mobileschedule.data.local.entity.CourseEntity
import com.example.mobileschedule.data.local.entity.CourseNoteEntity
import com.example.mobileschedule.data.local.entity.CourseOriginType
import com.example.mobileschedule.data.local.entity.CourseWeekEntity
import com.example.mobileschedule.data.local.entity.SectionTimeEntity
import com.example.mobileschedule.data.local.entity.SemesterConfigEntity
import com.example.mobileschedule.data.local.entity.SemesterEntity
import com.example.mobileschedule.data.local.entity.toArrangement
import com.example.mobileschedule.data.local.entity.toModel
import com.example.mobileschedule.data.local.entity.toEntity
import com.example.mobileschedule.data.model.CourseTask
import com.example.mobileschedule.data.model.ArrangementDraft
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.DataError
import com.example.mobileschedule.data.model.DataErrorCode
import com.example.mobileschedule.data.model.ImportRequest
import com.example.mobileschedule.data.model.ImportPreview
import com.example.mobileschedule.data.model.ImportConfirmation
import com.example.mobileschedule.data.model.ImportReceipt
import com.example.mobileschedule.data.model.ActiveWeek
import com.example.mobileschedule.data.model.CampusTask
import com.example.mobileschedule.data.model.CourseDetail
import com.example.mobileschedule.data.model.CourseNote
import com.example.mobileschedule.data.model.ImportBatch
import com.example.mobileschedule.data.model.ImportSourceStatus
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.SemesterImportStatus
import com.example.mobileschedule.data.model.SourceScope
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.SemesterConfigDraft
import com.example.mobileschedule.data.model.TodaySchedule
import com.example.mobileschedule.data.model.WidgetScheduleData
import com.example.mobileschedule.data.model.WeekPosition
import com.example.mobileschedule.data.model.WeekSchedule
import com.example.mobileschedule.data.model.toEntity
import com.example.mobileschedule.data.model.toModel
import com.example.mobileschedule.data.diagnostics.AppLog
import com.example.mobileschedule.data.rules.ScheduleOverrideRules
import com.example.mobileschedule.data.rules.ScheduleRules
import com.example.mobileschedule.data.reminder.CourseReminderNotifier
import com.example.mobileschedule.ui.widget.ScheduleWidgetNotifier
import java.time.LocalDate
import java.time.LocalTime
import java.time.Instant
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.ExperimentalCoroutinesApi

class OfflineScheduleRepository @Inject constructor(private val database: AppDatabase) : ScheduleRepository {
    private val semesters = database.semesterDao()
    private val courses = database.courseDao()
    private val tasks = database.courseTaskDao()
    private val notes = database.courseNoteDao()
    private val overrides = database.scheduleOverrideDao()
    private val campusTasks = database.campusTaskDao()
    private val batches = database.importBatchDao()
    private val imports = ImportCoordinator(database)

    override suspend fun prepareImport(request: ImportRequest): RepoResult<ImportPreview> = imports.prepare(request)

    override suspend fun commitImport(previewId: String, confirmation: ImportConfirmation): RepoResult<ImportReceipt> {
        val result = imports.commit(previewId, confirmation)
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun discardImport(previewId: String): RepoResult<Unit> = imports.discard(previewId)

    override fun observeSemesters(): Flow<RepoResult<List<Semester>>> =
        semesters.observeSemesters().map { rows -> rows.map { it.toModel() } }.asResult()

    override fun observeActiveSemester(): Flow<RepoResult<Semester?>> =
        semesters.observeActiveSemester().map { it?.toModel() }.asResult()

    override fun observeSemesterConfig(semesterId: Long): Flow<RepoResult<SemesterConfig?>> =
        semesters.observeSemester(semesterId).map { row ->
            if (row == null) RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
            else RepoResult.Ok(row.toModel().config)
        }.asReadResult()

    override fun observeWeek(semesterId: Long, week: Int): Flow<RepoResult<WeekSchedule>> =
        combine(
            semesters.observeSemester(semesterId),
            courses.observeSemesterCourses(semesterId),
            overrides.observeOverridesForSemester(semesterId),
        ) { row, courseRows, overrideRows ->
            when {
                row == null -> RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
                row.config == null -> RepoResult.Err(DataError(DataErrorCode.CONFIG_REQUIRED))
                else -> {
                    val config = requireNotNull(row.toModel().config)
                    if (week !in 1..config.totalWeeks) RepoResult.Err(DataError(DataErrorCode.WEEK_OUT_OF_RANGE))
                    else RepoResult.Ok(
                        ScheduleOverrideRules.applyToWeek(
                            semesterId = semesterId,
                            config = config,
                            week = week,
                            allArrangements = courseRows.map { it.toArrangement() },
                            overrides = overrideRows.map { it.toModel() },
                        )
                    )
                }
            }
        }.asReadResult()

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeActiveWeek(selectedWeek: Int): Flow<RepoResult<ActiveWeek?>> =
        semesters.observeActiveSemester().flatMapLatest { active ->
            if (active == null) flowOf(RepoResult.Ok<ActiveWeek?>(null))
            else observeWeek(active.semester.id, selectedWeek).map { result ->
                when (result) {
                    is RepoResult.Ok -> RepoResult.Ok(ActiveWeek(active.toModel(), result.value))
                    is RepoResult.Err -> result
                }
            }
        }.asReadResult()

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeCourseDetail(arrangementId: Long): Flow<RepoResult<CourseDetail?>> =
        courses.observeCourse(arrangementId).flatMapLatest { row ->
            if (row == null) flowOf(RepoResult.Ok<CourseDetail?>(null))
            else semesters.observeSemester(row.course.semesterId).map { semesterRow ->
                if (semesterRow == null) RepoResult.Err(DataError(DataErrorCode.STORAGE_READ_FAILED))
                else {
                    val semester = semesterRow.toModel()
                    val config = semester.config
                    RepoResult.Ok(CourseDetail(row.toArrangement(), semester.displayName,
                        config?.sectionTimes?.firstOrNull { it.section == row.course.startSection }?.start,
                        config?.sectionTimes?.firstOrNull { it.section == row.course.endSection }?.end))
                }
            }
        }.asReadResult()

    override fun observeImportStatus(semesterId: Long): Flow<RepoResult<SemesterImportStatus>> =
        batches.observeImportStatus(semesterId).map { rows ->
            if (rows.isEmpty()) RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
            else RepoResult.Ok(SemesterImportStatus(semesterId, rows.filter { it.schoolId != null }
                .distinctBy { Triple(it.schoolId, it.sourceId, it.sourceTermId) }.map { row ->
                    val scope = SourceScope(requireNotNull(row.schoolId), requireNotNull(row.sourceId),
                        requireNotNull(row.sourceTermId))
                    ImportSourceStatus(scope, row.sourceTermLabel,
                        row.batchId?.let { batchId -> ImportBatch(batchId, semesterId, scope,
                            Instant.ofEpochMilli(requireNotNull(row.committedAt)),
                            requireNotNull(row.savedCount), requireNotNull(row.removedCount)) },
                        row.currentArrangementCount)
                }))
        }.asReadResult()

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeTodaySchedule(
        today: LocalDate,
        now: LocalTime,
    ): Flow<RepoResult<TodaySchedule>> =
        semesters.observeActiveSemester().flatMapLatest { active ->
            if (active == null) {
                flowOf(RepoResult.Ok(TodaySchedule.NoActiveSemester))
            } else {
                combine(
                    courses.observeSemesterCourses(active.semester.id),
                    overrides.observeOverridesForSemester(active.semester.id),
                ) { courseRows, overrideRows ->
                    val semester = active.toModel()
                    val allArrangements = courseRows.map { it.toArrangement() }
                    val config = semester.config
                    if (config != null && overrideRows.isNotEmpty()) {
                        // 调休/补课解析后的条目已经属于「今天」，交给 todayScheduleResolved 直接渲染，
                        // 不再伪造 weeks/dayOfWeek 去绕过 todaySchedule 的过滤条件（P2-36）。
                        val resolved = ScheduleOverrideRules.applyToDay(
                            semesterId = semester.id,
                            config = config,
                            date = today,
                            allArrangements = allArrangements,
                            overrides = overrideRows.map { it.toModel() },
                        )
                        RepoResult.Ok(ScheduleRules.todayScheduleResolved(semester, resolved, today, now))
                    } else {
                        RepoResult.Ok(ScheduleRules.todaySchedule(semester, allArrangements, today, now))
                    }
                }
            }
        }.asReadResult()

    override suspend fun loadWidgetSchedule(
        today: LocalDate,
        now: LocalTime,
    ): WidgetScheduleData = try {
        val activeId = semesters.getActiveSemesterId()
        if (activeId == null) {
            ScheduleRules.widgetSchedule(null, emptyList(), today, now)
        } else {
            val semesterDetails = semesters.getSemester(activeId)
            val courseRows = courses.getSemesterCourses(activeId)
            ScheduleRules.widgetSchedule(
                semester = semesterDetails?.toModel(),
                arrangements = courseRows.map { it.toArrangement() },
                today = today,
                now = now,
            )
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "loadWidgetSchedule 执行失败", error)
        // 小组件拿不到数据时会退化成空课表，至少留下失败原因，便于排查是数据库还是规则异常。
        AppLog.error("widget", "读取小组件课表失败，已回退为空课表", error)
        ScheduleRules.widgetSchedule(null, emptyList(), today, now)
    }

    override suspend fun weekPosition(semesterId: Long, today: LocalDate): RepoResult<WeekPosition> = try {
        val semester = semesters.getSemester(semesterId)?.toModel()
            ?: return RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
        val config = semester.config ?: return RepoResult.Err(DataError(DataErrorCode.CONFIG_REQUIRED))
        RepoResult.Ok(ScheduleRules.weekPosition(config, today))
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "weekPosition 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_READ_FAILED))
    }

    override suspend fun createSemester(draft: SemesterConfigDraft): RepoResult<Semester> {
        val issues = ScheduleRules.validateConfig(draft)
        if (issues.isNotEmpty()) return RepoResult.Err(DataError(DataErrorCode.CONFIG_INVALID, issues))
        val result: RepoResult<Semester> = try {
            database.withTransaction {
                val semesterId = semesters.insertSemester(SemesterEntity(displayName = draft.displayName.trim()))
                semesters.insertConfig(draft.toEntity(semesterId, 1))
                semesters.insertSectionTimes(draft.timesToEntities(semesterId))
                RepoResult.Ok(requireNotNull(semesters.getSemester(semesterId)).toModel())
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "createSemester 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun saveSemesterConfig(
        semesterId: Long, expectedRevision: Long, draft: SemesterConfigDraft,
    ): RepoResult<SemesterConfig> {
        val issues = ScheduleRules.validateConfig(draft)
        if (issues.isNotEmpty()) return RepoResult.Err(DataError(DataErrorCode.CONFIG_INVALID, issues))
        val result: RepoResult<SemesterConfig> = try {
            database.withTransaction {
                val current = semesters.getSemester(semesterId)?.toModel()
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
                val revision = current.config?.revision ?: 0L
                if (revision != expectedRevision || revision == Long.MAX_VALUE) {
                    return@withTransaction RepoResult.Err(DataError(DataErrorCode.CONFIG_CONFLICT))
                }
                val affected = courses.countOutsideConfig(semesterId, draft.totalWeeks, draft.totalSections)
                if (affected != 0) {
                    return@withTransaction RepoResult.Err(DataError(DataErrorCode.CONFIG_CONFLICT, affectedCount = affected))
                }
                if (current.displayName == draft.displayName.trim() && current.config?.matches(draft) == true) {
                    return@withTransaction RepoResult.Ok(current.config)
                }
                val nextRevision = revision + 1
                semesters.updateDisplayName(semesterId, draft.displayName.trim())
                if (current.config == null) {
                    semesters.insertConfig(draft.toEntity(semesterId, nextRevision))
                } else {
                    semesters.updateConfig(semesterId, draft.firstWeekMonday.toEpochDay(),
                        draft.totalWeeks, draft.totalSections, nextRevision)
                    semesters.deleteSectionTimes(semesterId)
                }
                semesters.insertSectionTimes(draft.timesToEntities(semesterId))
                RepoResult.Ok(requireNotNull(semesters.getSemester(semesterId)?.toModel()?.config))
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "saveSemesterConfig 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun setActiveSemester(semesterId: Long): RepoResult<Unit> {
        val result: RepoResult<Unit> = try {
            database.withTransaction {
                if (semesters.getSemester(semesterId) == null) {
                    RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
                } else {
                    semesters.setActiveSemester(semesterId)
                    RepoResult.Ok(Unit)
                }
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "setActiveSemester 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun createManualCourse(
        semesterId: Long, draft: ArrangementDraft,
    ): RepoResult<CourseArrangement> {
        val result: RepoResult<CourseArrangement> = try {
            database.withTransaction {
                val semester = semesters.getSemester(semesterId)?.toModel()
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
                val config = semester.config
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.CONFIG_REQUIRED))
                val issues = ScheduleRules.validateArrangement(config, draft)
                if (issues.isNotEmpty()) {
                    return@withTransaction RepoResult.Err(DataError(DataErrorCode.ARRANGEMENT_INVALID, issues))
                }
                val entity = CourseEntity(
                    name = draft.name.trim(),
                    teacher = draft.teacher?.trim()?.takeIf(String::isNotEmpty),
                    location = draft.location?.trim()?.takeIf(String::isNotEmpty),
                    dayOfWeek = draft.dayOfWeek,
                    startSection = draft.startSection,
                    endSection = draft.endSection,
                    semesterId = semesterId,
                    originType = CourseOriginType.MANUAL,
                    importBatchId = null,
                    sourceEntryId = null,
                )
                val courseId = courses.insertCourse(entity)
                courses.insertWeeks(draft.weeks.map { CourseWeekEntity(courseId, it) })
                val saved = courses.getCourse(courseId)
                    ?: error("Course not found after insertion")
                RepoResult.Ok(saved.toArrangement())
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "createManualCourse 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun updateManualCourse(
        arrangementId: Long, draft: ArrangementDraft,
    ): RepoResult<CourseArrangement> {
        val result: RepoResult<CourseArrangement> = try {
            database.withTransaction {
                val existing = courses.getCourse(arrangementId)
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.COURSE_NOT_FOUND))
                val semester = semesters.getSemester(existing.course.semesterId)?.toModel()
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.SEMESTER_NOT_FOUND))
                val config = semester.config
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.CONFIG_REQUIRED))
                val issues = ScheduleRules.validateArrangement(config, draft)
                if (issues.isNotEmpty()) {
                    return@withTransaction RepoResult.Err(DataError(DataErrorCode.ARRANGEMENT_INVALID, issues))
                }
                val updatedEntity = existing.course.copy(
                    name = draft.name.trim(),
                    teacher = draft.teacher?.trim()?.takeIf(String::isNotEmpty),
                    location = draft.location?.trim()?.takeIf(String::isNotEmpty),
                    dayOfWeek = draft.dayOfWeek,
                    startSection = draft.startSection,
                    endSection = draft.endSection,
                    originType = CourseOriginType.MANUAL,
                )
                courses.updateCourse(updatedEntity)
                courses.deleteCourseWeeks(arrangementId)
                courses.insertWeeks(draft.weeks.map { CourseWeekEntity(arrangementId, it) })
                val saved = courses.getCourse(arrangementId)
                    ?: error("Course not found after update")
                RepoResult.Ok(saved.toArrangement())
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "updateManualCourse 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun deleteManualCourse(arrangementId: Long): RepoResult<Unit> {
        val result: RepoResult<Unit> = try {
            database.withTransaction {
                val existing = courses.getCourse(arrangementId)
                    ?: return@withTransaction RepoResult.Err(DataError(DataErrorCode.COURSE_NOT_FOUND))
                courses.deleteCourse(arrangementId)
                RepoResult.Ok(Unit)
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            AppLog.warn("OfflineScheduleRepository", "deleteManualCourse 执行失败", error)
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
        if (result is RepoResult.Ok) {
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
        }
        return result
    }

    override suspend fun checkArrangementConflict(
        semesterId: Long, draft: ArrangementDraft, excludingArrangementId: Long?,
    ): RepoResult<List<CourseArrangement>> = try {
        val existing = courses.getSemesterCourses(semesterId).map { it.toArrangement() }
        RepoResult.Ok(ScheduleRules.findConflicts(draft, existing, excludingArrangementId))
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "checkArrangementConflict 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_READ_FAILED))
    }

    override fun observeTasksForCourse(courseId: Long): Flow<RepoResult<List<CourseTask>>> =
        tasks.observeTasksForCourse(courseId)
            .map { list -> list.map { it.toModel() } }
            .asResult()

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun observeTasksForActiveSemester(unfinishedOnly: Boolean): Flow<RepoResult<List<CourseTask>>> =
        semesters.observeActiveSemester().flatMapLatest { semesterWithDetails ->
            val semesterId = semesterWithDetails?.semester?.id
            if (semesterId == null) {
                flowOf(emptyList())
            } else if (unfinishedOnly) {
                tasks.observeUnfinishedTasksForSemester(semesterId)
            } else {
                tasks.observeAllTasksForSemester(semesterId)
            }
        }.map { list -> list.map { it.toModel() } }.asResult()

    override suspend fun createTask(task: CourseTask): RepoResult<Long> = try {
        val id = tasks.insertTask(task.toEntity())
        CourseReminderNotifier.notifyDataChanged()
        RepoResult.Ok(id)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "createTask 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun updateTask(task: CourseTask): RepoResult<Unit> = try {
        val count = tasks.updateTask(task.toEntity())
        if (count > 0) {
            CourseReminderNotifier.notifyDataChanged()
            RepoResult.Ok(Unit)
        } else {
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "updateTask 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun updateTaskCompletion(taskId: Long, isCompleted: Boolean): RepoResult<Unit> = try {
        val count = tasks.updateTaskCompletion(taskId, isCompleted)
        if (count > 0) {
            CourseReminderNotifier.notifyDataChanged()
            RepoResult.Ok(Unit)
        } else {
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "updateTaskCompletion 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun deleteTask(taskId: Long): RepoResult<Unit> = try {
        val count = tasks.deleteTaskById(taskId)
        if (count > 0) {
            CourseReminderNotifier.notifyDataChanged()
            RepoResult.Ok(Unit)
        } else {
            RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
        }
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "deleteTask 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override fun observeCourseNote(semesterId: Long, courseName: String): Flow<RepoResult<CourseNote?>> =
        notes.observeNote(semesterId, courseName.trim())
            .map { it?.toModel() }
            .asResult()

    override fun observeCourseNotesForSemester(semesterId: Long): Flow<RepoResult<List<CourseNote>>> =
        notes.observeNotesForSemester(semesterId)
            .map { list -> list.map { it.toModel() } }
            .asResult()

    override suspend fun saveCourseNote(
        semesterId: Long,
        courseName: String,
        noteText: String,
        customColorIndex: Int?,
    ): RepoResult<Unit> = try {
        val normalizedName = courseName.trim()
        val existing = notes.getNote(semesterId, normalizedName)
        val effectiveColor = customColorIndex ?: existing?.customColorIndex
        val trimmedNote = noteText.trim()
        if (trimmedNote.isEmpty() && effectiveColor == null) {
            notes.deleteNote(semesterId, normalizedName)
        } else {
            notes.upsertNote(
                CourseNoteEntity(
                    id = existing?.id ?: 0L,
                    semesterId = semesterId,
                    courseName = normalizedName,
                    noteText = trimmedNote,
                    customColorIndex = effectiveColor?.coerceIn(0, 7),
                    updatedAt = System.currentTimeMillis(),
                )
            )
        }
        ScheduleWidgetNotifier.notifyDataChanged()
        RepoResult.Ok(Unit)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "saveCourseNote 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override fun observeOverridesForSemester(semesterId: Long): Flow<RepoResult<List<ScheduleOverride>>> =
        overrides.observeOverridesForSemester(semesterId)
            .map { list -> list.map { it.toModel() } }
            .asResult()

    override suspend fun createScheduleOverride(override: ScheduleOverride): RepoResult<Long> = try {
        val id = overrides.insertOverride(override.toEntity())
        ScheduleWidgetNotifier.notifyDataChanged()
        CourseReminderNotifier.notifyDataChanged()
        RepoResult.Ok(id)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "createScheduleOverride 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun deleteScheduleOverride(overrideId: Long): RepoResult<Unit> = try {
        overrides.deleteOverride(overrideId)
        ScheduleWidgetNotifier.notifyDataChanged()
        CourseReminderNotifier.notifyDataChanged()
        RepoResult.Ok(Unit)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "deleteScheduleOverride 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override fun observeCampusTasksForSemester(semesterId: Long): Flow<RepoResult<List<CampusTask>>> =
        campusTasks.observeTasksForSemester(semesterId)
            .map { list -> list.map { it.toModel() } }
            .asResult()

    override suspend fun createCampusTask(task: CampusTask): RepoResult<Long> = try {
        RepoResult.Ok(campusTasks.insertTask(task.toEntity()))
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "createCampusTask 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun updateCampusTaskCompletion(taskId: Long, isCompleted: Boolean): RepoResult<Unit> = try {
        campusTasks.updateTaskCompletion(taskId, isCompleted)
        RepoResult.Ok(Unit)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "updateCampusTaskCompletion 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    override suspend fun deleteCampusTask(taskId: Long): RepoResult<Unit> = try {
        campusTasks.deleteTaskById(taskId)
        RepoResult.Ok(Unit)
    } catch (cancel: CancellationException) {
        throw cancel
    } catch (error: Exception) {
        AppLog.warn("OfflineScheduleRepository", "deleteCampusTask 执行失败", error)
        RepoResult.Err(DataError(DataErrorCode.STORAGE_WRITE_FAILED))
    }

    private fun SemesterConfigDraft.toEntity(semesterId: Long, revision: Long) =
        SemesterConfigEntity(semesterId, firstWeekMonday.toEpochDay(), totalWeeks, totalSections, revision)

    private fun SemesterConfigDraft.timesToEntities(semesterId: Long) = sectionTimes.map {
        SectionTimeEntity(semesterId, it.section, it.start.toSecondOfDay() / 60, it.end.toSecondOfDay() / 60)
    }

    private fun SemesterConfig.matches(draft: SemesterConfigDraft) =
        firstWeekMonday == draft.firstWeekMonday && totalWeeks == draft.totalWeeks &&
            totalSections == draft.totalSections && sectionTimes == draft.sectionTimes

    private fun <T> Flow<T>.asResult(): Flow<RepoResult<T>> =
        map<T, RepoResult<T>> { RepoResult.Ok(it) }.asReadResult()

    private fun <T> Flow<RepoResult<T>>.asReadResult(): Flow<RepoResult<T>> = catch { error ->
        if (error is CancellationException) throw error
        emit(RepoResult.Err(DataError(DataErrorCode.STORAGE_READ_FAILED)))
    }
}
