@file:OptIn(ExperimentalMaterial3Api::class)
package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusForecastResult

@Composable
internal fun ForecastTab(
    state: CampusSchedulesUiState,
    onTargetSelected: (String) -> Unit,
    onCollegeSelected: (String) -> Unit,
    onMajorSelected: (String) -> Unit,
    onGradeSelected: (Int) -> Unit,
    onCompute: () -> Unit,
) {
    // 推算出结果后默认折叠筛选面板，把可视面积让给周课表网格。
    val result = state.forecastResult
    var filtersExpanded by remember { mutableStateOf(true) }
    // 每次拿到新结果时自动折叠一次；用户之后的手动展开不会被反复覆盖。
    LaunchedEffect(result) {
        if (result != null) filtersExpanded = false
    }
    var selectedWeek by remember(result) { mutableStateOf<Int?>(null) }
    var showWeekend by remember(result) { mutableStateOf(false) }
    var commonOnly by remember(result) { mutableStateOf(false) }

    val allGridItems = remember(result) { campusGridItemsFromForecast(result?.courses.orEmpty()) }
    val gridItems = remember(allGridItems, commonOnly) {
        if (commonOnly) allGridItems.filter { it.badgeText == CAMPUS_COMMON_BADGE } else allGridItems
    }
    val maxWeek = remember(allGridItems) { campusGridMaxWeek(allGridItems) }

    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp).testTag("campus_forecast_page")) {
        ForecastFilterPanel(
            state = state,
            expanded = filtersExpanded,
            onToggleExpanded = { filtersExpanded = !filtersExpanded },
            onTargetSelected = onTargetSelected,
            onCollegeSelected = onCollegeSelected,
            onMajorSelected = onMajorSelected,
            onGradeSelected = onGradeSelected,
            onCompute = onCompute,
        )
        if (state.forecastLoading) {
            LinearProgressIndicator(
                Modifier.fillMaxWidth().padding(top = 4.dp).testTag("campus_forecast_loading"),
            )
        }
        state.forecastError?.let { message ->
            Spacer(Modifier.height(6.dp))
            ErrorBlock(message, null)
        }
        when {
            result == null && !state.forecastComputed -> {
                Spacer(Modifier.height(12.dp))
                EmptyHint("选择目标学期、专业与年级后点击「推算前瞻课表」")
            }
            result == null -> {
                Spacer(Modifier.height(12.dp))
                EmptyHint(stringResource(R.string.campus_forecast_tab_003))
            }
            else -> {
                CampusGridToolbar(
                    maxWeek = maxWeek,
                    selectedWeek = selectedWeek,
                    onWeekSelected = { selectedWeek = it },
                    showWeekend = showWeekend,
                    onShowWeekendChange = { showWeekend = it },
                    weekTestTag = "campus_forecast_weeks",
                    weekendTestTag = "campus_forecast_weekend",
                    extraChips = {
                        CampusGridFilterChip(
                            selected = commonOnly,
                            label = "仅看多班共修",
                            onClick = { commonOnly = !commonOnly },
                            modifier = Modifier.testTag("campus_forecast_common_only"),
                        )
                    },
                )
                ForecastResultSummaryLine(result = result, filteredCount = gridItems.size)
                CampusWeekGrid(
                    items = gridItems,
                    modifier = Modifier.weight(1f).padding(top = 4.dp),
                    week = selectedWeek,
                    showWeekend = showWeekend,
                    resetKey = result,
                    emptyText = if (commonOnly && allGridItems.isNotEmpty()) {
                        "当前筛选下没有多班共修课程"
                    } else {
                        stringResource(R.string.campus_forecast_tab_004)
                    },
                )
            }
        }
    }
}

@Composable
private fun ForecastFilterPanel(
    state: CampusSchedulesUiState,
    expanded: Boolean,
    onToggleExpanded: () -> Unit,
    onTargetSelected: (String) -> Unit,
    onCollegeSelected: (String) -> Unit,
    onMajorSelected: (String) -> Unit,
    onGradeSelected: (Int) -> Unit,
    onCompute: () -> Unit,
) {
    Spacer(Modifier.height(8.dp))
    if (!expanded) {
        val summary = listOfNotNull(
            state.selectedTarget?.displayLabel?.takeIf { it.isNotBlank() },
            state.selectedMajorName.takeIf { it.isNotBlank() },
            state.selectedGrade.takeIf { it > 0 }?.let { "${it}级" },
        ).joinToString(" · ").ifBlank { "未选择筛选条件" }
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("campus_forecast_summary_bar")
                .clickable(onClick = onToggleExpanded),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    summary,
                    Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "展开筛选",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.testTag("campus_forecast_expand"),
                )
            }
        }
        return
    }
    SectionCard(tag = "campus_forecast_filters") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                stringResource(R.string.campus_forecast_tab_015),
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleSmall,
            )
            Spacer(Modifier.weight(1f))
            if (state.forecastResult != null) {
                TextButton(onClick = onToggleExpanded, modifier = Modifier.testTag("campus_forecast_collapse")) {
                    Text("收起", style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        if (state.forecastTargets.isEmpty()) {
            Text(
                CampusSchedulesViewModel.PUBLISH_HINT,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            DropdownPicker(
                label = stringResource(R.string.campus_forecast_tab_014),
                value = state.selectedTargetKey,
                emptyLabel = stringResource(R.string.campus_forecast_tab_013),
                options = state.forecastTargets.map { it.targetTermKey to it.displayLabel },
                onSelect = onTargetSelected,
                modifier = Modifier.fillMaxWidth().testTag("campus_forecast_target"),
            )
            state.selectedTarget?.let { target ->
                Text(
                    "${target.reuseNote}（年级差 ${target.defaultGradeDelta}）",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            val collegeChoices = state.forecastOptions.map { it.collegeName }.filter { it.isNotBlank() }.distinct()
            DropdownPicker(
                label = stringResource(R.string.campus_forecast_tab_012),
                value = state.selectedCollegeName,
                emptyLabel = stringResource(R.string.campus_forecast_tab_011),
                options = collegeChoices.map { it to it },
                onSelect = onCollegeSelected,
                modifier = Modifier.weight(1f).testTag("campus_forecast_college"),
            )
            DropdownPicker(
                label = stringResource(R.string.campus_forecast_tab_010),
                value = state.selectedMajorName,
                emptyLabel = stringResource(R.string.campus_forecast_tab_009),
                options = state.majorChoices.map { it to it },
                onSelect = onMajorSelected,
                modifier = Modifier.weight(1f).testTag("campus_forecast_major"),
            )
        }
        DropdownPicker(
            label = stringResource(R.string.campus_forecast_tab_008),
            value = if (state.selectedGrade > 0) state.selectedGrade.toString() else "",
            emptyLabel = stringResource(R.string.campus_forecast_tab_007),
            options = state.gradeChoices.map { it.toString() to forecastGradeLabel(it) },
            onSelect = { value -> value.toIntOrNull()?.let(onGradeSelected) },
            modifier = Modifier.fillMaxWidth().testTag("campus_forecast_grade"),
        )
        Button(
            onClick = onCompute,
            enabled = state.canComputeForecast,
            modifier = Modifier.fillMaxWidth().testTag("campus_forecast_compute"),
        ) {
            Text(
                if (state.forecastLoading) {
                    stringResource(R.string.campus_forecast_tab_006)
                } else {
                    stringResource(R.string.campus_forecast_tab_005)
                },
            )
        }
    }
}

/**
 * 年级选项的展示文案。
 *
 * 服务端下发的年级既可能是 1..6 这样的「大几」序号，也可能是 `2024` 这类四位入学年份；
 * 旧写法 `"大${it} / ${it} 年级"` 会把年份渲染成「大2024 / 2024 年级」，
 * 因此这里按取值范围区分：1..6 保留「大N / N 年级」，其余（年份）统一显示「YYYY 级」，
 * 与结果摘要行的「目标2024级」保持一致。
 */
internal fun forecastGradeLabel(grade: Int): String =
    if (grade in 1..6) "大$grade / $grade 年级" else "$grade 级"

@Composable
private fun ForecastResultSummaryLine(
    result: CampusForecastResult,
    filteredCount: Int,
) {
    val head = listOf(result.collegeName, result.majorName)
        .filter { it.isNotBlank() }
        .joinToString(" · ")
        .ifBlank { stringResource(R.string.campus_forecast_tab_002) }
    val countLabel = if (filteredCount != result.courses.size) {
        "显示 $filteredCount / ${result.courses.size} 门"
    } else {
        "共 ${result.courses.size} 门"
    }
    Text(
        "$head · 目标${result.targetGrade}级（参考${result.referenceGrade}级/${result.referenceClasses}班）· $countLabel",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.padding(top = 4.dp).testTag("campus_forecast_summary"),
    )
}
