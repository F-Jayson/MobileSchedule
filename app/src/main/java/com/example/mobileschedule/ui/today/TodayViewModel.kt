package com.example.mobileschedule.ui.today

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.model.*
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.ui.schedule.CourseDetailUiState
import com.example.mobileschedule.ui.schedule.CourseFormState
import com.example.mobileschedule.ui.theme.CourseColorStore
import com.example.mobileschedule.ui.today.countdown.CountdownCalculator
import com.example.mobileschedule.ui.today.countdown.CountdownStore
import com.example.mobileschedule.ui.today.countdown.CountdownTarget
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import java.time.LocalTime
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch

sealed interface TodayUiState {
    data object Loading : TodayUiState
    data class Error(val message: String) : TodayUiState
    data class Ready(
        val schedule: TodaySchedule,
        val currentTime: LocalTime,
        val unfinishedTasksByCourse: Map<Long, List<CourseTask>> = emptyMap(),
        val countdowns: List<CountdownTarget> = emptyList(),
        val primaryCountdown: CountdownTarget? = null,
        val allUpcomingTasks: List<TodayTaskPreview> = emptyList(),
        val tomorrowCourses: List<CourseArrangement> = emptyList(),
    ) : TodayUiState
}

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class TodayViewModel @Inject constructor(
    private val repository: ScheduleRepository,
    private val countdownStore: CountdownStore,
) : ViewModel() {

    private val selectedCourseId = MutableStateFlow<Long?>(null)
    private val _formState = MutableStateFlow<CourseFormState>(CourseFormState.Closed)
    val formState: StateFlow<CourseFormState> = _formState.asStateFlow()

    private val _isCountdownSheetVisible = MutableStateFlow(false)
    val isCountdownSheetVisible: StateFlow<Boolean> = _isCountdownSheetVisible.asStateFlow()

    // 日期只在跨天时变化，时钟单独驱动「当前时间/状态」刷新：
    // 避免每 15 秒取消并重新订阅 4–5 条 Room 查询（P2-37）。
    private val dateFlow = flow {
        while (true) {
            emit(LocalDate.now())
            delay(60_000)
        }
    }.distinctUntilChanged()

    private val clockFlow = flow {
        while (true) {
            emit(LocalTime.now())
            delay(15_000)
        }
    }

    private val scheduleFlow: Flow<TodayUiState> = dateFlow.flatMapLatest { today ->
        combine(
            repository.observeTodaySchedule(today, LocalTime.MIN),
            repository.observeTodaySchedule(today.plusDays(1), LocalTime.MIN),
            repository.observeTasksForActiveSemester(unfinishedOnly = true),
            countdownStore.customCountdowns,
            countdownStore.pinnedId,
        ) { scheduleResult, tomorrowResult, tasksResult, customCountdowns, pinnedId ->
            val unfinishedTasks = (tasksResult as? RepoResult.Ok)?.value.orEmpty()
            val taskMap = unfinishedTasks.groupBy { it.courseId }
            val schedule = (scheduleResult as? RepoResult.Ok)?.value
            val tomorrowCourses = ((tomorrowResult as? RepoResult.Ok)?.value as? TodaySchedule.Ready)
                ?.courses?.map { it.arrangement }.orEmpty()
            if (schedule != null) {
                val (config, semesterName) = when (schedule) {
                    is TodaySchedule.Ready -> schedule.semester.config to schedule.semester.displayName
                    is TodaySchedule.BeforeSemester -> schedule.semester.config to schedule.semester.displayName
                    is TodaySchedule.AfterSemester -> schedule.semester.config to schedule.semester.displayName
                    is TodaySchedule.ConfigRequired -> schedule.semester.config to schedule.semester.displayName
                    else -> null to null
                }
                val allCountdowns = CountdownCalculator.buildAllCountdowns(
                    today = today,
                    config = config,
                    semesterName = semesterName,
                    customList = customCountdowns,
                    pinnedId = pinnedId,
                )
                val primary = allCountdowns.firstOrNull { it.isPinned }
                    ?: allCountdowns.firstOrNull { !it.isPast }
                    ?: allCountdowns.firstOrNull()

                val knownNames = buildMap<Long, String> {
                    if (schedule is TodaySchedule.Ready) {
                        schedule.courses.forEach { put(it.arrangement.id, it.arrangement.name) }
                    }
                    tomorrowCourses.forEach { putIfAbsent(it.id, it.name) }
                }
                val baseReady = TodayUiState.Ready(
                    schedule = schedule,
                    currentTime = LocalTime.MIN,
                    unfinishedTasksByCourse = taskMap,
                    countdowns = allCountdowns,
                    primaryCountdown = primary,
                    allUpcomingTasks = unfinishedTasks
                        .sortedBy { it.deadlineEpochMillis }
                        .map { TodayTaskPreview(it, knownNames[it.courseId] ?: "课程待办") },
                    tomorrowCourses = tomorrowCourses,
                )
                Triple(baseReady, schedule, unfinishedTasks)
            } else {
                Triple(TodayUiState.Error("未能读取今日课程"), null, emptyList())
            }
        }.flatMapLatest { (state, schedule, unfinishedTasks) ->
            if (state is TodayUiState.Ready && schedule is TodaySchedule.Ready && unfinishedTasks.isNotEmpty()) {
                repository.observeWeek(schedule.semester.id, schedule.currentWeek).map { weekRes ->
                    val allArrangements = (weekRes as? RepoResult.Ok)?.value?.let { ws ->
                        ws.allArrangements.ifEmpty { ws.arrangements }
                    }.orEmpty()
                    val fullNames = buildMap<Long, String> {
                        allArrangements.forEach { put(it.id, it.name) }
                        schedule.courses.forEach { putIfAbsent(it.arrangement.id, it.arrangement.name) }
                        state.tomorrowCourses.forEach { putIfAbsent(it.id, it.name) }
                    }
                    state.copy(
                        allUpcomingTasks = unfinishedTasks
                            .sortedBy { it.deadlineEpochMillis }
                            .map { TodayTaskPreview(it, fullNames[it.courseId] ?: "课程待办") }
                    )
                }
            } else {
                flowOf(state)
            }
        }
        }
    val uiState: StateFlow<TodayUiState> = combine(scheduleFlow, clockFlow) { state, now ->
        if (state is TodayUiState.Ready) {
            state.copy(
                currentTime = now,
                schedule = refreshStatuses(state.schedule, now),
            )
        } else {
            state
        }
    }
        .catch { emit(TodayUiState.Error("加载今日课程失败")) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), TodayUiState.Loading)

    /** 用最新时钟重算「已上课/正在上课/下一节」，避免为每次 tick 重查数据库。 */
    private fun refreshStatuses(schedule: TodaySchedule, now: LocalTime): TodaySchedule {
        if (schedule !is TodaySchedule.Ready) return schedule
        val recalculated = schedule.courses.map { item ->
            val start = item.startTime
            val end = item.endTime
            val status = when {
                start != null && end != null -> when {
                    now.isBefore(start) -> CourseStatus.UPCOMING
                    !now.isAfter(end) -> CourseStatus.CURRENT
                    else -> CourseStatus.PAST
                }
                else -> CourseStatus.UPCOMING
            }
            item.copy(status = status, isNext = false)
        }
        val next = recalculated.firstOrNull { it.status == CourseStatus.UPCOMING }
        return schedule.copy(
            courses = recalculated.map { item -> if (item == next) item.copy(isNext = true) else item },
        )
    }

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

    fun showCourseDetail(id: Long) {
        selectedCourseId.value = id
    }

    fun closeCourseDetail() {
        selectedCourseId.value = null
    }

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

    fun openEditCourse(arrangement: CourseArrangement, config: SemesterConfig) {
        closeCourseDetail()
        _formState.value = CourseFormState.Edit(
            arrangement = arrangement,
            config = config,
        )
    }

    fun openCopyCourse(arrangement: CourseArrangement, config: SemesterConfig) {
        closeCourseDetail()
        _formState.value = CourseFormState.Copy(
            arrangement = arrangement,
            config = config,
        )
    }

    fun closeCourseForm() {
        _formState.value = CourseFormState.Closed
    }

    suspend fun checkConflict(draft: ArrangementDraft, excludingId: Long?): List<CourseArrangement> {
        val ready = (uiState.value as? TodayUiState.Ready)?.schedule as? TodaySchedule.Ready ?: return emptyList()
        val result = repository.checkArrangementConflict(ready.semester.id, draft, excludingId)
        return (result as? RepoResult.Ok)?.value ?: emptyList()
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
                            if (colorIndex != null) CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
                            closeCourseForm()
                            onSuccess()
                        }
                        is RepoResult.Err -> onError(formatError(result.error))
                    }
                }
                is CourseFormState.Copy -> {
                    when (val result = repository.createManualCourse(state.arrangement.semesterId, draft)) {
                        is RepoResult.Ok -> {
                            if (colorIndex != null) CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
                            closeCourseForm()
                            onSuccess()
                        }
                        is RepoResult.Err -> onError(formatError(result.error))
                    }
                }
                is CourseFormState.Edit -> {
                    when (val result = repository.updateManualCourse(state.arrangement.id, draft)) {
                        is RepoResult.Ok -> {
                            if (colorIndex != null) CourseColorStore.setColorIndex(draft.name.trim(), colorIndex)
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

    fun deleteCourse(arrangementId: Long, onSuccess: () -> Unit = {}) {
        viewModelScope.launch {
            when (repository.deleteManualCourse(arrangementId)) {
                is RepoResult.Ok -> {
                    closeCourseDetail()
                    onSuccess()
                }
                is RepoResult.Err -> Unit
            }
        }
    }

    fun openCountdownSheet() {
        _isCountdownSheetVisible.value = true
    }

    fun closeCountdownSheet() {
        _isCountdownSheetVisible.value = false
    }

    fun addCustomCountdown(title: String, targetDate: LocalDate, note: String?) {
        countdownStore.addCustomCountdown(title, targetDate, note)
    }

    fun deleteCustomCountdown(id: String) {
        countdownStore.deleteCustomCountdown(id)
    }

    fun pinCountdown(id: String?) {
        countdownStore.setPinnedId(id)
    }

    private fun formatError(error: DataError): String = when (error.code) {
        DataErrorCode.COURSE_NOT_FOUND -> "课程不存在或已被删除"
        DataErrorCode.ARRANGEMENT_INVALID -> "课程信息校验未通过，请检查所填内容"
        else -> "操作失败，请重试"
    }
}
