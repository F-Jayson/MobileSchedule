package com.example.mobileschedule.ui.schedule

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.model.ActiveWeek
import com.example.mobileschedule.data.model.ArrangementDraft
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseDetail
import com.example.mobileschedule.data.model.CourseNote
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.DataError
import com.example.mobileschedule.data.model.DataErrorCode
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.model.RuleIssueCode
import com.example.mobileschedule.data.model.WeekPosition
import com.example.mobileschedule.data.model.CourseTask
import com.example.mobileschedule.data.model.CourseTaskType
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.data.rules.CourseSlotItem
import com.example.mobileschedule.data.rules.CourseSlotState
import com.example.mobileschedule.data.rules.ScheduleRules
import com.example.mobileschedule.ui.theme.CourseColorStore
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

sealed interface ScheduleUiState {
    data object Loading : ScheduleUiState
    data object NoSemester : ScheduleUiState
    data object ConfigRequired : ScheduleUiState
    data class Ready(
        val week: ActiveWeek,
        val currentPosition: WeekPosition,
        val today: LocalDate,
        val unfinishedTaskCounts: Map<Long, Int> = emptyMap(),
        val overrides: List<ScheduleOverride> = emptyList(),
    ) : ScheduleUiState
    data object Error : ScheduleUiState
}

sealed interface CourseDetailUiState {
    data object Closed : CourseDetailUiState
    data object Loading : CourseDetailUiState
    data object Missing : CourseDetailUiState
    data object Error : CourseDetailUiState
    data class Ready(
        val detail: CourseDetail,
        val sourceTermLabel: String?,
        val tasks: List<CourseTask> = emptyList(),
        val note: CourseNote? = null,
    ) : CourseDetailUiState
}

private data class BrowsingWeek(val semesterId: Long, val week: Int)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class ScheduleViewModel @Inject constructor(private val repository: ScheduleRepository) : ViewModel() {
    private val today = MutableStateFlow(LocalDate.now())
    private val retryRequests = MutableStateFlow(0)
    private val browsingWeek = MutableStateFlow<BrowsingWeek?>(null)
    private val selectedCourseId = MutableStateFlow<Long?>(null)
    private val _formState = MutableStateFlow<CourseFormState>(CourseFormState.Closed)
    val formState: StateFlow<CourseFormState> = _formState.asStateFlow()

    val uiState: StateFlow<ScheduleUiState> = retryRequests.flatMapLatest {
        combine(repository.observeActiveSemester(), today) { semester, date -> semester to date }
            .flatMapLatest { (result, date) ->
        val semester = (result as? RepoResult.Ok)?.value
        when {
            result is RepoResult.Err -> flowOf(ScheduleUiState.Error)
            semester == null -> flowOf(ScheduleUiState.NoSemester)
            semester.config == null -> flowOf(ScheduleUiState.ConfigRequired)
            else -> {
                val position = repository.weekPosition(semester.id, date)
                when (position) {
                    is RepoResult.Err -> flowOf(ScheduleUiState.Error)
                    is RepoResult.Ok -> {
                        val defaultWeek = when (val value = position.value) {
                            WeekPosition.BeforeSemester -> 1
                            WeekPosition.AfterSemester -> semester.config.totalWeeks
                            is WeekPosition.InSemester -> value.week
                        }
                        browsingWeek.map { selection ->
                            if (selection?.semesterId == semester.id) selection.week.coerceIn(1, semester.config.totalWeeks)
                            else defaultWeek
                        }.flatMapLatest { selectedWeek ->
                            combine(
                                repository.observeActiveWeek(selectedWeek),
                                repository.observeTasksForActiveSemester(unfinishedOnly = true),
                                repository.observeCourseNotesForSemester(semester.id),
                                repository.observeOverridesForSemester(semester.id),
                            ) { active, tasksResult, notesResult, overridesResult ->
                                (notesResult as? RepoResult.Ok)?.value?.forEach { note ->
                                    note.customColorIndex?.let { idx ->
                                        if (CourseColorStore.getColorIndex(note.courseName) != idx) {
                                            CourseColorStore.setColorIndex(note.courseName, idx)
                                        }
                                    }
                                }
                                val taskCounts = (tasksResult as? RepoResult.Ok)?.value
                                    ?.groupBy { it.courseId }
                                    ?.mapValues { it.value.size } ?: emptyMap()
                                val overridesList = (overridesResult as? RepoResult.Ok)?.value.orEmpty()
                                when (active) {
                                    is RepoResult.Err -> ScheduleUiState.Error
                                    is RepoResult.Ok -> active.value?.let {
                                        ScheduleUiState.Ready(it, position.value, date, taskCounts, overridesList)
                                    } ?: ScheduleUiState.NoSemester
                                }
                            }
                        }
                    }
                }
            }
        }
            }.catch { emit(ScheduleUiState.Error) }
            .onStart { emit(ScheduleUiState.Loading) }
    }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ScheduleUiState.Loading)

    val detailState: StateFlow<CourseDetailUiState> = selectedCourseId.flatMapLatest { id ->
        if (id == null) flowOf(CourseDetailUiState.Closed)
        else {
            combine(
                repository.observeCourseDetail(id),
                repository.observeTasksForCourse(id)
            ) { courseResult, tasksResult ->
                courseResult to tasksResult
            }.flatMapLatest { (result, tasksResult) ->
                when (result) {
                    is RepoResult.Err -> flowOf(CourseDetailUiState.Error)
                    is RepoResult.Ok -> {
                        val detail = result.value
                        val tasks = (tasksResult as? RepoResult.Ok)?.value ?: emptyList()
                        if (detail == null) flowOf(CourseDetailUiState.Missing)
                        else {
                            val scope = (detail.arrangement.origin as? CourseOrigin.SchoolImport)?.scope
                            val noteFlow = repository.observeCourseNote(detail.arrangement.semesterId, detail.arrangement.name)
                            if (scope == null) {
                                noteFlow.map { noteResult ->
                                    CourseDetailUiState.Ready(detail, null, tasks, (noteResult as? RepoResult.Ok)?.value)
                                }
                            } else {
                                combine(
                                    repository.observeImportStatus(detail.arrangement.semesterId),
                                    noteFlow,
                                ) { status, noteResult ->
                                    val label = (status as? RepoResult.Ok)?.value?.sources
                                        ?.firstOrNull { it.scope == scope }?.sourceTermLabel
                                        ?.takeIf(String::isNotBlank) ?: scope.sourceTermId
                                    CourseDetailUiState.Ready(detail, label, tasks, (noteResult as? RepoResult.Ok)?.value)
                                }
                            }
                        }
                    }
                }
            }
        }.onStart { emit(CourseDetailUiState.Loading) }
    }.catch { emit(CourseDetailUiState.Error) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), CourseDetailUiState.Closed)

    /** Called on resume so crossing midnight updates the real week without changing an explicit browsing week. */
    fun refreshToday(date: LocalDate = LocalDate.now()) { today.value = date }
    fun retry() { retryRequests.value++ }

    fun selectWeek(week: Int) {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return
        val totalWeeks = requireNotNull(ready.week.semester.config).totalWeeks
        if (week !in 1..totalWeeks) return
        browsingWeek.value = BrowsingWeek(ready.week.semester.id, week)
        closeCourseDetail()
    }

    fun previousWeek() {
        val week = (uiState.value as? ScheduleUiState.Ready)?.week?.schedule?.week ?: return
        selectWeek(week - 1)
    }

    fun nextWeek() {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return
        if (ready.week.schedule.week < requireNotNull(ready.week.semester.config).totalWeeks) {
            selectWeek(ready.week.schedule.week + 1)
        }
    }

    fun returnToCurrentWeek() {
        browsingWeek.value = null
        closeCourseDetail()
    }

    fun showCourseDetail(id: Long) { selectedCourseId.value = id }
    fun closeCourseDetail() { selectedCourseId.value = null }

    fun createTask(courseId: Long, title: String, content: String?, deadlineEpochMillis: Long, type: CourseTaskType) {
        viewModelScope.launch {
            repository.createTask(
                CourseTask(
                    courseId = courseId,
                    title = title,
                    content = content,
                    deadlineEpochMillis = deadlineEpochMillis,
                    type = type,
                )
            )
        }
    }

    fun toggleTaskCompletion(taskId: Long, isCompleted: Boolean) {
        viewModelScope.launch {
            repository.updateTaskCompletion(taskId, isCompleted)
        }
    }

    fun deleteTask(taskId: Long) {
        viewModelScope.launch {
            repository.deleteTask(taskId)
        }
    }

    fun updateCourseColor(semesterId: Long, courseName: String, colorIndex: Int) {
        val bounded = colorIndex.coerceIn(0, 7)
        CourseColorStore.setColorIndex(courseName.trim(), bounded)
        viewModelScope.launch {
            val currentNote = (detailState.value as? CourseDetailUiState.Ready)?.note?.noteText.orEmpty()
            repository.saveCourseNote(semesterId, courseName, currentNote, bounded)
        }
    }

    fun saveCourseNote(semesterId: Long, courseName: String, noteText: String) {
        viewModelScope.launch {
            val currentColor = (detailState.value as? CourseDetailUiState.Ready)?.note?.customColorIndex
                ?: CourseColorStore.getColorIndex(courseName.trim())
            repository.saveCourseNote(semesterId, courseName, noteText, currentColor)
        }
    }

    fun addHolidayOff(semesterId: Long, date: LocalDate, reason: String) {
        viewModelScope.launch {
            repository.createScheduleOverride(
                ScheduleOverride(
                    semesterId = semesterId,
                    type = ScheduleOverrideType.HOLIDAY_OFF,
                    sourceDate = date,
                    reason = reason,
                )
            )
        }
    }

    fun addMakeupDay(semesterId: Long, sourceDate: LocalDate, mappedDate: LocalDate, reason: String) {
        viewModelScope.launch {
            repository.createScheduleOverride(
                ScheduleOverride(
                    semesterId = semesterId,
                    type = ScheduleOverrideType.MAKEUP_DAY,
                    sourceDate = sourceDate,
                    mappedDate = mappedDate,
                    reason = reason,
                )
            )
        }
    }

    fun addSingleWeekCancel(semesterId: Long, courseId: Long, week: Int, reason: String = "仅本周临时停课") {
        viewModelScope.launch {
            repository.createScheduleOverride(
                ScheduleOverride(
                    semesterId = semesterId,
                    type = ScheduleOverrideType.CANCEL_COURSE,
                    targetCourseId = courseId,
                    targetWeek = week,
                    reason = reason,
                )
            )
            closeCourseDetail()
        }
    }

    fun addSingleWeekRelocate(semesterId: Long, courseId: Long, week: Int, newLocation: String, reason: String = "临时更换教室") {
        viewModelScope.launch {
            repository.createScheduleOverride(
                ScheduleOverride(
                    semesterId = semesterId,
                    type = ScheduleOverrideType.RESCHEDULE_COURSE,
                    targetCourseId = courseId,
                    targetWeek = week,
                    overrideLocation = newLocation.trim(),
                    reason = reason,
                )
            )
            closeCourseDetail()
        }
    }

    fun deleteScheduleOverride(overrideId: Long) {
        viewModelScope.launch {
            repository.deleteScheduleOverride(overrideId)
        }
    }

    fun openCreateCourse(defaultDay: Int = 1, defaultStartSection: Int = 1) {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return
        val config = ready.week.semester.config ?: return
        val currentWeek = ready.week.schedule.week
        _formState.value = CourseFormState.Create(
            semesterId = ready.week.semester.id,
            config = config,
            defaultDay = defaultDay.coerceIn(1, 7),
            defaultWeek = currentWeek,
            defaultStartSection = defaultStartSection.coerceIn(1, config.totalSections),
        )
    }

    fun openEditCourse(arrangement: CourseArrangement) {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return
        val config = ready.week.semester.config ?: return
        closeCourseDetail()
        _formState.value = CourseFormState.Edit(
            arrangement = arrangement,
            config = config,
        )
    }

    fun openCopyCourse(arrangement: CourseArrangement) {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return
        val config = ready.week.semester.config ?: return
        closeCourseDetail()
        _formState.value = CourseFormState.Copy(
            arrangement = arrangement,
            config = config,
        )
    }

    fun closeCourseForm() {
        _formState.value = CourseFormState.Closed
    }

    fun saveCourse(
        draft: ArrangementDraft,
        colorIndex: Int?,
        onSuccess: () -> Unit = {},
        onError: (String) -> Unit = {},
    ) {
        viewModelScope.launch {
            when (val state = _formState.value) {
                is CourseFormState.Create -> {
                    when (val result = repository.createManualCourse(state.semesterId, draft)) {
                        is RepoResult.Ok -> {
                            if (colorIndex != null) {
                                CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
                            }
                            closeCourseForm()
                            onSuccess()
                        }
                        is RepoResult.Err -> onError(formatError(result.error))
                    }
                }
                is CourseFormState.Copy -> {
                    when (val result = repository.createManualCourse(state.arrangement.semesterId, draft)) {
                        is RepoResult.Ok -> {
                            if (colorIndex != null) {
                                CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
                            }
                            closeCourseForm()
                            onSuccess()
                        }
                        is RepoResult.Err -> onError(formatError(result.error))
                    }
                }
                is CourseFormState.Edit -> {
                    when (val result = repository.updateManualCourse(state.arrangement.id, draft)) {
                        is RepoResult.Ok -> {
                            if (colorIndex != null) {
                                CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
                            }
                            closeCourseForm()
                            onSuccess()
                        }
                        is RepoResult.Err -> onError(formatError(result.error))
                    }
                }
                CourseFormState.Closed -> Unit
            }
        }
    }

    fun deleteCourse(
        arrangementId: Long,
        onSuccess: () -> Unit = {},
        onError: (String) -> Unit = {},
    ) {
        viewModelScope.launch {
            when (val result = repository.deleteManualCourse(arrangementId)) {
                is RepoResult.Ok -> {
                    closeCourseDetail()
                    onSuccess()
                }
                is RepoResult.Err -> onError(formatError(result.error))
            }
        }
    }

    suspend fun checkConflict(draft: ArrangementDraft, excludingId: Long?): List<CourseArrangement> {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return emptyList()
        return when (val res = repository.checkArrangementConflict(ready.week.semester.id, draft, excludingId)) {
            is RepoResult.Ok -> res.value
            is RepoResult.Err -> emptyList()
        }
    }

    fun getCourseSlotState(arrangement: CourseArrangement, targetWeek: Int? = null): CourseSlotState {
        val ready = uiState.value as? ScheduleUiState.Ready
        val week = targetWeek ?: ready?.week?.schedule?.week ?: 1
        return ScheduleRules.determineCourseSlotState(week, arrangement.weeks)
    }

    fun getDayCourses(dayOfWeek: Int, targetWeek: Int? = null): List<CourseSlotItem> {
        val ready = uiState.value as? ScheduleUiState.Ready ?: return emptyList()
        val week = targetWeek ?: ready.week.schedule.week
        val arrangements = ready.week.schedule.allArrangements.ifEmpty { ready.week.schedule.arrangements }
        return ScheduleRules.dayCourses(ready.week.semester.id, dayOfWeek, week, arrangements)
    }

    private fun formatError(error: DataError): String {
        return when (error.code) {
            DataErrorCode.ARRANGEMENT_INVALID -> {
                error.issues.firstOrNull()?.let { issue ->
                    when (issue.code) {
                        RuleIssueCode.ARRANGEMENT_NAME_REQUIRED -> "课程名称不能为空"
                        RuleIssueCode.DAY_OUT_OF_RANGE -> "请选择有效的上课星期"
                        RuleIssueCode.SECTION_RANGE_INVALID -> "节次范围不正确，结束节次不可小于起始节次"
                        RuleIssueCode.WEEKS_REQUIRED -> "请至少选择一周"
                        RuleIssueCode.WEEK_OUT_OF_RANGE -> "所选周次超出了当前学期范围"
                        else -> "课程安排校验未通过，请检查输入"
                    }
                } ?: "课程安排无效，请检查输入"
            }
            DataErrorCode.COURSE_NOT_FOUND -> "课程不存在或已被移除"
            DataErrorCode.SEMESTER_NOT_FOUND -> "学期不存在"
            DataErrorCode.CONFIG_REQUIRED -> "学期未配置节次或周次"
            DataErrorCode.STORAGE_WRITE_FAILED -> "保存失败，请稍后重试"
            else -> "操作失败（${error.code}）"
        }
    }
}
