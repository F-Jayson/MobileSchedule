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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusListKeys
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
    val selected = state.selectedClass
    if (selected != null) {
        SchoolClassWeekGridView(
            state = state,
            item = selected,
            onCloseClass = onCloseClass,
            onWeekSelected = onWeekSelected,
        )
        return
    }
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
        if (state.classesLoading) {
            item { LoadingBlock(stringResource(R.string.campus_school_tab_010)) }
        }
        if (state.classesError != null) {
            item { ErrorBlock(state.classesError, null) }
        }
        if (!state.classesLoading && state.classes.isEmpty() && state.classesError == null) {
            item { EmptyHint(state.classTotalHint.ifBlank { stringResource(R.string.campus_school_tab_009) }) }
        }
        // key 必须全局唯一：服务端班级档案可能出现重复登记（key 相同），
        // 因此业务键一律追加下标，避免 Compose 抛 "Key ... was already used" 闪退。
        itemsIndexed(
            items = state.classes,
            key = { index, item -> CampusListKeys.unique(item.stableKey, index) },
        ) { _, item ->
            ClassResultRow(item = item, onSelect = { onClassSelected(item) })
        }
    }
}

/**
 * 班级详情：紧凑顶栏 + `Modifier.weight(1f)` 承载只读周课表网格。
 */
@Composable
private fun SchoolClassWeekGridView(
    state: CampusSchedulesUiState,
    item: CampusClassArchiveItem,
    onCloseClass: () -> Unit,
    onWeekSelected: (Int?) -> Unit,
) {
    var showWeekend by remember(item.key, item.classId) { mutableStateOf(false) }
    val schedule = state.classSchedule
    val gridItems = remember(schedule) { campusGridItemsFromClassSchedule(schedule?.courses.orEmpty()) }
    val maxWeek = remember(gridItems, schedule) {
        campusGridMaxWeek(gridItems, schedule?.effectiveMaxWeek ?: 0)
    }
    Column(
        Modifier.fillMaxSize().padding(horizontal = 12.dp).testTag("campus_class_detail"),
    ) {
        CompactDetailBar(
            title = item.displayName,
            subtitle = listOf(state.termLabel, item.subtitle).filter { it.isNotBlank() }.joinToString(" · "),
            onClose = onCloseClass,
            testTag = "campus_class_back",
        )
        when {
            state.classScheduleLoading -> LoadingBlock(stringResource(R.string.campus_school_tab_012))
            state.classScheduleError != null -> ErrorBlock(state.classScheduleError, null)
            else -> {
                CampusGridToolbar(
                    maxWeek = maxWeek,
                    selectedWeek = state.selectedWeek,
                    onWeekSelected = onWeekSelected,
                    showWeekend = showWeekend,
                    onShowWeekendChange = { showWeekend = it },
                    weekTestTag = "campus_class_weeks",
                    weekendTestTag = "campus_class_weekend",
                )
                if (!schedule?.summary.isNullOrBlank()) {
                    Text(
                        schedule!!.summary,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(vertical = 4.dp),
                    )
                }
                CampusWeekGrid(
                    items = gridItems,
                    modifier = Modifier.weight(1f).padding(top = 4.dp),
                    week = state.selectedWeek,
                    showWeekend = showWeekend,
                    resetKey = item.key.ifBlank { item.classId },
                    emptyText = stringResource(R.string.campus_school_tab_011),
                )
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

// -------------------------------------------------------------------- 教室课表
