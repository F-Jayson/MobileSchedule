package com.example.mobileschedule.ui.schedule

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.model.WeekPosition
import com.example.mobileschedule.ui.common.pageHeaderBackground

/**
 * Single immersive top header for the week schedule:
 * - Left: clickable "第 N 周 ▾" title (toggles inline horizontal week strip) + dynamic "回本周" pill + concise semester & date range subtitle.
 * - Right: compact rounded icon buttons (+ add course, conditional quick import on empty week, overflow ⋯ menu).
 */
@Composable
internal fun ScheduleSemesterHeader(
    state: ScheduleUiState.Ready,
    showWeekend: Boolean = true,
    hasWallpaper: Boolean = false,
    isWallpaperDark: Boolean = false,
    isWeekStripExpanded: Boolean = false,
    onToggleWeekStrip: () -> Unit = {},
    onPreviousWeek: () -> Unit = {},
    onNextWeek: () -> Unit = {},
    onSelectWeek: (Int) -> Unit = {},
    onReturnToCurrentWeek: () -> Unit = {},
    onImport: () -> Unit = {},
    onAddCourse: () -> Unit = {},
    onExportImage: () -> Unit = {},
    onDisplaySettings: () -> Unit = {},
    onOpenOverrides: () -> Unit = {},
    onOpenTaskCenter: () -> Unit = {},
    onOpenCompare: () -> Unit = {},
    onOpenRoomFinder: () -> Unit = {},
    onOpenCampusSchedules: (String) -> Unit = {},
) {
    val schedule = state.week.schedule
    // 同 WeekScheduleGrid：缺配置时渲染提示，不再整块消失。
    val config = state.week.semester.config
    if (config == null) {
        MissingSemesterConfigNotice(Modifier.fillMaxWidth())
        return
    }
    val totalWeeks = config.totalWeeks
    var showOverflowMenu by remember { mutableStateOf(false) }

    val chevronRotation by animateFloatAsState(
        targetValue = if (isWeekStripExpanded) 180f else 0f,
        animationSpec = tween(durationMillis = 200),
        label = "week_strip_chevron_rotation",
    )

    val containerColor = if (hasWallpaper) {
        if (isWallpaperDark) Color(0xFF0F172A).copy(alpha = 0.78f)
        else MaterialTheme.colorScheme.surface.copy(alpha = 0.86f)
    } else {
        MaterialTheme.colorScheme.background
    }
    val primaryTextColor = if (hasWallpaper && isWallpaperDark) Color.White else MaterialTheme.colorScheme.onBackground
    val secondaryTextColor = if (hasWallpaper && isWallpaperDark) Color.White.copy(alpha = 0.75f)
        else MaterialTheme.colorScheme.onSurfaceVariant

    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 38.dp) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .testTag("schedule_semester_header"),
            color = containerColor,
        ) {
            Column(if (hasWallpaper) Modifier.fillMaxWidth() else Modifier.fillMaxWidth().pageHeaderBackground()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 14.dp, end = 8.dp, top = 8.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            // Clickable stringResource(R.string.schedule_week_controls_025) title
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable(onClick = onToggleWeekStrip)
                                    .padding(horizontal = 4.dp, vertical = 2.dp)
                                    .testTag("week_title"),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "第 ${schedule.week} 周",
                                    style = MaterialTheme.typography.titleLarge,
                                    fontWeight = FontWeight.Bold,
                                    color = primaryTextColor,
                                    maxLines = 1,
                                )
                                Icon(
                                    painter = painterResource(R.drawable.ic_expand_more),
                                    contentDescription = if (isWeekStripExpanded) stringResource(R.string.schedule_week_controls_024) else stringResource(R.string.schedule_week_controls_023),
                                    tint = primaryTextColor.copy(alpha = 0.75f),
                                    modifier = Modifier
                                        .padding(start = 2.dp)
                                        .size(20.dp)
                                        .rotate(chevronRotation),
                                )
                            }

                            // Status / dynamic Return-to-current pill
                            when (val position = state.currentPosition) {
                                is WeekPosition.InSemester -> {
                                    if (schedule.week == position.week) {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.primaryContainer,
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_003),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.SemiBold,
                                                color = MaterialTheme.colorScheme.onPrimaryContainer,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                            )
                                        }
                                    } else {
                                        Surface(
                                            onClick = onReturnToCurrentWeek,
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.testTag("return_to_current"),
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_022),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.Bold,
                                                color = MaterialTheme.colorScheme.onPrimary,
                                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                                            )
                                        }
                                    }
                                }
                                WeekPosition.BeforeSemester -> {
                                    if (schedule.week != 1) {
                                        Surface(
                                            onClick = onReturnToCurrentWeek,
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.secondaryContainer,
                                            modifier = Modifier.testTag("return_to_boundary"),
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_021),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.SemiBold,
                                                color = MaterialTheme.colorScheme.onSecondaryContainer,
                                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                                            )
                                        }
                                    } else {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.secondaryContainer,
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_020),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.Medium,
                                                color = MaterialTheme.colorScheme.onSecondaryContainer,
                                                modifier = Modifier
                                                    .padding(horizontal = 8.dp, vertical = 3.dp)
                                                    .testTag("semester_boundary"),
                                            )
                                        }
                                    }
                                }
                                WeekPosition.AfterSemester -> {
                                    if (schedule.week != totalWeeks) {
                                        Surface(
                                            onClick = onReturnToCurrentWeek,
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.secondaryContainer,
                                            modifier = Modifier.testTag("return_to_boundary"),
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_019),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.SemiBold,
                                                color = MaterialTheme.colorScheme.onSecondaryContainer,
                                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                                            )
                                        }
                                    } else {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = MaterialTheme.colorScheme.surfaceContainerHigh,
                                        ) {
                                            Text(
                                                text = stringResource(R.string.schedule_week_controls_018),
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.Medium,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                modifier = Modifier
                                                    .padding(horizontal = 8.dp, vertical = 3.dp)
                                                    .testTag("semester_boundary"),
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Compact single-line semester + date span subtitle
                        val dateRange = "${schedule.monday.monthValue}/${schedule.monday.dayOfMonth}–${schedule.sunday.monthValue}/${schedule.sunday.dayOfMonth}"
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(start = 4.dp),
                        ) {
                            Text(
                                text = "${state.week.semester.displayName} · $dateRange",
                                modifier = Modifier
                                    .weight(1f, fill = false)
                                    .testTag("semester_name"),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.bodySmall,
                                color = secondaryTextColor,
                            )
                            val hasWeekendCourses = schedule.arrangements.any { it.dayOfWeek in 6..7 }
                            if (!showWeekend && hasWeekendCourses) {
                                Surface(
                                    shape = RoundedCornerShape(6.dp),
                                    color = MaterialTheme.colorScheme.errorContainer,
                                    modifier = Modifier.testTag("weekend_course_notice"),
                                ) {
                                    Text(
                                        text = stringResource(R.string.schedule_week_controls_017),
                                        color = MaterialTheme.colorScheme.onErrorContainer,
                                        fontWeight = FontWeight.SemiBold,
                                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                                        modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                                    )
                                }
                            }
                        }
                    }

                    // Right action cluster: compact rounded icon buttons
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        if (schedule.arrangements.isEmpty()) {
                            IconButton(
                                onClick = onImport,
                                modifier = Modifier.testTag("schedule_import"),
                            ) {
                                Icon(
                                    painter = painterResource(R.drawable.ic_refresh),
                                    contentDescription = stringResource(R.string.schedule_week_controls_016),
                                    tint = primaryTextColor,
                                    modifier = Modifier.size(21.dp),
                                )
                            }
                        }

                        IconButton(
                            onClick = onAddCourse,
                            modifier = Modifier.testTag("schedule_add_course"),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_add),
                                contentDescription = stringResource(R.string.schedule_week_controls_015),
                                tint = primaryTextColor,
                                modifier = Modifier.size(22.dp),
                            )
                        }

                        Box {
                            IconButton(
                                onClick = { showOverflowMenu = true },
                                modifier = Modifier.testTag("schedule_more_actions"),
                            ) {
                                Icon(
                                    painter = painterResource(R.drawable.ic_more_vert),
                                    contentDescription = stringResource(R.string.schedule_week_controls_014),
                                    tint = primaryTextColor,
                                    modifier = Modifier.size(21.dp),
                                )
                            }
                            DropdownMenu(
                                expanded = showOverflowMenu,
                                onDismissRequest = { showOverflowMenu = false },
                            ) {
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_013)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_share),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onExportImage()
                                    },
                                    modifier = Modifier.testTag("schedule_export_image"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_012)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_tune),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onDisplaySettings()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_display_settings"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_011)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_calendar_manage),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenOverrides()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_overrides"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_010)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_task_homework),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenTaskCenter()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_tasks"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_009)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_person),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenCompare()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_compare"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_008)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_location),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenRoomFinder()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_room_finder"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_007)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_schedule),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenCampusSchedules("school")
                                    },
                                    modifier = Modifier.testTag("schedule_menu_school_schedule"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_006)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_calendar_manage),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onOpenCampusSchedules("room")
                                    },
                                    modifier = Modifier.testTag("schedule_menu_room_schedule"),
                                )
                                DropdownMenuItem(
                                    text = { Text(stringResource(R.string.schedule_week_controls_005)) },
                                    leadingIcon = {
                                        Icon(
                                            painter = painterResource(R.drawable.ic_refresh),
                                            contentDescription = null,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    },
                                    onClick = {
                                        showOverflowMenu = false
                                        onImport()
                                    },
                                    modifier = Modifier.testTag("schedule_menu_import"),
                                )
                            }
                        }
                    }
                }

                // Inline animated horizontal week strip
                AnimatedVisibility(
                    visible = isWeekStripExpanded,
                    enter = expandVertically(animationSpec = tween(220)) + fadeIn(animationSpec = tween(180)),
                    exit = shrinkVertically(animationSpec = tween(180)) + fadeOut(animationSpec = tween(140)),
                ) {
                    ScheduleInlineWeekStrip(
                        state = state,
                        onPreviousWeek = onPreviousWeek,
                        onNextWeek = onNextWeek,
                        onSelectWeek = onSelectWeek,
                    )
                }
            }
        }
    }
}

@Composable
internal fun ScheduleInlineWeekStrip(
    state: ScheduleUiState.Ready,
    onPreviousWeek: () -> Unit,
    onNextWeek: () -> Unit,
    onSelectWeek: (Int) -> Unit,
) {
    val config = state.week.semester.config ?: return
    val schedule = state.week.schedule
    val currentRealWeek = (state.currentPosition as? WeekPosition.InSemester)?.week
    val allArrangements = schedule.allArrangements.ifEmpty { schedule.arrangements }
    val listState = rememberLazyListState()

    LaunchedEffect(schedule.week) {
        val targetIndex = (schedule.week - 2).coerceAtLeast(0)
        listState.animateScrollToItem(targetIndex)
    }

    val weekCounts = remember(allArrangements, config.totalWeeks) {
        (1..config.totalWeeks).associateWith { w ->
            allArrangements.count { w in it.weeks }
        }
    }

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 4.dp)
            .testTag("week_picker"),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = onPreviousWeek,
                enabled = schedule.week > 1,
                modifier = Modifier
                    .size(34.dp)
                    .testTag("previous_week"),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_chevron_left),
                    contentDescription = stringResource(R.string.schedule_week_controls_004),
                    modifier = Modifier.size(18.dp),
                )
            }

            LazyRow(
                state = listState,
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items((1..config.totalWeeks).toList(), key = { it }) { week ->
                    val isSelected = week == schedule.week
                    val isCurrent = week == currentRealWeek
                    val count = weekCounts[week] ?: 0
                    val dotCount = when {
                        count == 0 -> 0
                        count <= 4 -> 1
                        count <= 8 -> 2
                        else -> 3
                    }

                    Surface(
                        onClick = { onSelectWeek(week) },
                        shape = RoundedCornerShape(12.dp),
                        color = when {
                            isSelected -> MaterialTheme.colorScheme.primary
                            isCurrent -> MaterialTheme.colorScheme.primaryContainer
                            else -> MaterialTheme.colorScheme.surface
                        },
                        border = when {
                            isSelected -> null
                            isCurrent -> BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.5f))
                            else -> BorderStroke(0.6.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f))
                        },
                        modifier = Modifier.testTag("week_option_$week"),
                    ) {
                        Column(
                            modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Text(
                                text = "第${week}周",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = if (isSelected || isCurrent) FontWeight.Bold else FontWeight.Medium,
                                color = when {
                                    isSelected -> MaterialTheme.colorScheme.onPrimary
                                    isCurrent -> MaterialTheme.colorScheme.onPrimaryContainer
                                    else -> MaterialTheme.colorScheme.onSurface
                                },
                                maxLines = 1,
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.height(5.dp),
                            ) {
                                if (dotCount > 0) {
                                    repeat(dotCount) {
                                        Box(
                                            modifier = Modifier
                                                .size(4.dp)
                                                .clip(CircleShape)
                                                .background(
                                                    when {
                                                        isSelected -> MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.85f)
                                                        isCurrent -> MaterialTheme.colorScheme.primary
                                                        else -> MaterialTheme.colorScheme.primary.copy(alpha = 0.55f)
                                                    }
                                                ),
                                        )
                                    }
                                } else {
                                    Text(
                                        text = if (isCurrent) stringResource(R.string.schedule_week_controls_003) else stringResource(R.string.schedule_week_controls_002),
                                        fontSize = 8.sp,
                                        lineHeight = 9.sp,
                                        color = if (isSelected) MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.7f)
                                        else MaterialTheme.colorScheme.outline,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            IconButton(
                onClick = onNextWeek,
                enabled = schedule.week < config.totalWeeks,
                modifier = Modifier
                    .size(34.dp)
                    .testTag("next_week"),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_chevron_right),
                    contentDescription = stringResource(R.string.schedule_week_controls_001),
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}
