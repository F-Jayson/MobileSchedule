package com.example.mobileschedule.ui.today

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.model.*
import com.example.mobileschedule.ui.theme.CourseColorStore
import com.example.mobileschedule.ui.theme.CourseColorTheme
import com.example.mobileschedule.ui.theme.LocalIsDarkTheme
import java.time.LocalTime
import java.time.temporal.ChronoUnit
@Composable
internal fun TodayTimelineCourseRow(
    item: TodayCourseItem,
    currentTime: LocalTime,
    tasks: List<CourseTask>,
    isFirst: Boolean,
    isLast: Boolean,
    onClick: () -> Unit,
) {
    val dotColor = when (item.status) {
        CourseStatus.CURRENT -> MaterialTheme.colorScheme.primary
        CourseStatus.UPCOMING -> if (item.isNext) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.outline
        CourseStatus.PAST -> MaterialTheme.colorScheme.outlineVariant
    }
    val railColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.55f)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Vertical timeline axis rail
        Column(
            modifier = Modifier
                .width(18.dp)
                .fillMaxHeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .width(2.dp)
                    .height(18.dp)
                    .background(if (isFirst) Color.Transparent else railColor),
            )
            Box(
                modifier = Modifier
                    .size(if (item.status == CourseStatus.CURRENT) 12.dp else 9.dp)
                    .clip(CircleShape)
                    .background(dotColor),
            )
            Box(
                modifier = Modifier
                    .width(2.dp)
                    .weight(1f)
                    .background(if (isLast) Color.Transparent else railColor),
            )
        }

        Box(Modifier.weight(1f)) {
            TodayCourseCard(
                item = item,
                currentTime = currentTime,
                tasks = tasks,
                onClick = onClick,
            )
        }
    }
}

@Composable
internal fun TodayBreakGapRow(
    gap: TodayBreakGap?,
    index: Int,
    sections: List<Int> = emptyList(),
    onFindRoom: () -> Unit = {},
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .testTag("today_break_gap_$index"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier.width(18.dp),
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .width(2.dp)
                    .height(26.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.55f)),
            )
        }
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = if (gap?.isLunchOrLongBreak == true) {
                MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.55f)
            } else {
                MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 0.7f)
            },
        ) {
            Text(
                text = gap?.label ?: stringResource(R.string.today_cards_010),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Medium,
                color = if (gap?.isLunchOrLongBreak == true) {
                    MaterialTheme.colorScheme.onTertiaryContainer
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
        if (sections.isNotEmpty()) {
            TextButton(
                onClick = onFindRoom,
                modifier = Modifier.testTag("today_find_room_gap_$index"),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text(stringResource(R.string.today_cards_009))
            }
        }
    }
}

@Composable
internal fun TodayStatusSummaryBanner(courses: List<TodayCourseItem>, currentTime: LocalTime) {
    val currentCourse = courses.firstOrNull { it.status == CourseStatus.CURRENT }
    val nextCourse = courses.firstOrNull { it.status == CourseStatus.UPCOMING && it.isNext }

    val bannerModifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 16.dp, vertical = 4.dp)
        .testTag("today_summary_banner")

    when {
        currentCourse != null -> {
            val minutesLeft = currentCourse.endTime?.let {
                ChronoUnit.MINUTES.between(currentTime, it).coerceAtLeast(0)
            } ?: 0
            val progress = TodayTimelineHelper.calculateClassProgress(
                currentCourse.startTime,
                currentCourse.endTime,
                currentTime,
            )
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.primaryContainer,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.45f)),
                modifier = bannerModifier,
            ) {
                Column(
                    Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(
                            Modifier
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary)
                        )
                        Column(Modifier.weight(1f)) {
                            Text(
                                text = "正在上课：${currentCourse.arrangement.name}",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onPrimaryContainer,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val locSuffix = currentCourse.arrangement.location?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""
                            Text(
                                text = "距离下课还有 $minutesLeft 分钟（${currentCourse.endTime ?: ""} 下课）$locSuffix",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.82f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (progress != null) {
                        LinearProgressIndicator(
                            progress = { progress },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .testTag("today_current_progress"),
                            color = MaterialTheme.colorScheme.primary,
                            trackColor = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.14f),
                        )
                    }
                }
            }
        }
        nextCourse != null -> {
            val minutesUntilStart = nextCourse.startTime?.let {
                ChronoUnit.MINUTES.between(currentTime, it).coerceAtLeast(0)
            } ?: 0
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.7f),
                modifier = bannerModifier,
            ) {
                Row(
                    Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.secondary)
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = "下一节课：${nextCourse.arrangement.name}",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val timeStr = if (minutesUntilStart <= 60) "还有 $minutesUntilStart 分钟开始" else "预计 ${nextCourse.startTime} 开始"
                        val locSuffix = nextCourse.arrangement.location?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""
                        Text(
                            text = "${nextCourse.startTime ?: ""} 开始 · $timeStr$locSuffix",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSecondaryContainer.copy(alpha = 0.82f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
        courses.all { it.status == CourseStatus.PAST } -> {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f)),
                modifier = bannerModifier,
            ) {
                Row(
                    Modifier.padding(horizontal = 16.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primaryContainer),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_check),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Text(
                        text = stringResource(R.string.today_cards_008),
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
internal fun TodayCourseCard(
    item: TodayCourseItem,
    currentTime: LocalTime,
    tasks: List<CourseTask> = emptyList(),
    onClick: () -> Unit,
) {
    val arrangement = item.arrangement
    val isDark = LocalIsDarkTheme.current
    val paletteSize = CourseColorTheme.PaletteNames.size
    val colorIndex = CourseColorStore.getColorIndex(arrangement.name)
        ?: ((arrangement.name.hashCode() % paletteSize + paletteSize) % paletteSize)
    val palette = CourseColorTheme.palette(colorIndex, isDark)

    val cardBorder = when (item.status) {
        CourseStatus.CURRENT -> BorderStroke(2.dp, MaterialTheme.colorScheme.primary)
        CourseStatus.UPCOMING -> if (item.isNext) BorderStroke(1.5.dp, palette.accent) else null
        CourseStatus.PAST -> BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
    }

    val containerColor = when (item.status) {
        CourseStatus.PAST -> palette.container.copy(alpha = 0.35f).compositeOver(MaterialTheme.colorScheme.surface)
        else -> palette.container
    }

    val cardElevation = when (item.status) {
        CourseStatus.CURRENT -> 3.dp
        CourseStatus.UPCOMING -> 1.dp
        CourseStatus.PAST -> 0.dp
    }

    Card(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = containerColor,
        ),
        border = cardBorder,
        elevation = CardDefaults.cardElevation(defaultElevation = cardElevation),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .testTag("today_course_card_${arrangement.id}"),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Header row: Section time & Status tag
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // Section and time display
                val timeSpan = if (item.startTime != null && item.endTime != null) {
                    "第 ${arrangement.startSection}-${arrangement.endSection} 节 · ${item.startTime} - ${item.endTime}"
                } else {
                    "第 ${arrangement.startSection}-${arrangement.endSection} 节"
                }
                Text(
                    text = timeSpan,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = if (item.status == CourseStatus.PAST) palette.accent.copy(alpha = 0.7f) else palette.accent,
                    modifier = Modifier.testTag("today_course_time_${arrangement.id}"),
                )

                // Status Badge
                TodayStatusBadge(item, currentTime, palette.accent)
            }

            // Course Name
            Text(
                text = arrangement.name,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (item.status == CourseStatus.PAST) {
                    MaterialTheme.colorScheme.onSurface.copy(alpha = 0.65f)
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("today_course_name_${arrangement.id}"),
            )

            // Location & Teacher row
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (!arrangement.location.isNullOrBlank()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_location),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = arrangement.location,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.testTag("today_course_location_${arrangement.id}"),
                            )
                        }
                    }
                    if (!arrangement.teacher.isNullOrBlank()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_person),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = arrangement.teacher,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.testTag("today_course_teacher_${arrangement.id}"),
                            )
                        }
                    }
                }

                // Origin tag
                val originLabel = when (arrangement.origin) {
                    is CourseOrigin.Manual -> stringResource(R.string.today_cards_007)
                    is CourseOrigin.SchoolImport -> stringResource(R.string.today_cards_006)
                    is CourseOrigin.Legacy -> stringResource(R.string.today_cards_005)
                }
                Text(
                    text = originLabel,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
                )
            }

            // Pending task deadline notice
            val urgentTask = tasks.filter { !it.isCompleted }.minByOrNull { it.deadlineEpochMillis }
            if (urgentTask != null) {
                val (taskNotice, isUrgent) = formatTodayTaskNotice(urgentTask)
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = if (isUrgent) MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.85f)
                            else MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("today_course_task_badge_${arrangement.id}"),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val iconRes = when (urgentTask.type) {
                            CourseTaskType.HOMEWORK -> R.drawable.ic_task_homework
                            CourseTaskType.EXAM -> R.drawable.ic_task_exam
                            CourseTaskType.EXPERIMENT -> R.drawable.ic_task_lab
                            CourseTaskType.CUSTOM -> R.drawable.ic_task_custom
                        }
                        Icon(
                            painter = painterResource(iconRes),
                            contentDescription = null,
                            tint = if (isUrgent) MaterialTheme.colorScheme.onErrorContainer
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = taskNotice,
                            style = MaterialTheme.typography.labelSmall,
                            color = if (isUrgent) MaterialTheme.colorScheme.onErrorContainer
                                    else MaterialTheme.colorScheme.onSurfaceVariant,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.testTag("today_course_task_text_${arrangement.id}"),
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun TodayStatusBadge(item: TodayCourseItem, currentTime: LocalTime, accentColor: Color) {
    val tagModifier = Modifier.testTag("today_course_status_${item.arrangement.id}")

    when (item.status) {
        CourseStatus.CURRENT -> {
            val minutesLeft = item.endTime?.let {
                ChronoUnit.MINUTES.between(currentTime, it).coerceAtLeast(0)
            } ?: 0
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.primary,
                modifier = tagModifier,
            ) {
                Row(
                    Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = stringResource(R.string.today_cards_004),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onPrimary,
                    )
                    Text(
                        text = "剩 ${minutesLeft}m",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.85f),
                    )
                }
            }
        }
        CourseStatus.UPCOMING -> {
            if (item.isNext) {
                val minutesUntilStart = item.startTime?.let {
                    ChronoUnit.MINUTES.between(currentTime, it).coerceAtLeast(0)
                } ?: 0
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.secondary),
                    modifier = tagModifier,
                ) {
                    Text(
                        text = if (minutesUntilStart <= 60) "下一节 · 剩 ${minutesUntilStart}m" else stringResource(R.string.today_cards_003),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
            } else {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 0.6f),
                    modifier = tagModifier,
                ) {
                    Text(
                        text = item.startTime?.let { "$it 开始" } ?: stringResource(R.string.today_cards_002),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
            }
        }
        CourseStatus.PAST -> {
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
                modifier = tagModifier,
            ) {
                Text(
                    text = stringResource(R.string.today_cards_001),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
        }
    }
}
