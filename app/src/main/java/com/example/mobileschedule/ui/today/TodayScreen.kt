package com.example.mobileschedule.ui.today

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.data.model.*
import com.example.mobileschedule.R
import com.example.mobileschedule.ui.common.pageHeaderBackground
import com.example.mobileschedule.ui.schedule.CourseDetailSheet
import com.example.mobileschedule.ui.schedule.CourseDetailUiState
import com.example.mobileschedule.ui.schedule.CourseFormSheet
import com.example.mobileschedule.ui.today.countdown.CountdownBottomSheet
import com.example.mobileschedule.ui.today.countdown.CountdownTarget
import com.example.mobileschedule.ui.today.countdown.TodayCountdownEncouragementCard
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.coroutines.launch
@Composable
fun TodayRoute(
    onConfigure: (Long?) -> Unit,
    onSettings: () -> Unit,
    onOpenTaskCenter: () -> Unit = {},
    onImport: () -> Unit,
    onFindStudyRoom: (week: Int?, dayOfWeek: Int?, sections: List<Int>, auto: Boolean) -> Unit = { _, _, _, _ -> },
    onOpenCampusSchedules: (String) -> Unit = {},
    viewModel: TodayViewModel = hiltViewModel(),
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val detailState by viewModel.detailState.collectAsStateWithLifecycle()
    val formState by viewModel.formState.collectAsStateWithLifecycle()
    val isCountdownSheetVisible by viewModel.isCountdownSheetVisible.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()

    TodayScreen(
        state = uiState,
        onCourseClick = { viewModel.showCourseDetail(it) },
        onCountdownClick = { viewModel.openCountdownSheet() },
        onToggleTaskCompletion = viewModel::toggleTaskCompletion,
        onOpenTaskCenter = onOpenTaskCenter,
        onConfigure = { onConfigure(null) },
        onSettings = onSettings,
        onImport = onImport,
        onOpenRoomFinder = {
            val ready = (uiState as? TodayUiState.Ready)?.schedule as? TodaySchedule.Ready
            onFindStudyRoom(ready?.currentWeek, ready?.dayOfWeek, emptyList(), false)
        },
        onFindRoomForSections = { sections ->
            val ready = (uiState as? TodayUiState.Ready)?.schedule as? TodaySchedule.Ready
            onFindStudyRoom(ready?.currentWeek, ready?.dayOfWeek, sections, true)
        },
        onOpenCampusSchedules = onOpenCampusSchedules,
    )

    // Countdown Bottom Sheet
    val readyState = uiState as? TodayUiState.Ready
    if (isCountdownSheetVisible && readyState != null) {
        CountdownBottomSheet(
            countdowns = readyState.countdowns,
            onDismiss = { viewModel.closeCountdownSheet() },
            onPinTarget = viewModel::pinCountdown,
            onDeleteCustom = viewModel::deleteCustomCountdown,
            onAddCustom = viewModel::addCustomCountdown,
        )
    }

    // Course Detail Sheet
    val semesterConfig = (readyState?.schedule as? TodaySchedule.Ready)?.semester?.config

    CourseDetailSheet(
        state = detailState,
        onDismiss = { viewModel.closeCourseDetail() },
        onEditCourse = { arrangement ->
            if (semesterConfig != null) {
                viewModel.openEditCourse(arrangement, semesterConfig)
            }
        },
        onCopyCourse = { arrangement ->
            if (semesterConfig != null) {
                viewModel.openCopyCourse(arrangement, semesterConfig)
            }
        },
        onDeleteCourse = { arrangementId ->
            viewModel.deleteCourse(arrangementId)
        },
        onCreateTask = { title, content, deadline, type ->
            val courseId = (detailState as? CourseDetailUiState.Ready)?.detail?.arrangement?.id
            if (courseId != null) {
                viewModel.createTask(courseId, title, content, deadline, type)
            }
        },
        onToggleTaskCompletion = viewModel::toggleTaskCompletion,
        onDeleteTask = viewModel::deleteTask,
        onChangeCourseColor = viewModel::updateCourseColor,
        onSaveCourseNote = viewModel::saveCourseNote,
    )

    // Course Form Sheet for Editing or Copying
    CourseFormSheet(
        formState = formState,
        onDismiss = { viewModel.closeCourseForm() },
        onSave = { draft, colorIndex ->
            viewModel.saveCourse(draft, colorIndex)
        },
        onCheckConflict = { draft, excludingId ->
            var conflicts = emptyList<CourseArrangement>()
            scope.launch {
                conflicts = viewModel.checkConflict(draft, excludingId)
            }
            conflicts
        },
    )
}

@Composable
fun TodayScreen(
    state: TodayUiState,
    onCourseClick: (Long) -> Unit = {},
    onCountdownClick: () -> Unit = {},
    onToggleTaskCompletion: (taskId: Long, isCompleted: Boolean) -> Unit = { _, _ -> },
    onOpenTaskCenter: () -> Unit = {},
    onConfigure: () -> Unit = {},
    onSettings: () -> Unit = {},
    onImport: () -> Unit = {},
    onOpenRoomFinder: () -> Unit = {},
    onFindRoomForSections: (List<Int>) -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier
            .fillMaxSize()
            .testTag("today_page"),
        color = MaterialTheme.colorScheme.background,
    ) {
        when (state) {
            is TodayUiState.Loading -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(modifier = Modifier.testTag("today_loading"))
                }
            }
            is TodayUiState.Error -> {
                Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
                    Text(state.message, color = MaterialTheme.colorScheme.error)
                }
            }
            is TodayUiState.Ready -> {
                TodayContent(
                    schedule = state.schedule,
                    currentTime = state.currentTime,
                    unfinishedTasksByCourse = state.unfinishedTasksByCourse,
                    countdowns = state.countdowns,
                    primaryCountdown = state.primaryCountdown,
                    allUpcomingTasks = state.allUpcomingTasks,
                    tomorrowCourses = state.tomorrowCourses,
                    onCourseClick = onCourseClick,
                    onCountdownClick = onCountdownClick,
                    onToggleTaskCompletion = onToggleTaskCompletion,
                    onOpenTaskCenter = onOpenTaskCenter,
                    onConfigure = onConfigure,
                    onSettings = onSettings,
                    onImport = onImport,
                    onOpenRoomFinder = onOpenRoomFinder,
                    onFindRoomForSections = onFindRoomForSections,
                    onOpenCampusSchedules = onOpenCampusSchedules,
                )
            }
        }
    }
}

@Composable
private fun TodayContent(
    schedule: TodaySchedule,
    currentTime: LocalTime,
    unfinishedTasksByCourse: Map<Long, List<CourseTask>> = emptyMap(),
    countdowns: List<CountdownTarget> = emptyList(),
    primaryCountdown: CountdownTarget? = null,
    allUpcomingTasks: List<TodayTaskPreview> = emptyList(),
    tomorrowCourses: List<CourseArrangement> = emptyList(),
    onCourseClick: (Long) -> Unit,
    onCountdownClick: () -> Unit = {},
    onToggleTaskCompletion: (taskId: Long, isCompleted: Boolean) -> Unit = { _, _ -> },
    onOpenTaskCenter: () -> Unit = {},
    onConfigure: () -> Unit,
    onSettings: () -> Unit,
    onImport: () -> Unit,
    onOpenRoomFinder: () -> Unit = {},
    onFindRoomForSections: (List<Int>) -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
) {
    Column(
        Modifier.fillMaxSize()
    ) {
        when (schedule) {
            is TodaySchedule.NoActiveSemester -> {
                TodaySimpleHeader(LocalDate.now(), stringResource(R.string.today_screen_019), primaryCountdown, onCountdownClick, onFindRoom = onOpenRoomFinder)
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    TodayEmptyCard(
                        title = stringResource(R.string.today_screen_018),
                        message = stringResource(R.string.today_screen_017),
                        buttonLabel = stringResource(R.string.today_screen_016),
                        onButtonClick = onSettings,
                        secondaryButtonLabel = stringResource(R.string.today_screen_015),
                        onSecondaryButtonClick = onImport,
                    )
                    if (countdowns.isNotEmpty()) {
                        var selectedIndex by remember { mutableIntStateOf(0) }
                        TodayCountdownEncouragementCard(
                            countdowns = countdowns,
                            selectedIndex = selectedIndex,
                            onSelectIndex = { selectedIndex = it },
                            onManageClick = onCountdownClick,
                        )
                    }
                }
            }
            is TodaySchedule.ConfigRequired -> {
                TodaySimpleHeader(LocalDate.now(), schedule.semester.displayName, primaryCountdown, onCountdownClick, onFindRoom = onOpenRoomFinder)
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    TodayEmptyCard(
                        title = stringResource(R.string.today_screen_014),
                        message = stringResource(R.string.today_screen_013),
                        buttonLabel = stringResource(R.string.today_screen_012),
                        onButtonClick = onConfigure,
                    )
                    if (countdowns.isNotEmpty()) {
                        var selectedIndex by remember { mutableIntStateOf(0) }
                        TodayCountdownEncouragementCard(
                            countdowns = countdowns,
                            selectedIndex = selectedIndex,
                            onSelectIndex = { selectedIndex = it },
                            onManageClick = onCountdownClick,
                        )
                    }
                }
            }
            is TodaySchedule.BeforeSemester -> {
                TodaySimpleHeader(schedule.today, schedule.semester.displayName, primaryCountdown, onCountdownClick, onFindRoom = onOpenRoomFinder)
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    TodayEmptyCard(
                        title = stringResource(R.string.today_screen_011),
                        message = "距离开学还有 ${schedule.daysUntilStart} 天（开学日期：${schedule.semester.config?.firstWeekMonday}）。好好享受充实美好的假期吧！",
                        badge = "开学倒计时 ${schedule.daysUntilStart} 天",
                    )
                    if (countdowns.isNotEmpty()) {
                        var selectedIndex by remember { mutableIntStateOf(0) }
                        TodayCountdownEncouragementCard(
                            countdowns = countdowns,
                            selectedIndex = selectedIndex,
                            onSelectIndex = { selectedIndex = it },
                            onManageClick = onCountdownClick,
                        )
                    }
                }
            }
            is TodaySchedule.AfterSemester -> {
                TodaySimpleHeader(schedule.today, schedule.semester.displayName, primaryCountdown, onCountdownClick, onFindRoom = onOpenRoomFinder)
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 16.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    TodayEmptyCard(
                        title = stringResource(R.string.today_screen_010),
                        message = stringResource(R.string.today_screen_009),
                        badge = stringResource(R.string.today_screen_008),
                    )
                    if (countdowns.isNotEmpty()) {
                        var selectedIndex by remember { mutableIntStateOf(0) }
                        TodayCountdownEncouragementCard(
                            countdowns = countdowns,
                            selectedIndex = selectedIndex,
                            onSelectIndex = { selectedIndex = it },
                            onManageClick = onCountdownClick,
                        )
                    }
                }
            }
            is TodaySchedule.Ready -> {
                TodayReadyScheduleView(
                    schedule = schedule,
                    currentTime = currentTime,
                    unfinishedTasksByCourse = unfinishedTasksByCourse,
                    countdowns = countdowns,
                    primaryCountdown = primaryCountdown,
                    allUpcomingTasks = allUpcomingTasks,
                    tomorrowCourses = tomorrowCourses,
                    onCourseClick = onCourseClick,
                    onCountdownClick = onCountdownClick,
                    onToggleTaskCompletion = onToggleTaskCompletion,
                    onOpenTaskCenter = onOpenTaskCenter,
                    onOpenRoomFinder = onOpenRoomFinder,
                    onFindRoomForSections = onFindRoomForSections,
                    onOpenCampusSchedules = onOpenCampusSchedules,
                )
            }
        }
    }
}

@Composable
private fun TodayReadyScheduleView(
    schedule: TodaySchedule.Ready,
    currentTime: LocalTime,
    unfinishedTasksByCourse: Map<Long, List<CourseTask>> = emptyMap(),
    countdowns: List<CountdownTarget> = emptyList(),
    primaryCountdown: CountdownTarget? = null,
    allUpcomingTasks: List<TodayTaskPreview> = emptyList(),
    tomorrowCourses: List<CourseArrangement> = emptyList(),
    onCourseClick: (Long) -> Unit,
    onCountdownClick: () -> Unit = {},
    onToggleTaskCompletion: (taskId: Long, isCompleted: Boolean) -> Unit = { _, _ -> },
    onOpenTaskCenter: () -> Unit = {},
    onOpenRoomFinder: () -> Unit = {},
    onFindRoomForSections: (List<Int>) -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
) {
    val allClassesFinished = schedule.courses.isEmpty() || schedule.courses.all { it.status == CourseStatus.PAST }
    var selectedCountdownIndex by remember { mutableIntStateOf(0) }

    Column(
        Modifier
            .fillMaxWidth()
            .pageHeaderBackground()
            .padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 10.dp)
            .testTag("today_header"),
    ) {
        TodayDateHeading(schedule.date, primaryCountdown, onCountdownClick)

        Spacer(Modifier.height(4.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                shape = RoundedCornerShape(6.dp),
                color = MaterialTheme.colorScheme.primaryContainer,
            ) {
                Text(
                    text = "第 ${schedule.currentWeek} 周",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
            Text(
                text = schedule.semester.displayName,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).testTag("today_week_badge"),
            )
            TextButton(
                onClick = onOpenRoomFinder,
                modifier = Modifier.testTag("today_find_room_manual"),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(stringResource(R.string.today_screen_007))
            }
            TextButton(
                onClick = { onOpenCampusSchedules("school") },
                modifier = Modifier.testTag("today_open_school_schedule"),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(stringResource(R.string.today_screen_006))
            }
        }
    }

    if (schedule.courses.isNotEmpty()) {
        TodayStatusSummaryBanner(schedule.courses, currentTime)
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
            .testTag("today_course_list"),
        contentPadding = PaddingValues(top = 8.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (schedule.courses.isEmpty()) {
            item(key = "today_empty_card") {
                TodayEmptyCard(
                    title = stringResource(R.string.today_screen_005),
                    message = if (schedule.dayOfWeek in 6..7) {
                        stringResource(R.string.today_screen_004)
                    } else {
                        stringResource(R.string.today_screen_003)
                    },
                    badge = stringResource(R.string.today_screen_002),
                    buttonLabel = stringResource(R.string.today_screen_001),
                    buttonTag = "today_find_room_all_day",
                    onButtonClick = {
                        val total = schedule.semester.config?.totalSections ?: 12
                        onFindRoomForSections((1..total).toList())
                    },
                )
            }
        } else {
            schedule.courses.forEachIndexed { index, item ->
                if (index > 0) {
                    val prev = schedule.courses[index - 1]
                    val gap = TodayTimelineHelper.calculateBreakGap(prev.endTime, item.startTime)
                    val gapSections = ((prev.arrangement.endSection + 1) until item.arrangement.startSection).toList()
                    if (gap != null || gapSections.isNotEmpty()) {
                        item(key = "break_gap_${prev.arrangement.id}_${item.arrangement.id}") {
                            TodayBreakGapRow(
                                gap = gap,
                                index = index,
                                sections = gapSections,
                                onFindRoom = { onFindRoomForSections(gapSections) },
                            )
                        }
                    }
                }
                item(key = "course_${item.arrangement.id}") {
                    TodayTimelineCourseRow(
                        item = item,
                        currentTime = currentTime,
                        tasks = unfinishedTasksByCourse[item.arrangement.id] ?: emptyList(),
                        isFirst = index == 0,
                        isLast = index == schedule.courses.lastIndex,
                        onClick = { onCourseClick(item.arrangement.id) },
                    )
                }
            }
        }

        // Tomorrow schedule preview when today's classes are done or empty
        if (allClassesFinished && tomorrowCourses.isNotEmpty()) {
            item(key = "tomorrow_preview_card") {
                TodayTomorrowPreviewCard(
                    tomorrowCourses = tomorrowCourses,
                    onCourseClick = onCourseClick,
                )
            }
        }

        // Cross-course upcoming tasks digest
        if (allUpcomingTasks.isNotEmpty()) {
            item(key = "upcoming_tasks_digest") {
                TodayUpcomingTasksCard(
                    tasks = allUpcomingTasks,
                    onToggleComplete = onToggleTaskCompletion,
                    onCourseClick = onCourseClick,
                    onOpenTaskCenter = onOpenTaskCenter,
                )
            }
        }

        // Countdown encouragement card (always visible on both class days and free days)
        if (countdowns.isNotEmpty()) {
            item(key = "countdown_encouragement_card") {
                TodayCountdownEncouragementCard(
                    countdowns = countdowns,
                    selectedIndex = selectedCountdownIndex.coerceIn(0, countdowns.lastIndex),
                    onSelectIndex = { selectedCountdownIndex = it },
                    onManageClick = onCountdownClick,
                )
            }
        }
    }
}
