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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.campus.CampusRoomSlot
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
                            Text(stringResource(R.string.campus_room_tab_006))
                        }
                    }
                }
            }
            when {
                state.roomDetailLoading -> item { LoadingBlock(stringResource(R.string.campus_room_tab_005)) }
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
                        item { EmptyHint(stringResource(R.string.campus_room_tab_004)) }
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
                item { LoadingBlock(stringResource(R.string.campus_room_tab_003)) }
            }
            if (state.roomsError != null) {
                item { ErrorBlock(state.roomsError, null) }
            }
            if (!state.roomsLoading && state.rooms.isEmpty() && state.roomsError == null) {
                item { EmptyHint(stringResource(R.string.campus_room_tab_002)) }
            }
            items(state.rooms, key = { "${it.campus}_${it.building}_${it.roomName}" }) { room ->
                RoomResultRow(room = room, onSelect = { onRoomSelected(room) })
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

@Composable
internal fun RoomSlotCard(slot: CampusRoomSlot) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth().testTag("campus_room_slot_card"),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(slot.courseName.ifBlank { stringResource(R.string.campus_room_tab_001) }, fontWeight = FontWeight.SemiBold)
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
