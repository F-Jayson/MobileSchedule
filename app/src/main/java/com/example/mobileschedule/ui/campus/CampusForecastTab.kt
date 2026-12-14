@file:OptIn(ExperimentalMaterial3Api::class)
package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusForecastCourse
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
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("campus_forecast_list"),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            SectionCard(tag = "campus_forecast_filters") {
                Text(stringResource(R.string.campus_forecast_tab_015), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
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
                    options = state.gradeChoices.map { it.toString() to "大${it} / ${it} 年级" },
                    onSelect = { value -> value.toIntOrNull()?.let(onGradeSelected) },
                    modifier = Modifier.fillMaxWidth().testTag("campus_forecast_grade"),
                )
                Button(
                    onClick = onCompute,
                    enabled = state.canComputeForecast,
                    modifier = Modifier.fillMaxWidth().testTag("campus_forecast_compute"),
                ) {
                    Text(if (state.forecastLoading) stringResource(R.string.campus_forecast_tab_006) else stringResource(R.string.campus_forecast_tab_005))
                }
            }
        }
        if (state.forecastLoading) {
            item { LinearProgressIndicator(Modifier.fillMaxWidth().testTag("campus_forecast_loading")) }
        }
        state.forecastError?.let { message ->
            item { ErrorBlock(message, null) }
        }
        val result = state.forecastResult
        if (result != null) {
            item { ForecastSummaryCard(result) }
            if (result.courses.isEmpty()) {
                item { EmptyHint(stringResource(R.string.campus_forecast_tab_004)) }
            } else {
                itemsIndexed(
                    result.courses,
                    key = { index, course -> "${course.listKey}#$index" },
                ) { _, course ->
                    ForecastCourseCard(course)
                }
            }
        } else if (state.forecastComputed && !state.forecastLoading && state.forecastError == null) {
            item { EmptyHint(stringResource(R.string.campus_forecast_tab_003)) }
        }
    }
}

@Composable
internal fun ForecastSummaryCard(result: CampusForecastResult) {
    SectionCard(tag = "campus_forecast_summary") {
        Text(
            listOf(result.collegeName, result.majorName).filter { it.isNotBlank() }.joinToString(" · ")
                .ifBlank { stringResource(R.string.campus_forecast_tab_002) },
            fontWeight = FontWeight.Bold,
        )
        Text(
            "目标年级 ${result.targetGrade} · 参考年级 ${result.referenceGrade} · ${result.matchModeLabel} · " +
                "参考班级 ${result.referenceClasses} 个",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (result.notice.isNotBlank()) {
            Text(
                result.notice,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text("共推算 ${result.courses.size} 门课程", style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
internal fun ForecastCourseCard(course: CampusForecastCourse) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_forecast_course"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    course.arrangement.name.ifBlank { stringResource(R.string.campus_forecast_tab_001) },
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Badge(
                    text = course.badgeLabel,
                    isPrimary = course.isCommonRequired,
                    testTag = "campus_forecast_badge_${if (course.isCommonRequired) "common" else "elective"}",
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetaText(course.arrangement.sectionLabel, primary = true)
                course.arrangement.location?.takeIf { it.isNotBlank() }?.let { MetaText(it) }
            }
            course.arrangement.teacher?.takeIf { it.isNotBlank() }?.let { MetaText("教师 $it") }
            MetaText(course.arrangement.weekLabel)
            MetaText(course.coverageLabel)
            if (course.sourceClassNames.isNotEmpty()) {
                Text(
                    "来源班级：${course.sourceClassNames.joinToString("、")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

// -------------------------------------------------------------------- 公共组件
