@file:OptIn(ExperimentalMaterial3Api::class)

package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusForecastCourse
import com.example.mobileschedule.data.campus.CampusForecastResult
import com.example.mobileschedule.data.campus.CampusRoomSlot
import com.example.mobileschedule.data.campus.CampusRoomSummary
import com.example.mobileschedule.data.campus.CampusScheduleCourse
import com.example.mobileschedule.data.campus.CampusTermInfo
import com.example.mobileschedule.data.campus.CampusWeekFormatter
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar

/** 校园课表页面的导航路由（`tab` 支持 `school` / `room` / `forecast`）。 */
fun campusSchedulesRoute(tab: String = "school"): String {
    val normalized = CampusSchedulesTab.fromRoute(tab).routeValue
    return "campus/schedules?tab=$normalized"
}

@Composable
fun CampusSchedulesRoute(
    onBack: () -> Unit,
    viewModel: CampusSchedulesViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    CampusSchedulesScreen(
        state = state,
        onBack = onBack,
        onRefresh = viewModel::refresh,
        onTabSelected = viewModel::selectTab,
        onTermSelected = viewModel::selectTerm,
        onCollegeSelected = viewModel::selectCollege,
        onGradeSelected = viewModel::selectGrade,
        onClassKeywordChange = viewModel::updateClassKeyword,
        onClassSelected = viewModel::openClass,
        onCloseClass = viewModel::closeClass,
        onWeekSelected = viewModel::selectWeek,
        onCampusSelected = viewModel::selectCampus,
        onBuildingSelected = viewModel::selectBuilding,
        onRoomKeywordChange = viewModel::updateRoomKeyword,
        onRoomSelected = viewModel::openRoom,
        onCloseRoom = viewModel::closeRoom,
        onRoomWeekSelected = viewModel::selectRoomWeek,
        onForecastTargetSelected = viewModel::selectForecastTarget,
        onForecastCollegeSelected = viewModel::selectForecastCollege,
        onForecastMajorSelected = viewModel::selectForecastMajor,
        onForecastGradeSelected = viewModel::selectForecastGrade,
        onComputeForecast = viewModel::computeForecast,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CampusSchedulesScreen(
    state: CampusSchedulesUiState,
    onBack: () -> Unit = {},
    onRefresh: () -> Unit = {},
    onTabSelected: (CampusSchedulesTab) -> Unit = {},
    onTermSelected: (String) -> Unit = {},
    onCollegeSelected: (String) -> Unit = {},
    onGradeSelected: (String) -> Unit = {},
    onClassKeywordChange: (String) -> Unit = {},
    onClassSelected: (CampusClassArchiveItem) -> Unit = {},
    onCloseClass: () -> Unit = {},
    onWeekSelected: (Int?) -> Unit = {},
    onCampusSelected: (String) -> Unit = {},
    onBuildingSelected: (String) -> Unit = {},
    onRoomKeywordChange: (String) -> Unit = {},
    onRoomSelected: (CampusRoomSummary) -> Unit = {},
    onCloseRoom: () -> Unit = {},
    onRoomWeekSelected: (Int?) -> Unit = {},
    onForecastTargetSelected: (String) -> Unit = {},
    onForecastCollegeSelected: (String) -> Unit = {},
    onForecastMajorSelected: (String) -> Unit = {},
    onForecastGradeSelected: (Int) -> Unit = {},
    onComputeForecast: () -> Unit = {},
) {
    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("campus_schedules_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text("校园课表", fontWeight = FontWeight.Bold) },
                navigationIcon = { AppBackIconButton(onClick = onBack, testTag = "campus_schedules_back") },
                actions = {
                    IconButton(
                        onClick = onRefresh,
                        modifier = Modifier.testTag("campus_schedules_refresh"),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_refresh),
                            contentDescription = "刷新校园课表",
                            modifier = Modifier.size(20.dp),
                        )
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            CampusTabRow(selected = state.tab, onSelect = onTabSelected)
            Box(Modifier.fillMaxSize()) {
                when {
                    state.termsLoading && state.terms.isEmpty() -> LoadingBlock("正在读取管理员已发布的学期…")
                    state.terms.isEmpty() -> PublishHintBlock(state = state, onRefresh = onRefresh)
                    else -> when (state.tab) {
                        CampusSchedulesTab.SCHOOL -> SchoolScheduleTab(
                            state = state,
                            onTermSelected = onTermSelected,
                            onCollegeSelected = onCollegeSelected,
                            onGradeSelected = onGradeSelected,
                            onClassKeywordChange = onClassKeywordChange,
                            onClassSelected = onClassSelected,
                            onCloseClass = onCloseClass,
                            onWeekSelected = onWeekSelected,
                        )
                        CampusSchedulesTab.ROOM -> RoomScheduleTab(
                            state = state,
                            onTermSelected = onTermSelected,
                            onCampusSelected = onCampusSelected,
                            onBuildingSelected = onBuildingSelected,
                            onRoomKeywordChange = onRoomKeywordChange,
                            onRoomSelected = onRoomSelected,
                            onCloseRoom = onCloseRoom,
                            onRoomWeekSelected = onRoomWeekSelected,
                        )
                        CampusSchedulesTab.FORECAST -> ForecastTab(
                            state = state,
                            onTargetSelected = onForecastTargetSelected,
                            onCollegeSelected = onForecastCollegeSelected,
                            onMajorSelected = onForecastMajorSelected,
                            onGradeSelected = onForecastGradeSelected,
                            onCompute = onComputeForecast,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CampusTabRow(
    selected: CampusSchedulesTab,
    onSelect: (CampusSchedulesTab) -> Unit,
) {
    PrimaryTabRow(selectedTabIndex = selected.ordinal, modifier = Modifier.testTag("campus_tab_row")) {
        CampusSchedulesTab.entries.forEach { tab ->
            Tab(
                selected = tab == selected,
                onClick = { onSelect(tab) },
                text = { Text(tab.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                modifier = Modifier.testTag("campus_tab_${tab.routeValue}"),
            )
        }
    }
}

// -------------------------------------------------------------------- 全校课表

@Composable
private fun SchoolScheduleTab(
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
                state.classScheduleLoading -> item { LoadingBlock("正在加载该班级课表…") }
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
                        item { EmptyHint("该班级在所选周次没有课程安排") }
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
                item { LoadingBlock("正在检索班级…") }
            }
            if (state.classesError != null) {
                item { ErrorBlock(state.classesError, null) }
            }
            if (!state.classesLoading && state.classes.isEmpty() && state.classesError == null) {
                item { EmptyHint(state.classTotalHint.ifBlank { "没有符合条件的班级，试试调整筛选条件" }) }
            }
            items(state.classes, key = { it.key.ifBlank { it.classId + it.className } }) { item ->
                ClassResultRow(item = item, onSelect = { onClassSelected(item) })
            }
        }
    }
}

@Composable
private fun ClassFilterCard(
    state: CampusSchedulesUiState,
    onCollegeSelected: (String) -> Unit,
    onGradeSelected: (String) -> Unit,
    onClassKeywordChange: (String) -> Unit,
) {
    SectionCard(tag = "campus_class_filters") {
        Text("筛选班级", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            DropdownPicker(
                label = "学院",
                value = state.selectedCollege,
                emptyLabel = "全部学院",
                options = listOf("" to "全部学院") + state.colleges.map { it to it },
                onSelect = onCollegeSelected,
                modifier = Modifier.weight(1f).testTag("campus_class_college"),
            )
            DropdownPicker(
                label = "年级",
                value = state.selectedGradeFilter,
                emptyLabel = "全部年级",
                options = listOf("" to "全部年级") + state.grades.map { it to it },
                onSelect = onGradeSelected,
                modifier = Modifier.weight(1f).testTag("campus_class_grade"),
            )
        }
        OutlinedTextField(
            value = state.classKeyword,
            onValueChange = onClassKeywordChange,
            label = { Text("搜索班级 / 专业") },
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
private fun ClassResultRow(item: CampusClassArchiveItem, onSelect: () -> Unit) {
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
private fun ClassDetailHeader(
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
                Text("返回列表")
            }
        }
    }
}

@Composable
private fun CampusCourseCard(course: CampusScheduleCourse) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_course_card"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(course.name.ifBlank { "未命名课程" }, fontWeight = FontWeight.SemiBold)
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

@Composable
private fun RoomScheduleTab(
    state: CampusSchedulesUiState,
    onTermSelected: (String) -> Unit,
    onCampusSelected: (String) -> Unit,
    onBuildingSelected: (String) -> Unit,
    onRoomKeywordChange: (String) -> Unit,
    onRoomSelected: (CampusRoomSummary) -> Unit,
    onCloseRoom: () -> Unit,
    onRoomWeekSelected: (Int?) -> Unit,
) {
    val campusChoices = state.roomOverview?.campuses.orEmpty()
    val buildingChoices = state.roomOverview?.buildings.orEmpty()
    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("campus_room_list"),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            TermSelector(
                terms = state.terms,
                selectedTermKey = state.selectedTermKey,
                onTermSelected = onTermSelected,
                testTag = "campus_room_term",
            )
        }
        item {
            SectionCard(tag = "campus_room_filters") {
                Text("筛选教室", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                if (campusChoices.isNotEmpty()) {
                    Row(
                        Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        FilterChip(
                            selected = state.selectedCampus.isBlank(),
                            onClick = { onCampusSelected("") },
                            label = { Text("全部校区") },
                            modifier = Modifier.testTag("campus_room_campus_all"),
                        )
                        campusChoices.forEach { campus ->
                            FilterChip(
                                selected = state.selectedCampus == campus,
                                onClick = { onCampusSelected(campus) },
                                label = { Text(campus) },
                                modifier = Modifier.testTag("campus_room_campus_$campus"),
                            )
                        }
                    }
                }
                DropdownPicker(
                    label = "教学楼",
                    value = state.selectedBuilding,
                    emptyLabel = "全部教学楼",
                    options = listOf("" to "全部教学楼") + buildingChoices.map { it to it },
                    onSelect = onBuildingSelected,
                    modifier = Modifier.fillMaxWidth().testTag("campus_room_building"),
                )
                OutlinedTextField(
                    value = state.roomKeyword,
                    onValueChange = onRoomKeywordChange,
                    label = { Text("搜索教室") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("campus_room_keyword"),
                )
                state.roomOverview?.let { overview ->
                    if (overview.totalRooms > 0) {
                        Text(
                            "共 ${overview.totalRooms} 间教室 · ${overview.buildings.size} 栋教学楼 · " +
                                "${overview.totalSlots} 个排课格" +
                                (if (overview.sourceName.isNotBlank()) " · 数据来源 ${overview.sourceName}" else ""),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
        val selectedRoom = state.selectedRoom
        val roomDetail = state.roomDetail
        if (selectedRoom != null) {
            item {
                SectionCard(tag = "campus_room_detail_header") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(selectedRoom.roomName, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                            Text(
                                listOf(state.termLabel, selectedRoom.subtitle).filter { it.isNotBlank() }.joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        TextButton(onClick = onCloseRoom, modifier = Modifier.testTag("campus_room_back")) {
                            Text("返回列表")
                        }
                    }
                }
            }
            when {
                state.roomDetailLoading -> item { LoadingBlock("正在加载该教室排课…") }
                state.roomDetailError != null -> item { ErrorBlock(state.roomDetailError, null) }
                roomDetail != null -> {
                    item {
                        WeekFilterRow(
                            maxWeek = roomDetail.effectiveMaxWeek,
                            selectedWeek = state.roomWeek,
                            onWeekSelected = onRoomWeekSelected,
                            testTag = "campus_room_weeks",
                        )
                    }
                    val visible = state.visibleRoomSlots
                    if (visible.isEmpty()) {
                        item { EmptyHint("该教室在所选周次没有排课占用") }
                    } else {
                        val grouped = visible
                            .sortedWith(compareBy({ it.dayOfWeek }, { it.startSection }))
                            .groupBy { it.dayOfWeek }
                        grouped.toSortedMap().forEach { (day, slots) ->
                            item(key = "room_day_$day") { DayHeader(day) }
                            items(slots, key = { "room_slot_${day}_${it.id}_${it.startSection}" }) { slot ->
                                RoomSlotCard(slot)
                            }
                        }
                    }
                }
            }
        } else {
            if (state.roomsLoading) {
                item { LoadingBlock("正在检索教室…") }
            }
            if (state.roomsError != null) {
                item { ErrorBlock(state.roomsError, null) }
            }
            if (!state.roomsLoading && state.rooms.isEmpty() && state.roomsError == null) {
                item { EmptyHint("没有符合条件的教室，试试调整校区或关键词") }
            }
            items(state.rooms, key = { "${it.campus}_${it.building}_${it.roomName}" }) { room ->
                RoomResultRow(room = room, onSelect = { onRoomSelected(room) })
            }
        }
    }
}

@Composable
private fun RoomResultRow(room: CampusRoomSummary, onSelect: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_room_row").clickable(onClick = onSelect),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(room.roomName, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(
                    "${room.subtitle} · ${room.courseCount} 门课 · ${room.classCount} 个班级",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = MaterialTheme.colorScheme.secondaryContainer,
            ) {
                Text(
                    "${room.slotCount} 节",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
        }
    }
}

@Composable
private fun RoomSlotCard(slot: CampusRoomSlot) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_room_slot_card"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(slot.courseName.ifBlank { "未命名课程" }, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetaText(slot.sectionLabel, primary = true)
                slot.teacher?.takeIf { it.isNotBlank() }?.let { MetaText("教师 $it") }
            }
            MetaText(slot.weekLabel)
            if (slot.classNames.isNotEmpty()) {
                Text(
                    "合班 ${slot.classNames.size} 个：${slot.classNames.joinToString("、")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

// -------------------------------------------------------------------- 前瞻课表

@Composable
private fun ForecastTab(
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
                itemsIndexed(
                    result.courses,
                    key = { index, course -> "${course.listKey}#$index" },
                ) { _, course ->
                    ForecastCourseCard(course)
                }
            }
        } else if (state.forecastComputed && !state.forecastLoading && state.forecastError == null) {
            item { EmptyHint("未获取到推算结果，请调整条件后重试") }
        }
    }
}

@Composable
private fun ForecastSummaryCard(result: CampusForecastResult) {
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
private fun ForecastCourseCard(course: CampusForecastCourse) {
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

@Composable
private fun TermSelector(
    terms: List<CampusTermInfo>,
    selectedTermKey: String,
    onTermSelected: (String) -> Unit,
    testTag: String,
) {
    SectionCard(tag = "${testTag}_card") {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("学期", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
            Spacer(Modifier.weight(1f))
            Text(
                "已发布 ${terms.size} 个学期",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        DropdownPicker(
            label = "学期",
            value = selectedTermKey,
            emptyLabel = "请选择学期",
            options = terms.map { it.termKey to it.displayLabel },
            onSelect = onTermSelected,
            modifier = Modifier.fillMaxWidth().testTag(testTag),
        )
    }
}

@Composable
private fun DropdownPicker(
    label: String,
    value: String,
    emptyLabel: String,
    options: List<Pair<String, String>>,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.first == value }?.second ?: emptyLabel
    Box(modifier) {
        OutlinedButton(
            onClick = { expanded = true },
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
        ) {
            Text(
                current,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            val seen = mutableSetOf<String>()
            options.forEach { (key, text) ->
                if (!seen.add(key)) return@forEach
                DropdownMenuItem(
                    text = { Text(text.ifBlank { label }) },
                    onClick = {
                        expanded = false
                        onSelect(key)
                    },
                )
            }
        }
    }
}

@Composable
private fun WeekFilterRow(
    maxWeek: Int,
    selectedWeek: Int?,
    onWeekSelected: (Int?) -> Unit,
    testTag: String,
) {
    val weeks = if (maxWeek <= 0) emptyList() else (1..maxWeek).toList()
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .testTag(testTag),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        FilterChip(
            selected = selectedWeek == null,
            onClick = { onWeekSelected(null) },
            label = { Text("全部周") },
        )
        weeks.forEach { week ->
            FilterChip(
                selected = selectedWeek == week,
                onClick = { onWeekSelected(week) },
                label = { Text("第 $week 周") },
            )
        }
    }
}

@Composable
private fun DayHeader(dayOfWeek: Int) {
    Text(
        CampusWeekFormatter.dayLabel(dayOfWeek),
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(top = 4.dp),
    )
}

@Composable
private fun MetaText(text: String, primary: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = if (primary) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        fontWeight = if (primary) FontWeight.SemiBold else FontWeight.Normal,
    )
}

@Composable
private fun Badge(text: String, isPrimary: Boolean, testTag: String) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = if (isPrimary) {
            MaterialTheme.colorScheme.primaryContainer
        } else {
            MaterialTheme.colorScheme.tertiaryContainer
        },
        modifier = Modifier.testTag(testTag),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = if (isPrimary) {
                MaterialTheme.colorScheme.onPrimaryContainer
            } else {
                MaterialTheme.colorScheme.onTertiaryContainer
            },
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

@Composable
private fun SectionCard(tag: String, content: @Composable () -> Unit) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth().testTag(tag),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            content()
        }
    }
}

@Composable
private fun LoadingBlock(message: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
        Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun EmptyHint(message: String) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            message,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(14.dp),
        )
    }
}

@Composable
private fun InfoLine(message: String) {
    Text(
        message,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun ErrorBlock(message: String, onRetry: (() -> Unit)?) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.6f),
        modifier = Modifier.fillMaxWidth().testTag("campus_error_block"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onErrorContainer)
            if (onRetry != null) {
                TextButton(onClick = onRetry) { Text("重试") }
            }
        }
    }
}

@Composable
private fun PublishHintBlock(state: CampusSchedulesUiState, onRefresh: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth().testTag("campus_publish_hint"),
        ) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("暂未发布校园课表", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                Text(
                    CampusSchedulesViewModel.PUBLISH_HINT,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                state.termsError?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
                Spacer(Modifier.height(4.dp))
                Button(onClick = onRefresh, modifier = Modifier.testTag("campus_publish_refresh")) {
                    Text("刷新查看")
                }
            }
        }
    }
}
