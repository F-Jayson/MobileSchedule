package com.example.mobileschedule.ui.schedule

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import com.example.mobileschedule.R
import com.example.mobileschedule.ui.schedule.wallpaper.ScheduleContrastHelper
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.WeekSchedule
import com.example.mobileschedule.ui.theme.CourseColorPalette
import com.example.mobileschedule.ui.theme.CourseColorTheme
import com.example.mobileschedule.ui.theme.LocalIsDarkTheme
import android.widget.Toast
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import com.example.mobileschedule.data.rules.CourseSlotState
import com.example.mobileschedule.data.rules.ScheduleRules
import java.time.LocalDate
@Composable
internal fun WeekScheduleContent(
    schedule: WeekSchedule,
    today: LocalDate,
    config: SemesterConfig,
    dayWidth: Dp,
    rowHeight: Dp,
    gridWidth: Dp,
    gridHeight: Dp,
    displayOptions: ScheduleDisplayOptions,
    unfinishedTaskCounts: Map<Long, Int> = emptyMap(),
    timeIndicator: CurrentTimeIndicator? = null,
    isCurrentPage: Boolean,
    onCourseClick: (Long) -> Unit,
    onEmptySlotClick: (Int, Int) -> Unit,
    onOverlappingClick: (List<CourseArrangement>) -> Unit,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val displayedDays = remember(schedule.week, config.firstWeekMonday, displayOptions.showWeekend, displayOptions.firstDayOfWeek) {
        calculateDisplayedDays(
            firstWeekMonday = config.firstWeekMonday,
            weekNum = schedule.week,
            showWeekend = displayOptions.showWeekend,
            firstDayOfWeek = displayOptions.firstDayOfWeek,
        )
    }
    val todayColumnIndex = displayedDays.firstOrNull { it.date == today }?.columnIndex
    val columnCount = if (displayOptions.showWeekend) 7 else 5

    val coursesToDisplay = if (displayOptions.showNonCurrentWeekCourses) {
        schedule.allArrangements.ifEmpty { schedule.arrangements }
    } else {
        schedule.arrangements
    }

    val dayWidthPx = with(density) { dayWidth.toPx() }
    val rowHeightPx = with(density) { rowHeight.toPx() }

    Box(
        Modifier
            .width(gridWidth)
            .height(gridHeight)
            .then(
                if (isCurrentPage) {
                    Modifier.pointerInput(displayedDays, config.totalSections, dayWidthPx, rowHeightPx) {
                        detectTapGestures { tapOffset ->
                            if (dayWidthPx > 0f && rowHeightPx > 0f) {
                                val col = (tapOffset.x / dayWidthPx).toInt().coerceIn(0, displayedDays.lastIndex)
                                val sec = ((tapOffset.y / rowHeightPx).toInt() + 1).coerceIn(1, config.totalSections)
                                val dayOfWeek = displayedDays[col].dayOfWeek
                                onEmptySlotClick(dayOfWeek, sec)
                            }
                        }
                    }
                } else Modifier
            )
    ) {
        WeekGridLines(
            gridWidth, gridHeight, dayWidth, rowHeight, config.totalSections, columnCount, todayColumnIndex,
            timeIndicator = timeIndicator,
            hasWallpaper = displayOptions.wallpaperPath != null,
            isWallpaperDark = displayOptions.isWallpaperDark,
        )
        Box(Modifier.fillMaxSize()) {
            buildWeekGridSlots(coursesToDisplay, showWeekend = displayOptions.showWeekend, currentWeek = schedule.week).forEach { slot ->
                val dayItem = displayedDays.firstOrNull { it.dayOfWeek == slot.dayOfWeek }
                if (dayItem != null) {
                    if (slot.arrangements.size == 2 && dayWidth >= 136.dp) {
                        slot.arrangements.forEachIndexed { lane, course ->
                            WeekGridCard(
                                slot = WeekGridSlot(slot.dayOfWeek, course.startSection, course.endSection, listOf(course)),
                                currentWeek = schedule.week,
                                columnIndex = dayItem.columnIndex,
                                dayWidth = dayWidth,
                                rowHeight = rowHeight,
                                lane = lane,
                                laneCount = 2,
                                displayOptions = displayOptions,
                                unfinishedTaskCount = unfinishedTaskCounts[course.id] ?: 0,
                                enableTag = isCurrentPage,
                                onClick = {
                                    val state = ScheduleRules.determineCourseSlotState(schedule.week, course.weeks)
                                    if (state is CourseSlotState.INACTIVE) {
                                        Toast.makeText(context, "${course.name}：${state.notice}", Toast.LENGTH_SHORT).show()
                                    }
                                    onCourseClick(course.id)
                                },
                            )
                        }
                    } else {
                        WeekGridCard(
                            slot = slot,
                            currentWeek = schedule.week,
                            columnIndex = dayItem.columnIndex,
                            dayWidth = dayWidth,
                            rowHeight = rowHeight,
                            displayOptions = displayOptions,
                            unfinishedTaskCount = slot.arrangements.singleOrNull()?.let { unfinishedTaskCounts[it.id] } ?: 0,
                            enableTag = isCurrentPage,
                            onClick = {
                                val course = slot.arrangements.singleOrNull()
                                if (course != null) {
                                    val state = ScheduleRules.determineCourseSlotState(schedule.week, course.weeks)
                                    if (state is CourseSlotState.INACTIVE) {
                                        Toast.makeText(context, "${course.name}：${state.notice}", Toast.LENGTH_SHORT).show()
                                    }
                                    onCourseClick(course.id)
                                } else {
                                    onOverlappingClick(slot.arrangements)
                                }
                            },
                        )
                    }
                }
            }
        }
        if (coursesToDisplay.isEmpty()) {
            Box(
                Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 0.9f),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                    shadowElevation = 2.dp,
                ) {
                    Text(
                        stringResource(R.string.week_grid_006),
                        modifier = Modifier
                            .padding(horizontal = 20.dp, vertical = 10.dp)
                            .then(if (isCurrentPage) Modifier.testTag("schedule_week_empty") else Modifier),
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
internal fun WeekGridLines(
    gridWidth: Dp,
    gridHeight: Dp,
    dayWidth: Dp,
    rowHeight: Dp,
    sectionCount: Int,
    columnCount: Int,
    todayIndex: Int?,
    timeIndicator: CurrentTimeIndicator? = null,
    hasWallpaper: Boolean = false,
    isWallpaperDark: Boolean = false,
) {
    val lineColor = if (hasWallpaper) {
        if (isWallpaperDark) Color.White.copy(alpha = 0.20f) else Color.Black.copy(alpha = 0.14f)
    } else {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.42f)
    }
    val periodDividerColor = if (hasWallpaper) {
        if (isWallpaperDark) Color.White.copy(alpha = 0.36f) else Color.Black.copy(alpha = 0.24f)
    } else {
        MaterialTheme.colorScheme.primary.copy(alpha = 0.26f)
    }
    val todayColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.22f)
    val nowIndicatorColor = MaterialTheme.colorScheme.primary
    Canvas(Modifier.width(gridWidth).height(gridHeight)) {
        if (todayIndex != null) {
            drawRect(
                todayColor,
                topLeft = Offset(dayWidth.toPx() * todayIndex, 0f),
                size = Size(dayWidth.toPx(), size.height),
            )
        }
        for (day in 0..columnCount) {
            val x = dayWidth.toPx() * day
            drawLine(lineColor, Offset(x, 0f), Offset(x, size.height), 0.75.dp.toPx())
        }
        for (section in 0..sectionCount) {
            val y = rowHeight.toPx() * section
            val isPeriodBoundary = (section == 4 && sectionCount > 4) || (section == 8 && sectionCount > 8)
            if (isPeriodBoundary) {
                drawLine(periodDividerColor, Offset(0f, y), Offset(size.width, y), 1.4.dp.toPx())
            } else {
                drawLine(lineColor, Offset(0f, y), Offset(size.width, y), 0.75.dp.toPx())
            }
        }
        if (todayIndex != null && timeIndicator != null) {
            val lineY = (timeIndicator.sectionPosition * rowHeight.toPx()).coerceIn(2f, size.height - 2f)
            val startX = dayWidth.toPx() * todayIndex
            val endX = startX + dayWidth.toPx()
            drawLine(
                color = nowIndicatorColor,
                start = Offset(startX, lineY),
                end = Offset(endX, lineY),
                strokeWidth = 2.dp.toPx(),
            )
            drawCircle(
                color = nowIndicatorColor,
                radius = 3.5.dp.toPx(),
                center = Offset(startX + 3.5.dp.toPx(), lineY),
            )
        }
    }
}

@Composable
internal fun WeekGridCard(
    slot: WeekGridSlot,
    columnIndex: Int,
    dayWidth: Dp,
    rowHeight: Dp,
    onClick: () -> Unit,
    lane: Int = 0,
    laneCount: Int = 1,
    currentWeek: Int = 1,
    displayOptions: ScheduleDisplayOptions = ScheduleDisplayOptions(),
    unfinishedTaskCount: Int = 0,
    enableTag: Boolean = true,
) {
    val course = slot.arrangements.singleOrNull()
    val isDark = LocalIsDarkTheme.current
    val isInactive = course != null && currentWeek !in course.weeks
    val inactiveState = if (isInactive) {
        ScheduleRules.determineCourseSlotState(currentWeek, course.weeks) as? CourseSlotState.INACTIVE
    } else null

    val palette = if (isInactive) {
        if (isDark) {
            CourseColorPalette(
                container = Color(0xFF2C2C2E),
                onContainer = Color(0xFFD1D5DB),
                secondaryText = Color(0xFF9CA3AF),
                accent = Color(0xFF6B7280),
            )
        } else {
            CourseColorPalette(
                container = Color(0xFFF3F4F6),
                onContainer = Color(0xFF374151),
                secondaryText = Color(0xFF6B7280),
                accent = Color(0xFF9CA3AF),
            )
        }
    } else if (course != null) {
        CourseColorTheme.forCourse(course.name, isDark)
    } else {
        CourseColorPalette(
            container = if (isDark) Color(0xFF3B1D0E) else Color(0xFFFFEDD5),
            onContainer = if (isDark) Color(0xFFFED7AA) else Color(0xFF9A3412),
            secondaryText = if (isDark) Color(0xFFFDBA74) else Color(0xFFC2410C),
            accent = Color(0xFFF97316),
        )
    }

    val tag = if (course != null) "course_${course.id}" else "overlap_${slot.dayOfWeek}_${slot.startSection}"
    val description = if (course == null) {
        "${scheduleWeekdays[slot.dayOfWeek - 1]}，第${slot.startSection}至${slot.endSection}节，同一时段${slot.arrangements.size}门课程，点击查看列表"
    } else buildList {
        val weekNotice = if (isInactive && inactiveState != null) "（非本周，${inactiveState.weekDescription}上课）" else ""
        add("${scheduleWeekdays[slot.dayOfWeek - 1]}，第${slot.startSection}至${slot.endSection}节，$weekNotice${course.name}")
        if (displayOptions.showLocation) add(course.location ?: stringResource(R.string.week_grid_005))
        if (displayOptions.showTeacher) add(course.teacher ?: stringResource(R.string.week_grid_004))
    }.joinToString("，")

    val borderColor = if (isDark) Color(0xFF9CA3AF) else Color(0xFF6B7280)
    val cardAlpha = if (isInactive) 0.45f else 1.0f

    val hasWallpaper = displayOptions.wallpaperPath != null
    val targetOpacity = if (hasWallpaper) displayOptions.cardOpacity.coerceIn(0.30f, 1.00f) else 1.0f

    val textContrast = ScheduleContrastHelper.resolveCardTextColors(
        basePalette = palette,
        cardOpacity = targetOpacity,
        hasWallpaper = hasWallpaper,
        isWallpaperDark = displayOptions.isWallpaperDark,
    )

    val cardContainerColor = palette.container.copy(
        alpha = if (isInactive) (targetOpacity * 0.7f).coerceIn(0.2f, 1.0f) else targetOpacity
    )

    val glassBorderModifier = if (!isInactive && hasWallpaper && targetOpacity < 0.98f) {
        val glassHighlight = if (displayOptions.isWallpaperDark) {
            Color.White.copy(alpha = 0.28f)
        } else {
            Color.White.copy(alpha = 0.65f)
        }
        Modifier.border(0.6.dp, glassHighlight, RoundedCornerShape(10.dp))
    } else Modifier

    val borderModifier = if (isInactive) {
        Modifier.drawWithContent {
            drawContent()
            val strokeWidth = 1.dp.toPx()
            val halfStroke = strokeWidth / 2f
            val dashEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()), 0f)
            drawRoundRect(
                color = borderColor,
                topLeft = Offset(halfStroke, halfStroke),
                size = Size(size.width - strokeWidth, size.height - strokeWidth),
                cornerRadius = CornerRadius(10.dp.toPx(), 10.dp.toPx()),
                style = Stroke(width = strokeWidth, pathEffect = dashEffect),
            )
        }
    } else Modifier

    Card(
        modifier = Modifier
            .offset(
                x = dayWidth * columnIndex + dayWidth / laneCount * lane + 1.5.dp,
                y = rowHeight * (slot.startSection - 1) + 2.dp,
            )
            .width(dayWidth / laneCount - 3.dp)
            .height(rowHeight * slot.sectionSpan - 4.dp)
            .then(if (enableTag) Modifier.testTag(tag) else Modifier)
            .alpha(cardAlpha)
            .then(borderModifier)
            .then(glassBorderModifier)
            .clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = description },
        shape = RoundedCornerShape(10.dp),
        colors = CardDefaults.cardColors(
            containerColor = cardContainerColor,
            contentColor = textContrast.title,
        ),
    ) {
        Box(Modifier.fillMaxSize()) {
            if (!isInactive) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(2.5.dp)
                        .align(Alignment.TopCenter)
                        .background(palette.accent.copy(alpha = 0.85f)),
                )
            }
            Column(
                Modifier
                    .fillMaxSize()
                    .padding(
                        start = 4.dp,
                        end = if (unfinishedTaskCount > 0 && course != null) 12.dp else 4.dp,
                        top = if (!isInactive) 5.dp else 3.dp,
                        bottom = 3.dp,
                    ),
                verticalArrangement = Arrangement.spacedBy(1.dp),
            ) {
                if (course == null) {
                    Text(
                        "此时段有${slot.arrangements.size}门课程",
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = FontWeight.Bold,
                        color = textContrast.title,
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
                    )
                    Text(
                        stringResource(R.string.week_grid_003),
                        color = textContrast.secondary,
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                    )
                } else {
                    if (isInactive) {
                        Text(
                            stringResource(R.string.week_grid_002),
                            maxLines = 1,
                            fontWeight = FontWeight.Bold,
                            color = textContrast.secondary,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 8.sp, lineHeight = 10.sp),
                            modifier = Modifier.testTag("inactive_badge_${course.id}"),
                        )
                    }
                    Text(
                        course.name,
                        maxLines = if (displayOptions.showFullCourseName) Int.MAX_VALUE else 3,
                        overflow = if (displayOptions.showFullCourseName) TextOverflow.Clip else TextOverflow.Ellipsis,
                        fontWeight = FontWeight.SemiBold,
                        color = textContrast.title,
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
                    )
                    if (displayOptions.showLocation && !course.location.isNullOrBlank()) {
                        Text(
                            "@${course.location}",
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            color = textContrast.secondary,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 11.sp),
                        )
                    }
                    if (displayOptions.showTeacher && !course.teacher.isNullOrBlank()) {
                        Text(
                            course.teacher,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            color = textContrast.secondary,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                        )
                    }
                    if (laneCount > 1) {
                        Text(
                            stringResource(R.string.week_grid_001),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            color = MaterialTheme.colorScheme.error,
                            fontWeight = FontWeight.Medium,
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                        )
                    }
                }
            }
            if (unfinishedTaskCount > 0 && course != null) {
                Surface(
                    shape = RoundedCornerShape(topEnd = 10.dp, bottomStart = 6.dp),
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .testTag("task_badge_${course.id}"),
                ) {
                    Text(
                        text = if (unfinishedTaskCount > 9) "9+" else "$unfinishedTaskCount",
                        color = MaterialTheme.colorScheme.onError,
                        fontSize = 8.sp,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 10.sp,
                        modifier = Modifier
                            .testTag("task_badge_text_${course.id}")
                            .padding(horizontal = 4.dp, vertical = 1.dp)
                    )
                }
            }
        }
    }
}
