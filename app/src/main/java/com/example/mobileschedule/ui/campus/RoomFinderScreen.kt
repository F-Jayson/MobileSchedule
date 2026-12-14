package com.example.mobileschedule.ui.campus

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
import androidx.compose.foundation.lazy.itemsIndexed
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.WindowInsets
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusListKeys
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
    RoomFinderScreen(
        state = state,
        onBack = onBack,
        onSync = { viewModel.syncFromCloud(manual = true) },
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
    onSync: () -> Unit,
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
                title = { Text(stringResource(R.string.room_finder_025), fontWeight = FontWeight.Bold) },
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
                IntroCard(state, onSync, onToggleDiagnostics)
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
                // 同一间教室在快照里可能命中多次（多节占用展开），key 追加下标保证唯一。
                itemsIndexed(
                    items = visible,
                    key = { index, hit -> CampusListKeys.unique("${hit.availability}-${hit.room.id}", index) },
                ) { _, hit ->
                    RoomResultCard(hit, state)
                }
            }
        }
    }
}

@Composable
private fun IntroCard(
    state: RoomFinderUiState,
    onSync: () -> Unit,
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
                    Text(stringResource(R.string.room_finder_024), fontWeight = FontWeight.Bold)
                    Text(
                        stringResource(R.string.room_finder_023) +
                            stringResource(R.string.room_finder_022),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                RoomFinderStatus.Damaged -> {
                    Text(stringResource(R.string.room_finder_021), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.error)
                    Text(stringResource(R.string.room_finder_020))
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
            state.syncMessage?.let {
                Text(it, color = MaterialTheme.colorScheme.primary, modifier = Modifier.testTag("room_finder_sync_message"))
            }
            if (state.syncing) {
                CircularProgressIndicator(modifier = Modifier.testTag("room_finder_syncing"))
            }
            Button(
                onClick = onSync,
                enabled = !state.syncing,
                modifier = Modifier.testTag("room_finder_sync"),
            ) {
                Text(if (state.status == RoomFinderStatus.Ready) stringResource(R.string.room_finder_019) else stringResource(R.string.room_finder_018))
            }
            if (state.diagnostics != null) {
                TextButton(onClick = onToggleDiagnostics, modifier = Modifier.testTag("room_finder_diagnostics_toggle")) {
                    Text(if (state.showDiagnostics) stringResource(R.string.room_finder_017) else stringResource(R.string.room_finder_016))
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
            Text(stringResource(R.string.room_finder_015), fontWeight = FontWeight.Bold)
            ChoiceRow(state.campuses, state.selectedCampus, onCampus, "room_finder_campus")
            BuildingMenu(state.buildings, state.selectedBuilding, onBuilding)
            ChoiceRow(state.categoryChoices, null, onToggleCategory, "room_finder_category", state.selectedCategories)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = state.week,
                    onValueChange = onWeek,
                    label = { Text(stringResource(R.string.room_finder_014)) },
                    modifier = Modifier.weight(1f).testTag("room_finder_week"),
                    singleLine = true,
                )
                OutlinedTextField(
                    value = state.sectionStart,
                    onValueChange = onSectionStart,
                    label = { Text(stringResource(R.string.room_finder_013)) },
                    modifier = Modifier.weight(1f).testTag("room_finder_section_start"),
                    singleLine = true,
                )
                OutlinedTextField(
                    value = state.sectionEnd,
                    onValueChange = onSectionEnd,
                    label = { Text(stringResource(R.string.room_finder_012)) },
                    modifier = Modifier.weight(1f).testTag("room_finder_section_end"),
                    singleLine = true,
                )
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(1 to stringResource(R.string.room_finder_011), 2 to stringResource(R.string.room_finder_010), 3 to stringResource(R.string.room_finder_009), 4 to stringResource(R.string.room_finder_008), 5 to stringResource(R.string.room_finder_007), 6 to stringResource(R.string.room_finder_006), 7 to stringResource(R.string.room_finder_005)).forEach { (day, label) ->
                    FilterChip(
                        selected = state.dayOfWeek == day,
                        onClick = { onDay(day) },
                        label = { Text(label) },
                        modifier = Modifier.testTag("room_finder_day_$day"),
                    )
                }
            }
            Button(onClick = onQuery, modifier = Modifier.fillMaxWidth().testTag("room_finder_query")) {
                Text(stringResource(R.string.room_finder_004))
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
        Text(if (selected.isBlank()) stringResource(R.string.room_finder_003) else selected)
    }
    DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
        DropdownMenuItem(text = { Text(stringResource(R.string.room_finder_003)) }, onClick = {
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
    val status = if (hit.availability == RoomAvailability.OCCUPIED) stringResource(R.string.room_finder_002) else stringResource(R.string.room_finder_001)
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
