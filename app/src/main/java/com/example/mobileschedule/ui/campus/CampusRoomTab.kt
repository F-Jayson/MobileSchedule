@file:OptIn(ExperimentalMaterial3Api::class)
package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusListKeys
import com.example.mobileschedule.data.campus.CampusRoomSummary
@Composable
internal fun RoomScheduleTab(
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
    val selectedRoom = state.selectedRoom
    if (selectedRoom != null) {
        RoomWeekGridView(
            state = state,
            room = selectedRoom,
            onCloseRoom = onCloseRoom,
            onRoomWeekSelected = onRoomWeekSelected,
        )
        return
    }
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
                Text(stringResource(R.string.campus_room_tab_011), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                if (campusChoices.isNotEmpty()) {
                    Row(
                        Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        FilterChip(
                            selected = state.selectedCampus.isBlank(),
                            onClick = { onCampusSelected("") },
                            label = { Text(stringResource(R.string.campus_room_tab_010)) },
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
                    label = stringResource(R.string.campus_room_tab_009),
                    value = state.selectedBuilding,
                    emptyLabel = stringResource(R.string.campus_room_tab_008),
                    options = listOf("" to stringResource(R.string.campus_room_tab_008)) + buildingChoices.map { it to it },
                    onSelect = onBuildingSelected,
                    modifier = Modifier.fillMaxWidth().testTag("campus_room_building"),
                )
                OutlinedTextField(
                    value = state.roomKeyword,
                    onValueChange = onRoomKeywordChange,
                    label = { Text(stringResource(R.string.campus_room_tab_007)) },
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
        if (state.roomsLoading) {
            item { LoadingBlock(stringResource(R.string.campus_room_tab_003)) }
        }
        if (state.roomsError != null) {
            item { ErrorBlock(state.roomsError, null) }
        }
        if (!state.roomsLoading && state.rooms.isEmpty() && state.roomsError == null) {
            item { EmptyHint(stringResource(R.string.campus_room_tab_002)) }
        }
        // key 追加下标：不同校区可能存在同名教室，服务端也未必保证业务键唯一。
        itemsIndexed(
            items = state.rooms,
            key = { index, room -> CampusListKeys.unique(room.stableKey, index) },
        ) { _, room ->
            RoomResultRow(room = room, onSelect = { onRoomSelected(room) })
        }
    }
}

/** 教室详情：紧凑顶栏 + 只读周课表网格（合班数以胶囊徽章呈现，完整合班名单在详情弹窗查看）。 */
@Composable
private fun RoomWeekGridView(
    state: CampusSchedulesUiState,
    room: CampusRoomSummary,
    onCloseRoom: () -> Unit,
    onRoomWeekSelected: (Int?) -> Unit,
) {
    var showWeekend by remember(room.campus, room.building, room.roomName) { mutableStateOf(false) }
    val detail = state.roomDetail
    val gridItems = remember(detail, room.roomName) {
        campusGridItemsFromRoomSlots(detail?.slots.orEmpty(), room.roomName)
    }
    val maxWeek = remember(gridItems, detail) {
        campusGridMaxWeek(gridItems, detail?.effectiveMaxWeek ?: 0)
    }
    Column(
        Modifier.fillMaxSize().padding(horizontal = 12.dp).testTag("campus_room_detail"),
    ) {
        CompactDetailBar(
            title = room.roomName,
            subtitle = listOf(state.termLabel, room.subtitle).filter { it.isNotBlank() }.joinToString(" · "),
            onClose = onCloseRoom,
            testTag = "campus_room_back",
        )
        when {
            state.roomDetailLoading -> LoadingBlock(stringResource(R.string.campus_room_tab_005))
            state.roomDetailError != null -> ErrorBlock(state.roomDetailError, null)
            else -> {
                CampusGridToolbar(
                    maxWeek = maxWeek,
                    selectedWeek = state.roomWeek,
                    onWeekSelected = onRoomWeekSelected,
                    showWeekend = showWeekend,
                    onShowWeekendChange = { showWeekend = it },
                    weekTestTag = "campus_room_weeks",
                    weekendTestTag = "campus_room_weekend",
                )
                CampusWeekGrid(
                    items = gridItems,
                    modifier = Modifier.weight(1f).padding(top = 4.dp),
                    week = state.roomWeek,
                    showWeekend = showWeekend,
                    resetKey = "${room.campus}_${room.building}_${room.roomName}",
                    emptyText = stringResource(R.string.campus_room_tab_004),
                )
            }
        }
    }
}

@Composable
internal fun RoomResultRow(room: CampusRoomSummary, onSelect: () -> Unit) {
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

// -------------------------------------------------------------------- 前瞻课表
