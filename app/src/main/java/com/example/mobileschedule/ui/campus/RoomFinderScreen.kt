package com.example.mobileschedule.ui.campus

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.WindowInsets
import com.example.mobileschedule.data.campus.CampusQueryResult
import com.example.mobileschedule.data.campus.RoomAvailability
import com.example.mobileschedule.data.campus.RoomQueryHit
import com.example.mobileschedule.data.campus.confirmedSectionClock
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar

fun roomFinderRoute(week: Int?, dayOfWeek: Int?, sections: List<Int>, auto: Boolean): String {
    val sectionText = sections.joinToString(",")
    return "campus/rooms?week=${week ?: ""}&day=${dayOfWeek ?: ""}&sections=$sectionText&auto=${if (auto) "1" else "0"}"
}

@Composable
fun RoomFinderRoute(
    onBack: () -> Unit,
    viewModel: RoomFinderViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) viewModel.import(context, uri)
    }
    RoomFinderScreen(
        state = state,
        onBack = onBack,
        onImport = { picker.launch(arrayOf("application/json", "application/octet-stream", "*/*")) },
        onCampus = viewModel::selectCampus,
        onBuilding = viewModel::selectBuilding,
        onToggleCategory = viewModel::toggleCategory,
        onWeek = viewModel::updateWeek,
        onDay = viewModel::updateDay,
        onSectionStart = viewModel::updateSectionStart,
        onSectionEnd = viewModel::updateSectionEnd,
        onQuery = viewModel::query,
        onToggleDiagnostics = viewModel::toggleDiagnostics,
        onToggleOccupied = viewModel::toggleOccupied,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RoomFinderScreen(
    state: RoomFinderUiState,
    onBack: () -> Unit,
    onImport: () -> Unit,
    onCampus: (String) -> Unit,
    onBuilding: (String) -> Unit,
    onToggleCategory: (String) -> Unit,
    onWeek: (String) -> Unit,
    onDay: (Int) -> Unit,
    onSectionStart: (String) -> Unit,
    onSectionEnd: (String) -> Unit,
    onQuery: () -> Unit,
    onToggleDiagnostics: () -> Unit,
    onToggleOccupied: () -> Unit,
) {
    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("room_finder_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text("找自习教室", fontWeight = FontWeight.Bold) },
                navigationIcon = { AppBackIconButton(onClick = onBack, testTag = "room_finder_back") },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding).testTag("room_finder_list"),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                IntroCard(state, onImport, onToggleDiagnostics)
            }
            if (state.status == RoomFinderStatus.Ready) {
                item {
                    FilterCard(
                        state = state,
                        onCampus = onCampus,
                        onBuilding = onBuilding,
                        onToggleCategory = onToggleCategory,
                        onWeek = onWeek,
                        onDay = onDay,
                        onSectionStart = onSectionStart,
                        onSectionEnd = onSectionEnd,
                        onQuery = onQuery,
                    )
                }
            }
            state.prompt?.let { message ->
                item { NoticeCard(message, "room_finder_prompt") }
            }
            state.scopeNote?.let { message ->
                item { NoticeCard(message, "room_finder_scope") }
            }
            state.result?.let { result ->
                item { ResultSummary(result, state.showOccupied, onToggleOccupied) }
                val visible = result.matched.filter {
                    state.showOccupied || it.availability == RoomAvailability.FREE_IN_SNAPSHOT
                }
                items(visible, key = { "${it.availability}-${it.room.id}" }) { hit ->
                    RoomResultCard(hit, state)
                }
            }
        }
    }
}

@Composable
private fun IntroCard(
    state: RoomFinderUiState,
    onImport: () -> Unit,
    onToggleDiagnostics: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when (state.status) {
                RoomFinderStatus.Loading -> {
                    CircularProgressIndicator(modifier = Modifier.testTag("room_finder_loading"))
                }
                RoomFinderStatus.Empty -> {
                    Text("还没有校园快照", fontWeight = FontWeight.Bold)
                    Text(
                        "用系统文件选择器导入经校验的本地快照。快照只保存场地、时间和覆盖信息，个人课表仍留在原来的位置。",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                RoomFinderStatus.Damaged -> {
                    Text("当前快照已损坏", fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error)
                    Text("重新导入一份校验通过的快照后即可查询。导入失败时不会覆盖仍可使用的版本。")
                }
                RoomFinderStatus.Ready -> {
                    Text(state.snapshotLabel.orEmpty(), fontWeight = FontWeight.Bold, modifier = Modifier.testTag("room_finder_snapshot"))
                    Text(
                        "快照 ${state.digestPrefix.orEmpty()} · ${state.importedAt.orEmpty()}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (state.verifiedWeekLabel.isNotBlank()) {
                        Text(state.verifiedWeekLabel, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            state.importMessage?.let {
                Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.testTag("room_finder_import_message"))
            }
            if (state.importing) {
                CircularProgressIndicator()
            }
            Button(onClick = onImport, modifier = Modifier.testTag("room_finder_import")) {
                Text(if (state.status == RoomFinderStatus.Ready) "更换快照" else "导入校园快照")
            }
            if (state.diagnostics != null) {
                TextButton(onClick = onToggleDiagnostics, modifier = Modifier.testTag("room_finder_diagnostics_toggle")) {
                    Text(if (state.showDiagnostics) "收起数据说明" else "数据说明")
                }
                if (state.showDiagnostics) DiagnosticsBlock(state)
            }
        }
    }
}

@Composable
private fun DiagnosticsBlock(state: RoomFinderUiState) {
    val diagnostics = state.diagnostics ?: return
    Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.testTag("room_finder_diagnostics")) {
        Text("班级目录 ${diagnostics.classDirectoryCount} 条，唯一键 ${diagnostics.uniqueDirectoryKeys} 个。")
        Text("课表 ${diagnostics.timetableCount} 条，其中 ${diagnostics.timetablesWithCourses} 条有课程，${diagnostics.timetablesWithoutCourses} 条未返回。")
        Text(diagnostics.emptyTimetableImpact)
        Text("课程安排 ${diagnostics.courseRows} 条，标准化后占用格 ${diagnostics.normalizedCellCount} 个。")
        Text("按原字符串比较，课表和占用索引各有 ${diagnostics.rawCellsOnlyInTimetable}、${diagnostics.rawCellsOnlyInUsage} 个格子只出现在一侧。")
        Text(
            "地点 ${diagnostics.placeCombinations} 个：唯一命中 ${diagnostics.uniquePlaceMatches}，歧义 ${diagnostics.ambiguousPlaces.size}，未命中 ${diagnostics.unmatchedPlaces.size}。",
        )
        diagnostics.ambiguousPlaces.forEach { place ->
            Text("${place.campus} ${place.place}：${place.detail}")
        }
        diagnostics.unmatchedPlaces.forEach { place ->
            Text("${place.campus} ${place.place}：${place.detail}")
        }
        diagnostics.normalizationAssists.forEach { place ->
            Text("${place.campus} ${place.place}：${place.detail}")
        }
        if (diagnostics.duplicateKeys.isNotEmpty()) {
            Text("重复课表键 ${diagnostics.duplicateKeys.size} 组，待核验记录 ${diagnostics.recordsAwaitingClassVerification} 条。")
        }
        Text(diagnostics.calendarNote)
    }
}

@Composable
private fun FilterCard(
    state: RoomFinderUiState,
    onCampus: (String) -> Unit,
    onBuilding: (String) -> Unit,
    onToggleCategory: (String) -> Unit,
    onWeek: (String) -> Unit,
    onDay: (Int) -> Unit,
    onSectionStart: (String) -> Unit,
    onSectionEnd: (String) -> Unit,
    onQuery: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().testTag("room_finder_filters"),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("查询条件", fontWeight = FontWeight.Bold)
            ChoiceRow(state.campuses, state.selectedCampus, onCampus, "room_finder_campus")
            BuildingMenu(state.buildings, state.selectedBuilding, onBuilding)
            ChoiceRow(state.categoryChoices, null, onToggleCategory, "room_finder_category", state.selectedCategories)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = state.week,
                    onValueChange = onWeek,
                    label = { Text("教学周") },
                    modifier = Modifier.weight(1f).testTag("room_finder_week"),
                    singleLine = true,
                )
                OutlinedTextField(
                    value = state.sectionStart,
                    onValueChange = onSectionStart,
                    label = { Text("开始节") },
                    modifier = Modifier.weight(1f).testTag("room_finder_section_start"),
                    singleLine = true,
                )
                OutlinedTextField(
                    value = state.sectionEnd,
                    onValueChange = onSectionEnd,
                    label = { Text("结束节") },
                    modifier = Modifier.weight(1f).testTag("room_finder_section_end"),
                    singleLine = true,
                )
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(1 to "周一", 2 to "周二", 3 to "周三", 4 to "周四", 5 to "周五", 6 to "周六", 7 to "周日").forEach { (day, label) ->
                    FilterChip(
                        selected = state.dayOfWeek == day,
                        onClick = { onDay(day) },
                        label = { Text(label) },
                        modifier = Modifier.testTag("room_finder_day_$day"),
                    )
                }
            }
            Button(onClick = onQuery, modifier = Modifier.fillMaxWidth().testTag("room_finder_query")) {
                Text("查询")
            }
        }
    }
}

@Composable
private fun ChoiceRow(
    choices: List<String>,
    selected: String?,
    onSelect: (String) -> Unit,
    tag: String,
    selectedMany: Set<String>? = null,
) {
    Row(Modifier.horizontalScroll(rememberScrollState()).testTag(tag), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        choices.forEach { choice ->
            val isSelected = selectedMany?.contains(choice) ?: (choice == selected)
            FilterChip(selected = isSelected, onClick = { onSelect(choice) }, label = { Text(choice) })
        }
    }
}

@Composable
private fun BuildingMenu(buildings: List<String>, selected: String, onSelect: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    OutlinedButton(onClick = { expanded = true }, modifier = Modifier.testTag("room_finder_building")) {
        Text(if (selected.isBlank()) "全部教学楼" else selected)
    }
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        DropdownMenuItem(text = { Text("全部教学楼") }, onClick = {
            expanded = false
            onSelect("")
        })
        buildings.forEach { building ->
            DropdownMenuItem(text = { Text(building) }, onClick = {
                expanded = false
                onSelect(building)
            })
        }
    }
}

@Composable
private fun NoticeCard(message: String, tag: String) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.65f),
        modifier = Modifier.fillMaxWidth().testTag(tag),
    ) {
        Text(message, modifier = Modifier.padding(14.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun ResultSummary(
    result: CampusQueryResult,
    showOccupied: Boolean,
    onToggleOccupied: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.testTag("room_finder_result")) {
        Text(
            "未见排课 ${result.freeCount} 间",
            fontWeight = FontWeight.Bold,
            modifier = Modifier.testTag("room_finder_free_count"),
        )
        TextButton(onClick = onToggleOccupied) {
            Text(if (showOccupied) "隐藏有排课的 ${result.occupiedCount} 间" else "另有 ${result.occupiedCount} 间在所选节次有排课")
        }
        Text(
            "数据不足 ${result.insufficient.size} 间",
            modifier = Modifier.testTag("room_finder_insufficient"),
        )
        result.insufficientReasonCounts.forEach { (reason, count) ->
            Text("$reason：$count 间", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        result.scopeNote?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable
private fun RoomResultCard(hit: RoomQueryHit, state: RoomFinderUiState) {
    val sections = if (hit.availability == RoomAvailability.OCCUPIED) hit.occupiedSections else hit.clearSections
    val status = if (hit.availability == RoomAvailability.OCCUPIED) "有排课" else "快照未见排课"
    val clock = confirmedSectionClock(state.sectionTimes, sections, state.timesConfirmed)
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f)),
        modifier = Modifier.fillMaxWidth().testTag("room_finder_card"),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(hit.room.name, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                val colors = MaterialTheme.colorScheme
                val occupied = hit.availability == RoomAvailability.OCCUPIED
                Surface(
                    shape = MaterialTheme.shapes.small,
                    color = if (occupied) colors.surfaceContainerHighest else colors.primaryContainer,
                    contentColor = if (occupied) colors.onSurface else colors.onPrimaryContainer,
                ) {
                    Text(
                        status,
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }
            Text(
                "${hit.room.campus} · ${hit.room.building} · ${hit.room.category}",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(sectionLabel(sections), style = MaterialTheme.typography.titleSmall)
            if (clock != null) Text(clock, style = MaterialTheme.typography.bodySmall)
            hit.room.capacity?.let { Text("登记容量 $it", style = MaterialTheme.typography.bodySmall) }
            Text(
                "${state.snapshotLabel.orEmpty()} · 快照 ${state.digestPrefix.orEmpty()}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun sectionLabel(sections: List<Int>): String {
    if (sections.isEmpty()) return "所选节次"
    val sorted = sections.sorted()
    val contiguous = sorted == (sorted.first()..sorted.last()).toList()
    return when {
        sorted.size == 1 -> "第${sorted.first()}节"
        contiguous -> "第${sorted.first()}–${sorted.last()}节"
        else -> sorted.joinToString("、") { "第${it}节" }
    }
}
