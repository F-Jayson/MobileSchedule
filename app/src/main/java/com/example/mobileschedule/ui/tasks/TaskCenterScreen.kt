package com.example.mobileschedule.ui.tasks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusListKeys
import com.example.mobileschedule.data.model.CampusTask
import com.example.mobileschedule.data.model.CourseTaskType
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class TaskCenterFilter(val label: String) {
    ALL("全部待办"),
    URGENT("紧急/逾期"),
    WEEK("7天内"),
    EXAM("考试"),
    COMPLETED("已完成"),
}

data class UnifiedTaskItem(
    val id: Long,
    val isCampusTask: Boolean,
    val title: String,
    val content: String?,
    val sourceLabel: String,
    val deadlineEpochMillis: Long,
    val type: CourseTaskType,
    val isCompleted: Boolean,
)

data class TaskCenterUiState(
    val activeSemesterId: Long? = null,
    val semesterName: String? = null,
    val items: List<UnifiedTaskItem> = emptyList(),
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class TaskCenterViewModel @Inject constructor(
    private val repository: ScheduleRepository,
) : ViewModel() {

    val uiState: StateFlow<TaskCenterUiState> = repository.observeActiveSemester()
        .flatMapLatest { semResult ->
            val semester = (semResult as? RepoResult.Ok)?.value
            if (semester == null) {
                flowOf(TaskCenterUiState())
            } else {
                val weekFlow = if (semester.config != null) {
                    repository.observeWeek(semester.id, 1)
                } else {
                    flowOf(RepoResult.Ok(null))
                }
                combine(
                    repository.observeTasksForActiveSemester(unfinishedOnly = false),
                    repository.observeCampusTasksForSemester(semester.id),
                    weekFlow,
                ) { courseTasksRes, campusTasksRes, weekRes ->
                    val nameMap = (weekRes as? RepoResult.Ok)?.value?.let { ws ->
                        ws.allArrangements.ifEmpty { ws.arrangements }.associate { it.id to it.name }
                    }.orEmpty()
                    val courseItems = (courseTasksRes as? RepoResult.Ok)?.value.orEmpty().map { t ->
                        UnifiedTaskItem(
                            id = t.id,
                            isCampusTask = false,
                            title = t.title,
                            content = t.content,
                            sourceLabel = nameMap[t.courseId] ?: "课程待办",
                            deadlineEpochMillis = t.deadlineEpochMillis,
                            type = t.type,
                            isCompleted = t.isCompleted,
                        )
                    }
                    val campusItems = (campusTasksRes as? RepoResult.Ok)?.value.orEmpty().map { t ->
                        UnifiedTaskItem(
                            id = t.id,
                            isCampusTask = true,
                            title = t.title,
                            content = t.content,
                            sourceLabel = "通用校园日程",
                            deadlineEpochMillis = t.deadlineEpochMillis,
                            type = t.type,
                            isCompleted = t.isCompleted,
                        )
                    }
                    TaskCenterUiState(
                        activeSemesterId = semester.id,
                        semesterName = semester.displayName,
                        items = (courseItems + campusItems).sortedWith(
                            compareBy<UnifiedTaskItem> { it.isCompleted }.thenBy { it.deadlineEpochMillis }
                        ),
                    )
                }
            }
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), TaskCenterUiState())

    fun addCampusTask(title: String, content: String?, daysFromNow: Int, type: CourseTaskType) {
        val semesterId = uiState.value.activeSemesterId ?: return
        val deadline = LocalDate.now().plusDays(daysFromNow.toLong())
            .atTime(23, 59)
            .atZone(ZoneId.systemDefault())
            .toInstant()
            .toEpochMilli()
        viewModelScope.launch {
            repository.createCampusTask(
                CampusTask(
                    semesterId = semesterId,
                    title = title.trim(),
                    content = content?.trim()?.takeIf(String::isNotEmpty),
                    deadlineEpochMillis = deadline,
                    type = type,
                )
            )
        }
    }

    fun toggleTask(item: UnifiedTaskItem, isCompleted: Boolean) {
        viewModelScope.launch {
            if (item.isCampusTask) {
                repository.updateCampusTaskCompletion(item.id, isCompleted)
            } else {
                repository.updateTaskCompletion(item.id, isCompleted)
            }
        }
    }

    fun deleteTask(item: UnifiedTaskItem) {
        viewModelScope.launch {
            if (item.isCampusTask) {
                repository.deleteCampusTask(item.id)
            } else {
                repository.deleteTask(item.id)
            }
        }
    }
}

@Composable
fun TaskCenterRoute(
    onBack: () -> Unit,
    viewModel: TaskCenterViewModel = hiltViewModel(),
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    TaskCenterScreen(
        state = state,
        onBack = onBack,
        onAddCampusTask = viewModel::addCampusTask,
        onToggleTask = viewModel::toggleTask,
        onDeleteTask = viewModel::deleteTask,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskCenterScreen(
    state: TaskCenterUiState,
    onBack: () -> Unit,
    onAddCampusTask: (title: String, content: String?, daysFromNow: Int, type: CourseTaskType) -> Unit = { _, _, _, _ -> },
    onToggleTask: (UnifiedTaskItem, Boolean) -> Unit = { _, _ -> },
    onDeleteTask: (UnifiedTaskItem) -> Unit = {},
) {
    var selectedFilter by remember { mutableStateOf(TaskCenterFilter.ALL) }
    var showAddDialog by remember { mutableStateOf(false) }

    val now = LocalDateTime.now()
    val filteredItems = remember(state.items, selectedFilter) {
        state.items.filter { item ->
            val deadline = Instant.ofEpochMilli(item.deadlineEpochMillis).atZone(ZoneId.systemDefault()).toLocalDateTime()
            val daysDiff = ChronoUnit.DAYS.between(now.toLocalDate(), deadline.toLocalDate())
            when (selectedFilter) {
                TaskCenterFilter.ALL -> !item.isCompleted
                TaskCenterFilter.URGENT -> !item.isCompleted && (deadline.isBefore(now) || daysDiff <= 1L)
                TaskCenterFilter.WEEK -> !item.isCompleted && daysDiff in 0L..7L
                TaskCenterFilter.EXAM -> !item.isCompleted && item.type == CourseTaskType.EXAM
                TaskCenterFilter.COMPLETED -> item.isCompleted
            }
        }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("task_center_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = {
                    Column {
                        Text(stringResource(R.string.task_center_screen_019), fontWeight = FontWeight.Bold)
                        state.semesterName?.let {
                            Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                },
                navigationIcon = { AppBackIconButton(onClick = onBack, testTag = "task_center_back") },
            )
        },
        floatingActionButton = {
            if (state.activeSemesterId != null) {
                FloatingActionButton(
                    onClick = { showAddDialog = true },
                    modifier = Modifier.testTag("task_center_add"),
                ) {
                    Icon(painter = painterResource(R.drawable.ic_add), contentDescription = stringResource(R.string.task_center_screen_018))
                }
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TaskCenterFilter.entries.forEach { filter ->
                    val selected = selectedFilter == filter
                    Surface(
                        onClick = { selectedFilter = filter },
                        shape = RoundedCornerShape(999.dp),
                        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                        modifier = Modifier.testTag("task_filter_${filter.name}"),
                    ) {
                        Text(
                            text = filter.label,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                }
            }

            if (filteredItems.isEmpty()) {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    modifier = Modifier.fillMaxWidth().padding(20.dp).testTag("task_center_empty"),
                ) {
                    Column(
                        Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(stringResource(R.string.task_center_screen_017), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text(
                            stringResource(R.string.task_center_screen_016),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 84.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // key 追加下标：个体任务与校园任务的 id 可能撞号，避免重复 key 崩溃。
                    itemsIndexed(
                        items = filteredItems,
                        key = { index, item -> CampusListKeys.unique("${item.isCampusTask}_${item.id}", index) },
                    ) { _, item ->
                        val deadline = Instant.ofEpochMilli(item.deadlineEpochMillis)
                            .atZone(ZoneId.systemDefault()).toLocalDateTime()
                        val isOverdue = !item.isCompleted && deadline.isBefore(now)
                        val dateText = deadline.format(DateTimeFormatter.ofPattern(stringResource(R.string.task_center_screen_015)))
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = MaterialTheme.colorScheme.surfaceContainerLow,
                            border = if (isOverdue) BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.55f))
                            else BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
                            modifier = Modifier.fillMaxWidth().testTag("unified_task_${item.isCampusTask}_${item.id}"),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = item.isCompleted,
                                    onCheckedChange = { onToggleTask(item, it) },
                                    modifier = Modifier.testTag("unified_task_check_${item.id}"),
                                )
                                Column(Modifier.weight(1f).padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(
                                        text = item.title,
                                        style = MaterialTheme.typography.bodyMedium.copy(
                                            textDecoration = if (item.isCompleted) TextDecoration.LineThrough else TextDecoration.None
                                        ),
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Surface(
                                            shape = RoundedCornerShape(6.dp),
                                            color = if (item.isCampusTask) MaterialTheme.colorScheme.tertiaryContainer
                                            else MaterialTheme.colorScheme.primaryContainer,
                                        ) {
                                            Text(
                                                text = item.sourceLabel,
                                                fontSize = 10.sp,
                                                fontWeight = FontWeight.Medium,
                                                color = if (item.isCampusTask) MaterialTheme.colorScheme.onTertiaryContainer
                                                else MaterialTheme.colorScheme.onPrimaryContainer,
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                            )
                                        }
                                        Text(
                                            text = if (isOverdue) "已逾期 · $dateText" else "$dateText 截止",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = if (isOverdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    if (!item.content.isNullOrBlank()) {
                                        Text(
                                            text = item.content,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                TextButton(onClick = { onDeleteTask(item) }) {
                                    Text(stringResource(R.string.task_center_screen_014), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAddDialog) {
        var title by remember { mutableStateOf("") }
        var content by remember { mutableStateOf("") }
        var daysFromNow by remember { mutableStateOf(3) }
        var taskType by remember { mutableStateOf(CourseTaskType.CUSTOM) }
        AlertDialog(
            onDismissRequest = { showAddDialog = false },
            shape = RoundedCornerShape(24.dp),
            title = { Text(stringResource(R.string.task_center_screen_013), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it.take(50) },
                        label = { Text(stringResource(R.string.task_center_screen_012)) },
                        placeholder = { Text(stringResource(R.string.task_center_screen_011)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("campus_task_title_input"),
                    )
                    OutlinedTextField(
                        value = content,
                        onValueChange = { content = it.take(120) },
                        label = { Text(stringResource(R.string.task_center_screen_010)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(
                            CourseTaskType.EXAM to stringResource(R.string.task_center_screen_009),
                            CourseTaskType.HOMEWORK to stringResource(R.string.task_center_screen_008),
                            CourseTaskType.CUSTOM to stringResource(R.string.task_center_screen_007),
                        ).forEach { (type, label) ->
                            val selected = taskType == type
                            Surface(
                                onClick = { taskType = type },
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) MaterialTheme.colorScheme.primaryContainer
                                else MaterialTheme.colorScheme.surfaceContainerHigh,
                            ) {
                                Text(label, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp), style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(0 to stringResource(R.string.task_center_screen_006), 1 to stringResource(R.string.task_center_screen_005), 3 to stringResource(R.string.task_center_screen_004), 7 to stringResource(R.string.task_center_screen_003)).forEach { (d, label) ->
                            val selected = daysFromNow == d
                            Surface(
                                onClick = { daysFromNow = d },
                                shape = RoundedCornerShape(10.dp),
                                color = if (selected) MaterialTheme.colorScheme.secondaryContainer
                                else MaterialTheme.colorScheme.surfaceContainerHigh,
                            ) {
                                Text(label, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp), style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (title.isNotBlank()) {
                            onAddCampusTask(title, content, daysFromNow, taskType)
                            showAddDialog = false
                        }
                    },
                    enabled = title.isNotBlank(),
                    modifier = Modifier.testTag("campus_task_save"),
                ) {
                    Text(stringResource(R.string.task_center_screen_002))
                }
            },
            dismissButton = {
                TextButton(onClick = { showAddDialog = false }) { Text(stringResource(R.string.task_center_screen_001)) }
            },
            modifier = Modifier.testTag("campus_task_dialog"),
        )
    }
}
