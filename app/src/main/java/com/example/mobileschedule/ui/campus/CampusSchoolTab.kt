@file:OptIn(ExperimentalMaterial3Api::class)
package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusScheduleCourse
@Composable
internal fun SchoolScheduleTab(
    state: CampusSchedulesUiState,
    onTermSelected: (String) -> Unit,
    onCollegeSelected: (String) -> Unit,
    onGradeSelected: (String) -> Unit,
    onClassKeywordChange: (String) -> Unit,
    onClassSelected: (CampusClassArchiveItem) -> Unit,
    onCloseClass: () -> Unit,
    onWeekSelected: (Int?) -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("campus_school_list"),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            TermSelector(
                terms = state.terms,
                selectedTermKey = state.selectedTermKey,
                onTermSelected = onTermSelected,
                testTag = "campus_school_term",
            )
        }
        item {
            ClassFilterCard(
                state = state,
                onCollegeSelected = onCollegeSelected,
                onGradeSelected = onGradeSelected,
                onClassKeywordChange = onClassKeywordChange,
            )
        }
        val selected = state.selectedClass
        val classSchedule = state.classSchedule
        if (selected != null) {
            item {
                ClassDetailHeader(
                    item = selected,
                    onClose = onCloseClass,
                    termLabel = state.termLabel,
                )
            }
            when {
                state.classScheduleLoading -> item { LoadingBlock(stringResource(R.string.campus_school_tab_012)) }
                state.classScheduleError != null -> item { ErrorBlock(state.classScheduleError, null) }
                classSchedule != null -> {
                    item {
                        WeekFilterRow(
                            maxWeek = classSchedule.effectiveMaxWeek,
                            selectedWeek = state.selectedWeek,
                            onWeekSelected = onWeekSelected,
                            testTag = "campus_class_weeks",
                        )
                    }
                    if (classSchedule.summary.isNotBlank()) {
                        item { InfoLine(classSchedule.summary) }
                    }
                    val visible = state.visibleSchoolCourses
                    if (visible.isEmpty()) {
                        item { EmptyHint(stringResource(R.string.campus_school_tab_011)) }
                    } else {
                        val grouped = visible
                            .sortedWith(compareBy({ it.dayOfWeek }, { it.startSection }))
                            .groupBy { it.dayOfWeek }
                        grouped.toSortedMap().forEach { (day, courses) ->
                            item(key = "class_day_$day") {
                                DayHeader(day)
                            }
                            items(courses, key = { "class_course_${day}_${it.id}_${it.startSection}" }) { course ->
                                CampusCourseCard(course)
                            }
                        }
                    }
                }
            }
        } else {
            if (state.classesLoading) {
                item { LoadingBlock(stringResource(R.string.campus_school_tab_010)) }
            }
            if (state.classesError != null) {
                item { ErrorBlock(state.classesError, null) }
            }
            if (!state.classesLoading && state.classes.isEmpty() && state.classesError == null) {
                item { EmptyHint(state.classTotalHint.ifBlank { stringResource(R.string.campus_school_tab_009) }) }
            }
            items(state.classes, key = { it.key.ifBlank { it.classId + it.className } }) { item ->
                ClassResultRow(item = item, onSelect = { onClassSelected(item) })
            }
        }
    }
}

@Composable
internal fun ClassFilterCard(
    state: CampusSchedulesUiState,
    onCollegeSelected: (String) -> Unit,
    onGradeSelected: (String) -> Unit,
    onClassKeywordChange: (String) -> Unit,
) {
    SectionCard(tag = "campus_class_filters") {
        Text(stringResource(R.string.campus_school_tab_008), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            DropdownPicker(
                label = stringResource(R.string.campus_school_tab_007),
                value = state.selectedCollege,
                emptyLabel = stringResource(R.string.campus_school_tab_006),
                options = listOf("" to stringResource(R.string.campus_school_tab_006)) + state.colleges.map { it to it },
                onSelect = onCollegeSelected,
                modifier = Modifier.weight(1f).testTag("campus_class_college"),
            )
            DropdownPicker(
                label = stringResource(R.string.campus_school_tab_005),
                value = state.selectedGradeFilter,
                emptyLabel = stringResource(R.string.campus_school_tab_004),
                options = listOf("" to stringResource(R.string.campus_school_tab_004)) + state.grades.map { it to it },
                onSelect = onGradeSelected,
                modifier = Modifier.weight(1f).testTag("campus_class_grade"),
            )
        }
        OutlinedTextField(
            value = state.classKeyword,
            onValueChange = onClassKeywordChange,
            label = { Text(stringResource(R.string.campus_school_tab_003)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("campus_class_keyword"),
        )
        if (state.classTotalHint.isNotBlank()) {
            Text(
                state.classTotalHint,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun ClassResultRow(item: CampusClassArchiveItem, onSelect: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
        modifier = Modifier
            .fillMaxWidth()
            .testTag("campus_class_row")
            .clickable(onClick = onSelect),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(item.displayName, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                if (item.subtitle.isNotBlank()) {
                    Text(
                        item.subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = MaterialTheme.colorScheme.secondaryContainer,
            ) {
                Text(
                    "${item.courseCount} 门",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
        }
    }
}

@Composable
internal fun ClassDetailHeader(
    item: CampusClassArchiveItem,
    onClose: () -> Unit,
    termLabel: String,
) {
    SectionCard(tag = "campus_class_detail_header") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) {
                Text(item.displayName, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Text(
                    listOf(termLabel, item.subtitle).filter { it.isNotBlank() }.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            TextButton(onClick = onClose, modifier = Modifier.testTag("campus_class_back")) {
                Text(stringResource(R.string.campus_school_tab_002))
            }
        }
    }
}

@Composable
internal fun CampusCourseCard(course: CampusScheduleCourse) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_course_card"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(course.name.ifBlank { stringResource(R.string.campus_school_tab_001) }, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetaText(course.sectionLabel, primary = true)
                course.location?.takeIf { it.isNotBlank() }?.let { MetaText(it) }
            }
            course.teacher?.takeIf { it.isNotBlank() }?.let { MetaText("教师 $it") }
            MetaText(course.weekLabel)
        }
    }
}

// -------------------------------------------------------------------- 教室课表
