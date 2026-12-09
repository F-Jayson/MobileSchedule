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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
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
                Text("预测目标学期", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                if (state.forecastTargets.isEmpty()) {
                    Text(
                        CampusSchedulesViewModel.PUBLISH_HINT,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    DropdownPicker(
                        label = "目标学期",
                        value = state.selectedTargetKey,
                        emptyLabel = "请选择目标学期",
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
                        label = "学院",
                        value = state.selectedCollegeName,
                        emptyLabel = "选择学院",
                        options = collegeChoices.map { it to it },
                        onSelect = onCollegeSelected,
                        modifier = Modifier.weight(1f).testTag("campus_forecast_college"),
                    )
                    DropdownPicker(
                        label = "专业",
                        value = state.selectedMajorName,
                        emptyLabel = "选择专业",
                        options = state.majorChoices.map { it to it },
                        onSelect = onMajorSelected,
                        modifier = Modifier.weight(1f).testTag("campus_forecast_major"),
                    )
                }
                DropdownPicker(
                    label = "我的年级",
                    value = if (state.selectedGrade > 0) state.selectedGrade.toString() else "",
                    emptyLabel = "选择年级",
                    options = state.gradeChoices.map { it.toString() to "大${it} / ${it} 年级" },
                    onSelect = { value -> value.toIntOrNull()?.let(onGradeSelected) },
                    modifier = Modifier.fillMaxWidth().testTag("campus_forecast_grade"),
                )
                Button(
                    onClick = onCompute,
                    enabled = state.canComputeForecast,
                    modifier = Modifier.fillMaxWidth().testTag("campus_forecast_compute"),
                ) {
                    Text(if (state.forecastLoading) "推算中…" else "推算前瞻课表")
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
                item { EmptyHint("没有推算到课程，可能是参考学期缺少该专业的课表数据") }
            } else {
                items(
                    result.courses,
                    key = { "${it.arrangement.name}_${it.arrangement.dayOfWeek}_${it.arrangement.startSection}" },
                ) { course ->
                    ForecastCourseCard(course)
                }
            }
        } else if (state.forecastComputed && !state.forecastLoading && state.forecastError == null) {
            item { EmptyHint("未获取到推算结果，请调整条件后重试") }
        }
    }
}

@Composable
internal fun ForecastSummaryCard(result: CampusForecastResult) {
    SectionCard(tag = "campus_forecast_summary") {
        Text(
            listOf(result.collegeName, result.majorName).filter { it.isNotBlank() }.joinToString(" · ")
                .ifBlank { "推算结果" },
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
                    course.arrangement.name.ifBlank { "未命名课程" },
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
