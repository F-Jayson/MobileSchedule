package com.example.mobileschedule.ui.schedule

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.example.mobileschedule.ui.common.SettingsIconContainer
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.R
import com.example.mobileschedule.data.model.ArrangementDraft
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseTaskType
import com.example.mobileschedule.ui.schedule.export.ScheduleExportSheet
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
internal val timeFormat = DateTimeFormatter.ofPattern("HH:mm")
internal val scheduleWeekdays = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")
internal val sectionWidth = 40.dp
internal val sectionHeight = 72.dp

internal data class DisplayedDay(
    val dayOfWeek: Int,
    val label: String,
    val date: LocalDate,
    val columnIndex: Int,
)

internal fun calculateDisplayedDays(
    firstWeekMonday: LocalDate,
    weekNum: Int,
    showWeekend: Boolean,
    firstDayOfWeek: java.time.DayOfWeek,
): List<DisplayedDay> {
    val monday = firstWeekMonday.plusWeeks((weekNum - 1).toLong())
    return if (!showWeekend) {
        listOf(
            DisplayedDay(1, "周一", monday, 0),
            DisplayedDay(2, "周二", monday.plusDays(1), 1),
            DisplayedDay(3, "周三", monday.plusDays(2), 2),
            DisplayedDay(4, "周四", monday.plusDays(3), 3),
            DisplayedDay(5, "周五", monday.plusDays(4), 4),
        )
    } else if (firstDayOfWeek == java.time.DayOfWeek.SUNDAY) {
        val sundayDate = monday.minusDays(1)
        listOf(
            DisplayedDay(7, "周日", sundayDate, 0),
            DisplayedDay(1, "周一", monday, 1),
            DisplayedDay(2, "周二", monday.plusDays(1), 2),
            DisplayedDay(3, "周三", monday.plusDays(2), 3),
            DisplayedDay(4, "周四", monday.plusDays(3), 4),
            DisplayedDay(5, "周五", monday.plusDays(4), 5),
            DisplayedDay(6, "周六", monday.plusDays(5), 6),
        )
    } else {
        listOf(
            DisplayedDay(1, "周一", monday, 0),
            DisplayedDay(2, "周二", monday.plusDays(1), 1),
            DisplayedDay(3, "周三", monday.plusDays(2), 2),
            DisplayedDay(4, "周四", monday.plusDays(3), 3),
            DisplayedDay(5, "周五", monday.plusDays(4), 4),
            DisplayedDay(6, "周六", monday.plusDays(5), 5),
            DisplayedDay(7, "周日", monday.plusDays(6), 6),
        )
    }
}

@Composable
fun ScheduleRoute(
    onConfigure: () -> Unit,
    onSettings: () -> Unit,
    onDisplaySettings: () -> Unit = {},
    onOpenTaskCenter: () -> Unit = {},
    onOpenCompare: () -> Unit = {},
    onOpenRoomFinder: (Int?) -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
    onImport: () -> Unit,
    initialArrangementId: Long? = null,
    onClearInitialArrangementId: () -> Unit = {},
    viewModel: ScheduleViewModel = hiltViewModel(),
) {
    val context = LocalContext.current
    val displayStore = remember(context) { ScheduleDisplaySettingsStore(context) }
    val reactiveOptions by ScheduleDisplaySettingsStore.optionsFlow.collectAsStateWithLifecycle()
    var displayOptions by remember(displayStore) { mutableStateOf(displayStore.read()) }
    LaunchedEffect(reactiveOptions) {
        reactiveOptions?.let {
            displayOptions = it
        }
    }
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val detailState by viewModel.detailState.collectAsStateWithLifecycle()
    val formState by viewModel.formState.collectAsStateWithLifecycle()
    LaunchedEffect(initialArrangementId) {
        if (initialArrangementId != null && initialArrangementId > 0) {
            viewModel.showCourseDetail(initialArrangementId)
            onClearInitialArrangementId()
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        viewModel.refreshToday()
        displayOptions = displayStore.read()
    }
    // 时间线若只在组合期取一次 LocalTime.now()，停留在页面上就会一直停在打开那一刻。
    // 这里用分钟级 ticker 驱动，与今日页的实时状态保持一致（网格只需要分钟精度）。
    var currentTime by remember { mutableStateOf(LocalTime.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            val now = LocalTime.now()
            currentTime = now
            delay(60_000L - now.second * 1_000L - now.nano / 1_000_000L)
        }
    }
    ScheduleScreen(
        state = state,
        detailState = detailState,
        formState = formState,
        displayOptions = displayOptions,
        currentTime = currentTime,
        onPreviousWeek = viewModel::previousWeek,
        onNextWeek = viewModel::nextWeek,
        onSelectWeek = viewModel::selectWeek,
        onReturnToCurrentWeek = viewModel::returnToCurrentWeek,
        onCourseClick = viewModel::showCourseDetail,
        onDismissDetail = viewModel::closeCourseDetail,
        onAddCourse = { viewModel.openCreateCourse() },
        onEmptySlotClick = { day, section -> viewModel.openCreateCourse(day, section) },
        onEditCourse = viewModel::openEditCourse,
        onCopyCourse = viewModel::openCopyCourse,
        onDeleteCourse = { id -> viewModel.deleteCourse(id) },
        onDismissForm = viewModel::closeCourseForm,
        onSaveCourse = { draft, colorIndex -> viewModel.saveCourse(draft, colorIndex) },
        onCheckConflict = { draft, excludingId -> viewModel.checkConflict(draft, excludingId) },
        onConfigure = onConfigure,
        onSettings = onSettings,
        onDisplaySettings = onDisplaySettings,
        onOpenTaskCenter = onOpenTaskCenter,
        onOpenCompare = onOpenCompare,
        onOpenRoomFinder = {
            val week = (state as? ScheduleUiState.Ready)?.week?.schedule?.week
            onOpenRoomFinder(week)
        },
        onOpenCampusSchedules = onOpenCampusSchedules,
        onImport = onImport,
        onRetry = viewModel::retry,
        onCreateTask = { title, content, deadline, type ->
            val courseId = (detailState as? CourseDetailUiState.Ready)?.detail?.arrangement?.id
            if (courseId != null) {
                viewModel.createTask(courseId, title, content, deadline, type)
            }
        },
        onToggleTaskCompletion = viewModel::toggleTaskCompletion,
        onDeleteTask = viewModel::deleteTask,
        onChangeCourseColor = { semesterId, name, colorIdx -> viewModel.updateCourseColor(semesterId, name, colorIdx) },
        onSaveCourseNote = { semesterId, name, text -> viewModel.saveCourseNote(semesterId, name, text) },
        onAddHolidayOff = { semId, date, reason -> viewModel.addHolidayOff(semId, date, reason) },
        onAddMakeupDay = { semId, src, mapped, reason -> viewModel.addMakeupDay(semId, src, mapped, reason) },
        onSingleWeekCancel = { semId, courseId, wk -> viewModel.addSingleWeekCancel(semId, courseId, wk) },
        onSingleWeekRelocate = { semId, courseId, wk, loc -> viewModel.addSingleWeekRelocate(semId, courseId, wk, loc) },
        onDeleteOverride = viewModel::deleteScheduleOverride,
    )
}

@Composable
fun ScheduleScreen(
    state: ScheduleUiState,
    detailState: CourseDetailUiState = CourseDetailUiState.Closed,
    formState: CourseFormState = CourseFormState.Closed,
    displayOptions: ScheduleDisplayOptions = ScheduleDisplayOptions(),
    isExpandedOverride: Boolean? = null,
    currentTime: LocalTime = LocalTime.now(),
    onPreviousWeek: () -> Unit = {},
    onNextWeek: () -> Unit = {},
    onSelectWeek: (Int) -> Unit = {},
    onReturnToCurrentWeek: () -> Unit = {},
    onCourseClick: (Long) -> Unit = {},
    onDismissDetail: () -> Unit = {},
    onAddCourse: () -> Unit = {},
    onEmptySlotClick: (Int, Int) -> Unit = { _, _ -> },
    onEditCourse: (CourseArrangement) -> Unit = {},
    onCopyCourse: (CourseArrangement) -> Unit = {},
    onDeleteCourse: (Long) -> Unit = {},
    onCreateTask: (title: String, content: String?, deadlineEpochMillis: Long, type: CourseTaskType) -> Unit = { _, _, _, _ -> },
    onToggleTaskCompletion: (taskId: Long, isCompleted: Boolean) -> Unit = { _, _ -> },
    onDeleteTask: (taskId: Long) -> Unit = {},
    onChangeCourseColor: (semesterId: Long, courseName: String, colorIndex: Int) -> Unit = { _, _, _ -> },
    onSaveCourseNote: (semesterId: Long, courseName: String, noteText: String) -> Unit = { _, _, _ -> },
    onAddHolidayOff: (semesterId: Long, date: LocalDate, reason: String) -> Unit = { _, _, _ -> },
    onAddMakeupDay: (semesterId: Long, sourceDate: LocalDate, mappedDate: LocalDate, reason: String) -> Unit = { _, _, _, _ -> },
    onSingleWeekCancel: (semesterId: Long, courseId: Long, week: Int) -> Unit = { _, _, _ -> },
    onSingleWeekRelocate: (semesterId: Long, courseId: Long, week: Int, newLocation: String) -> Unit = { _, _, _, _ -> },
    onDeleteOverride: (Long) -> Unit = {},
    onDismissForm: () -> Unit = {},
    onSaveCourse: (ArrangementDraft, Int?) -> Unit = { _, _ -> },
    onCheckConflict: suspend (ArrangementDraft, Long?) -> List<CourseArrangement> = { _, _ -> emptyList() },
    onConfigure: () -> Unit = {},
    onSettings: () -> Unit = {},
    onDisplaySettings: () -> Unit = {},
    onOpenTaskCenter: () -> Unit = {},
    onOpenCompare: () -> Unit = {},
    onOpenRoomFinder: () -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
    onImport: () -> Unit = {},
    onRetry: () -> Unit = {},
) {
    when (state) {
        ScheduleUiState.Loading -> Column(
            Modifier.fillMaxSize().testTag("schedule_loading"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            CircularProgressIndicator(strokeWidth = 3.dp)
            Text(
                stringResource(R.string.schedule_screen_008),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 16.dp),
            )
        }
        ScheduleUiState.NoSemester -> ScheduleStatusPage(
            title = stringResource(R.string.schedule_empty_title),
            description = stringResource(R.string.schedule_empty_body),
            tag = "schedule_empty", primaryLabel = stringResource(R.string.schedule_screen_007), primaryTag = "schedule_configure",
            onPrimary = onConfigure, secondaryLabel = stringResource(R.string.schedule_screen_005), secondaryTag = "schedule_import",
            onSecondary = onImport,
        )
        ScheduleUiState.ConfigRequired -> ScheduleStatusPage(
            title = stringResource(R.string.schedule_config_title),
            description = stringResource(R.string.schedule_config_body),
            tag = "schedule_config_required", primaryLabel = stringResource(R.string.schedule_screen_006), primaryTag = "schedule_settings",
            onPrimary = onSettings, secondaryLabel = stringResource(R.string.schedule_screen_005), secondaryTag = "schedule_import",
            onSecondary = onImport,
        )
        ScheduleUiState.Error -> ScheduleStatusPage(
            title = stringResource(R.string.schedule_error_title),
            description = stringResource(R.string.schedule_error_body),
            tag = "schedule_error", primaryLabel = stringResource(R.string.schedule_screen_004), primaryTag = "schedule_retry",
            onPrimary = onRetry, secondaryLabel = stringResource(R.string.schedule_screen_003), secondaryTag = "schedule_settings",
            onSecondary = onSettings,
        )
        is ScheduleUiState.Ready -> {
            var showWeekStrip by remember { mutableStateOf(false) }
            var showExportSheet by remember { mutableStateOf(false) }
            var showOverrideSheet by remember { mutableStateOf(false) }
            val hasWeekendCourses = state.week.schedule.arrangements.any { it.dayOfWeek in 6..7 }
            val effectiveShowWeekend = displayOptions.shouldShowWeekendFor(hasWeekendCourses)
            BoxWithConstraints(Modifier.fillMaxSize().testTag("schedule_container")) {
                val isExpanded = isExpandedOverride ?: (maxWidth >= 840.dp)
                if (isExpanded) {
                    AdaptiveScheduleScaffold(
                        state = state,
                        detailState = detailState,
                        displayOptions = displayOptions,
                        onCourseClick = onCourseClick,
                        onPreviousWeek = onPreviousWeek,
                        onNextWeek = onNextWeek,
                        onSelectWeek = onSelectWeek,
                        onReturnToCurrentWeek = onReturnToCurrentWeek,
                        onAddCourse = onAddCourse,
                        onImport = onImport,
                        onExportImage = { showExportSheet = true },
                        onSettings = onSettings,
                        onOpenRoomFinder = onOpenRoomFinder,
                        onOpenCampusSchedules = onOpenCampusSchedules,
                    )
                } else {
                    Column(Modifier.fillMaxSize()) {
                        ScheduleSemesterHeader(
                            state = state,
                            showWeekend = effectiveShowWeekend,
                            hasWallpaper = displayOptions.wallpaperPath != null,
                            isWallpaperDark = displayOptions.isWallpaperDark,
                            isWeekStripExpanded = showWeekStrip,
                            onToggleWeekStrip = { showWeekStrip = !showWeekStrip },
                            onPreviousWeek = onPreviousWeek,
                            onNextWeek = onNextWeek,
                            onSelectWeek = {
                                onSelectWeek(it)
                                showWeekStrip = false
                            },
                            onReturnToCurrentWeek = {
                                onReturnToCurrentWeek()
                                showWeekStrip = false
                            },
                            onImport = onImport,
                            onAddCourse = onAddCourse,
                            onExportImage = { showExportSheet = true },
                            onDisplaySettings = onDisplaySettings,
                            onOpenOverrides = { showOverrideSheet = true },
                            onOpenTaskCenter = onOpenTaskCenter,
                            onOpenCompare = onOpenCompare,
                            onOpenRoomFinder = onOpenRoomFinder,
                            onOpenCampusSchedules = onOpenCampusSchedules,
                        )
                        Box(Modifier.weight(1f)) {
                            WeekScheduleGrid(
                                state.week, state.today, onCourseClick,
                                displayOptions = displayOptions,
                                unfinishedTaskCounts = state.unfinishedTaskCounts,
                                currentTime = currentTime,
                                onWeekTitleClick = { showWeekStrip = !showWeekStrip },
                                onEmptySlotClick = onEmptySlotClick,
                                onPreviousWeek = onPreviousWeek, onNextWeek = onNextWeek,
                            )
                        }
                    }
                }
            }
            ScheduleExportSheet(
                isOpen = showExportSheet,
                activeWeek = state.week,
                today = state.today,
                displayOptions = displayOptions,
                onDismiss = { showExportSheet = false },
            )
            ScheduleOverrideSheet(
                isOpen = showOverrideSheet,
                semesterId = state.week.semester.id,
                overrides = state.overrides,
                today = state.today,
                onAddHolidayOff = { date, reason -> onAddHolidayOff(state.week.semester.id, date, reason) },
                onAddMakeupDay = { src, mapped, reason -> onAddMakeupDay(state.week.semester.id, src, mapped, reason) },
                onDeleteOverride = onDeleteOverride,
                onDismiss = { showOverrideSheet = false },
            )
        }
    }
    CourseDetailSheet(
        state = detailState,
        currentWeek = (state as? ScheduleUiState.Ready)?.week?.schedule?.week,
        onDismiss = onDismissDetail,
        onEditCourse = onEditCourse,
        onDeleteCourse = onDeleteCourse,
        onCopyCourse = onCopyCourse,
        onCreateTask = onCreateTask,
        onToggleTaskCompletion = onToggleTaskCompletion,
        onDeleteTask = onDeleteTask,
        onChangeCourseColor = onChangeCourseColor,
        onSaveCourseNote = onSaveCourseNote,
        onSingleWeekCancel = onSingleWeekCancel,
        onSingleWeekRelocate = onSingleWeekRelocate,
    )
    CourseFormSheet(
        formState = formState,
        onDismiss = onDismissForm,
        onSave = onSaveCourse,
        onCheckConflict = onCheckConflict,
    )
}

@Composable
internal fun MissingSemesterConfigNotice(modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(24.dp).testTag("schedule_missing_config_notice"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            stringResource(R.string.schedule_screen_002),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.schedule_screen_001),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}
@Composable
internal fun ScheduleStatusPage(
    title: String, description: String, tag: String,
    primaryLabel: String, primaryTag: String, onPrimary: () -> Unit,
    secondaryLabel: String, secondaryTag: String, onSecondary: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp).testTag(tag),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp),
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        ) {
            Column(
                Modifier.fillMaxWidth().padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                SettingsIconContainer(
                    iconRes = R.drawable.ic_schedule,
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    iconTint = MaterialTheme.colorScheme.onPrimaryContainer,
                )
                Text(
                    title,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                Text(
                    description,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = onPrimary,
                    modifier = Modifier.fillMaxWidth().testTag(primaryTag),
                    shape = RoundedCornerShape(16.dp),
                ) {
                    Text(primaryLabel, fontWeight = FontWeight.SemiBold)
                }
                OutlinedButton(
                    onClick = onSecondary,
                    modifier = Modifier.fillMaxWidth().testTag(secondaryTag),
                    shape = RoundedCornerShape(16.dp),
                ) {
                    Text(secondaryLabel, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

/** All seven days share the available width; horizontal drags change weeks synchronously with finger, vertical drags scroll sections. */
