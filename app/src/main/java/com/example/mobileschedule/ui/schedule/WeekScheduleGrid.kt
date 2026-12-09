package com.example.mobileschedule.ui.schedule

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import com.example.mobileschedule.R
import com.example.mobileschedule.ui.schedule.wallpaper.ScheduleWallpaperManager
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.data.model.ActiveWeek
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.WeekSchedule
import androidx.compose.ui.draw.alpha
import com.example.mobileschedule.data.rules.CourseSlotState
import com.example.mobileschedule.data.rules.ScheduleRules
import java.time.LocalDate
import java.time.LocalTime
@Composable
fun WeekScheduleGrid(
    week: ActiveWeek,
    today: LocalDate = LocalDate.now(),
    onCourseClick: (Long) -> Unit = {},
    displayOptions: ScheduleDisplayOptions = ScheduleDisplayOptions(),
    unfinishedTaskCounts: Map<Long, Int> = emptyMap(),
    currentTime: LocalTime = LocalTime.now(),
    onWeekTitleClick: () -> Unit = {},
    onEmptySlotClick: (Int, Int) -> Unit = { _, _ -> },
    onPreviousWeek: () -> Unit = {},
    onNextWeek: () -> Unit = {},
) {
    // ViewModel 已把「缺配置」的学期映射为 ScheduleUiState.ConfigRequired；
    // 这里再遇到空配置说明数据被外部改动：渲染提示而不是抛异常，避免用户只看到一片空白。
    val config = week.semester.config
    if (config == null) {
        MissingSemesterConfigNotice(Modifier.fillMaxSize())
        return
    }
    val schedule = week.schedule
    val fontScale = LocalDensity.current.fontScale.coerceIn(1f, 1.8f)
    val rulerWidth = (sectionWidth * fontScale.coerceAtMost(1.15f)).coerceAtMost(46.dp)
    val vertical = rememberScrollState()
    val density = LocalDensity.current
    val swipeThresholdPx = with(density) { 64.dp.toPx() }
    val coroutineScope = rememberCoroutineScope()
    val dragOffset = remember { Animatable(0f) }
    var displayedWeek by remember(week.semester.id) { mutableIntStateOf(schedule.week) }
    var isTransitioning by remember { mutableStateOf(false) }

    LaunchedEffect(schedule.week) {
        displayedWeek = schedule.week
        if (dragOffset.value != 0f) {
            dragOffset.snapTo(0f)
        }
    }

    val arrangementCache = remember(week.semester.id) { mutableStateMapOf<Long, CourseArrangement>() }
    LaunchedEffect(schedule) {
        val all = if (schedule.allArrangements.isNotEmpty()) schedule.allArrangements else schedule.arrangements
        all.forEach { arrangement ->
            arrangementCache[arrangement.id] = arrangement
        }
    }

    var overlappingCourses by remember { mutableStateOf<List<com.example.mobileschedule.data.model.CourseArrangement>?>(null) }

    fun getWeekSchedule(weekNum: Int): WeekSchedule {
        val monday = config.firstWeekMonday.plusWeeks((weekNum - 1).toLong())
        val allArrangements = if (schedule.allArrangements.isNotEmpty()) {
            schedule.allArrangements
        } else if (arrangementCache.isNotEmpty()) {
            arrangementCache.values.toList()
        } else {
            schedule.arrangements
        }
        val arrangements = if (weekNum == schedule.week) schedule.arrangements else allArrangements.filter { weekNum in it.weeks }
        return WeekSchedule(
            semesterId = week.semester.id,
            week = weekNum,
            monday = monday,
            sunday = monday.plusDays(6),
            arrangements = arrangements,
            allArrangements = allArrangements,
        )
    }

    BoxWithConstraints(Modifier.fillMaxSize().testTag("week_grid")) {
        val wallpaperBitmap = remember(displayOptions.wallpaperPath, displayOptions.wallpaperUpdatedAt) {
            displayOptions.wallpaperPath?.let { ScheduleWallpaperManager.loadWallpaperBitmap(it)?.asImageBitmap() }
        }
        if (wallpaperBitmap != null) {
            Image(
                bitmap = wallpaperBitmap,
                contentDescription = null,
                modifier = Modifier.fillMaxSize().testTag("schedule_wallpaper_image"),
                contentScale = ContentScale.Crop,
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        if (displayOptions.isWallpaperDark) Color.Black.copy(alpha = 0.15f)
                        else Color.White.copy(alpha = 0.12f)
                    )
            )
        }

        // 相邻周数据按「显示周 + 课表」缓存，避免每次重组都重新 filter 出整周课表（P2-38）
        val displayedWeekSchedule = remember(displayedWeek, schedule, arrangementCache.size) {
            getWeekSchedule(displayedWeek)
        }
        val nextWeekSchedule = remember(displayedWeek, schedule, arrangementCache.size) {
            if (displayedWeek < config.totalWeeks) getWeekSchedule(displayedWeek + 1) else null
        }
        val previousWeekSchedule = remember(displayedWeek, schedule, arrangementCache.size) {
            if (displayedWeek > 1) getWeekSchedule(displayedWeek - 1) else null
        }
        val hasWeekendCourses = displayedWeekSchedule.arrangements.any { it.dayOfWeek in 6..7 }
        val effectiveShowWeekend = displayOptions.shouldShowWeekendFor(hasWeekendCourses)
        val effectiveDisplayOptions = remember(displayOptions, effectiveShowWeekend) {
            if (displayOptions.showWeekend == effectiveShowWeekend) displayOptions
            else displayOptions.copy(showWeekend = effectiveShowWeekend)
        }
        val displayedDaysCurrent = remember(displayedWeek, config.firstWeekMonday, effectiveShowWeekend, displayOptions.firstDayOfWeek) {
            calculateDisplayedDays(
                firstWeekMonday = config.firstWeekMonday,
                weekNum = displayedWeek,
                showWeekend = effectiveShowWeekend,
                firstDayOfWeek = displayOptions.firstDayOfWeek,
            )
        }
        val isTodayInDisplayedWeek = displayedDaysCurrent.any { it.date == today }
        val timeIndicator = remember(currentTime, config, isTodayInDisplayedWeek) {
            if (isTodayInDisplayedWeek) ScheduleTimeIndicatorHelper.compute(currentTime, config) else null
        }

        val headerHeight = (44.dp * fontScale).coerceAtMost(78.dp)
        val availableBodyHeight = (maxHeight - headerHeight).coerceAtLeast(0.dp)
        val rowHeight = (availableBodyHeight / config.totalSections)
            .coerceIn(52.dp * fontScale, sectionHeight * fontScale)
        val dayCount = if (effectiveShowWeekend) 7 else 5
        val dayWidth = (maxWidth - rulerWidth) / dayCount
        val gridWidth = dayWidth * dayCount
        val gridHeight = rowHeight * config.totalSections
        val compactHeader = dayWidth < 45.dp || fontScale > 1.3f
        val gridWidthPx = with(density) { gridWidth.toPx() }

        Column(
            Modifier.fillMaxSize()
                .pointerInput(displayedWeek, config.totalWeeks) {
                    var totalDrag = 0f
                    detectHorizontalDragGestures(
                        onDragStart = {
                            if (!isTransitioning) {
                                totalDrag = 0f
                            }
                        },
                        onDragEnd = {
                            if (isTransitioning) return@detectHorizontalDragGestures
                            val threshold = (gridWidthPx * 0.18f).coerceAtLeast(swipeThresholdPx)
                            if (totalDrag <= -threshold && displayedWeek < config.totalWeeks) {
                                isTransitioning = true
                                coroutineScope.launch {
                                    try {
                                        val nextWeek = displayedWeek + 1
                                        dragOffset.animateTo(-gridWidthPx, tween(200, easing = FastOutSlowInEasing))
                                        displayedWeek = nextWeek
                                        dragOffset.snapTo(0f)
                                        onNextWeek()
                                    } finally {
                                        isTransitioning = false
                                    }
                                }
                            } else if (totalDrag >= threshold && displayedWeek > 1) {
                                isTransitioning = true
                                coroutineScope.launch {
                                    try {
                                        val prevWeek = displayedWeek - 1
                                        dragOffset.animateTo(gridWidthPx, tween(200, easing = FastOutSlowInEasing))
                                        displayedWeek = prevWeek
                                        dragOffset.snapTo(0f)
                                        onPreviousWeek()
                                    } finally {
                                        isTransitioning = false
                                    }
                                }
                            } else {
                                coroutineScope.launch {
                                    dragOffset.animateTo(0f, spring(dampingRatio = 0.85f, stiffness = 500f))
                                }
                            }
                        },
                        onDragCancel = {
                            if (!isTransitioning) {
                                coroutineScope.launch {
                                    dragOffset.animateTo(0f, spring(dampingRatio = 0.85f, stiffness = 500f))
                                }
                            }
                        },
                        onHorizontalDrag = { change, dragAmount ->
                            if (isTransitioning) return@detectHorizontalDragGestures
                            change.consume()
                            totalDrag += dragAmount
                            val canGoLeft = displayedWeek < config.totalWeeks
                            val canGoRight = displayedWeek > 1
                            val clamped = when {
                                totalDrag < 0 && !canGoLeft -> totalDrag * 0.35f
                                totalDrag > 0 && !canGoRight -> totalDrag * 0.35f
                                else -> totalDrag.coerceIn(-gridWidthPx, gridWidthPx)
                            }
                            coroutineScope.launch {
                                dragOffset.snapTo(clamped)
                            }
                        }
                    )
                }
        ) {
            // Header row containing month label and day headers
            Row(
                Modifier.fillMaxWidth().height(headerHeight),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(modifier = Modifier.width(rulerWidth)) {
                    val monthNum = displayedWeekSchedule.monday.monthValue
                    TextButton(
                        onClick = onWeekTitleClick,
                        modifier = Modifier.fillMaxWidth().testTag("week_month_label"),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                    ) {
                        AnimatedContent(
                            targetState = monthNum,
                            transitionSpec = {
                                (fadeIn(animationSpec = tween(200)) + scaleIn(initialScale = 0.88f, animationSpec = tween(200)))
                                    .togetherWith(fadeOut(animationSpec = tween(160)) + scaleOut(targetScale = 1.1f, animationSpec = tween(160)))
                            },
                            label = "week_month_transition",
                        ) { m ->
                            Text(
                                "${m}\n月",
                                textAlign = TextAlign.Center,
                                fontWeight = FontWeight.Bold,
                                color = if (displayOptions.wallpaperPath != null && displayOptions.isWallpaperDark) {
                                    Color.White.copy(alpha = 0.9f)
                                } else {
                                    MaterialTheme.colorScheme.primary
                                },
                                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 13.sp),
                            )
                        }
                    }
                    if (!effectiveShowWeekend && hasWeekendCourses) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .offset(x = (-2).dp, y = 2.dp)
                                .background(
                                    MaterialTheme.colorScheme.error,
                                    shape = RoundedCornerShape(4.dp),
                                )
                                .padding(horizontal = 3.dp, vertical = 1.dp)
                                .testTag("weekend_course_badge"),
                        ) {
                            Text(
                                "末",
                                color = MaterialTheme.colorScheme.onError,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                lineHeight = 10.sp,
                            )
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight().clipToBounds()) {
                    // 位移只在绘制阶段读取；这里只跟随「拖动方向」重组（P2-38）
                    val dragDirection by remember {
                        derivedStateOf {
                            when {
                                dragOffset.value < 0f -> -1
                                dragOffset.value > 0f -> 1
                                else -> 0
                            }
                        }
                    }
                    // 当前周日期
                    WeekHeaderRow(
                        schedule = displayedWeekSchedule,
                        firstWeekMonday = config.firstWeekMonday,
                        today = today,
                        dayWidth = dayWidth,
                        compactHeader = compactHeader,
                        displayOptions = effectiveDisplayOptions,
                        isCurrentPage = true,
                        modifier = Modifier.fillMaxWidth().fillMaxHeight().graphicsLayer { translationX = dragOffset.value }
                            .testTag("week_header"),
                    )
                    // 向左拖动时右侧滑入的下一周日期
                    if (dragDirection < 0 && nextWeekSchedule != null) {
                        WeekHeaderRow(
                            schedule = nextWeekSchedule ?: displayedWeekSchedule,
                            firstWeekMonday = config.firstWeekMonday,
                            today = today,
                            dayWidth = dayWidth,
                            compactHeader = compactHeader,
                            displayOptions = effectiveDisplayOptions,
                            isCurrentPage = false,
                            modifier = Modifier.fillMaxWidth().fillMaxHeight()
                                .graphicsLayer { translationX = dragOffset.value + gridWidthPx },
                        )
                    }
                    // 向右拖动时左侧滑入的上一周日期
                    if (dragDirection > 0 && previousWeekSchedule != null) {
                        WeekHeaderRow(
                            schedule = previousWeekSchedule ?: displayedWeekSchedule,
                            firstWeekMonday = config.firstWeekMonday,
                            today = today,
                            dayWidth = dayWidth,
                            compactHeader = compactHeader,
                            displayOptions = effectiveDisplayOptions,
                            isCurrentPage = false,
                            modifier = Modifier.fillMaxWidth().fillMaxHeight()
                                .graphicsLayer { translationX = dragOffset.value - gridWidthPx },
                        )
                    }
                }
            }

            // Grid body
            Row(
                Modifier.fillMaxWidth().weight(1f).verticalScroll(vertical).testTag("week_body_scroll"),
            ) {
                // Left ruler column
                Column(Modifier.width(rulerWidth)) {
                    repeat(config.totalSections) { index ->
                        val sectionNumber = index + 1
                        val interval = ScheduleDisplayDefaults.forSection(config, sectionNumber)
                        val isActiveSection = timeIndicator?.activeSection == sectionNumber
                        Column(
                            Modifier.height(rowHeight).fillMaxWidth().padding(top = 5.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            val sectionNumColor = when {
                                isActiveSection -> MaterialTheme.colorScheme.onPrimary
                                displayOptions.wallpaperPath != null -> if (displayOptions.isWallpaperDark) Color.White.copy(alpha = 0.92f) else Color.Black.copy(alpha = 0.85f)
                                else -> MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f)
                            }
                            val sectionTimeColor = when {
                                isActiveSection -> MaterialTheme.colorScheme.primary
                                displayOptions.wallpaperPath != null -> if (displayOptions.isWallpaperDark) Color.White.copy(alpha = 0.72f) else Color.Black.copy(alpha = 0.65f)
                                else -> MaterialTheme.colorScheme.outline
                            }
                            Box(
                                modifier = if (isActiveSection) {
                                    Modifier
                                        .background(MaterialTheme.colorScheme.primary, CircleShape)
                                        .padding(horizontal = 6.dp, vertical = 1.dp)
                                        .testTag("active_section_badge_$sectionNumber")
                                } else {
                                    Modifier
                                },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    "$sectionNumber",
                                    fontWeight = if (isActiveSection) FontWeight.Bold else FontWeight.SemiBold,
                                    color = sectionNumColor,
                                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
                                )
                            }
                            Text(
                                interval?.let { "${it.start.format(timeFormat)}\n${it.end.format(timeFormat)}" } ?: "—",
                                modifier = Modifier.testTag("section_time_$sectionNumber"),
                                textAlign = TextAlign.Center,
                                color = sectionTimeColor,
                                style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 11.sp),
                            )
                        }
                    }
                }

                // Main grid area with real-time finger-synchronized drag gestures
                Box(
                    Modifier.weight(1f).height(gridHeight).clipToBounds()
                ) {
                    // 位移只在绘制阶段读取，避免拖拽每帧触发整周重组（P2-38）
                    val dragDirection by remember {
                        derivedStateOf {
                            when {
                                dragOffset.value < 0f -> -1
                                dragOffset.value > 0f -> 1
                                else -> 0
                            }
                        }
                    }

                    // 当前周网格及课程
                    Box(Modifier.fillMaxSize().graphicsLayer { translationX = dragOffset.value }) {
                        WeekScheduleContent(
                            schedule = displayedWeekSchedule,
                            today = today,
                            config = config,
                            dayWidth = dayWidth,
                            rowHeight = rowHeight,
                            gridWidth = gridWidth,
                            gridHeight = gridHeight,
                            displayOptions = effectiveDisplayOptions,
                            unfinishedTaskCounts = unfinishedTaskCounts,
                            timeIndicator = timeIndicator,
                            isCurrentPage = true,
                            onCourseClick = onCourseClick,
                            onEmptySlotClick = onEmptySlotClick,
                            onOverlappingClick = { overlappingCourses = it },
                        )
                    }

                    // 向左拖动时右侧滑入的下一周网格及课程
                    if (dragDirection < 0 && nextWeekSchedule != null) {
                        Box(Modifier.fillMaxSize().graphicsLayer { translationX = dragOffset.value + gridWidthPx }) {
                            WeekScheduleContent(
                                schedule = nextWeekSchedule ?: displayedWeekSchedule,
                                today = today,
                                config = config,
                                dayWidth = dayWidth,
                                rowHeight = rowHeight,
                                gridWidth = gridWidth,
                                gridHeight = gridHeight,
                                displayOptions = effectiveDisplayOptions,
                                unfinishedTaskCounts = unfinishedTaskCounts,
                                timeIndicator = null,
                                isCurrentPage = false,
                                onCourseClick = onCourseClick,
                                onEmptySlotClick = { _, _ -> },
                                onOverlappingClick = { overlappingCourses = it },
                            )
                        }
                    }

                    // 向右拖动时左侧滑入的上一周网格及课程
                    if (dragDirection > 0 && previousWeekSchedule != null) {
                        Box(Modifier.fillMaxSize().graphicsLayer { translationX = dragOffset.value - gridWidthPx }) {
                            WeekScheduleContent(
                                schedule = previousWeekSchedule ?: displayedWeekSchedule,
                                today = today,
                                config = config,
                                dayWidth = dayWidth,
                                rowHeight = rowHeight,
                                gridWidth = gridWidth,
                                gridHeight = gridHeight,
                                displayOptions = effectiveDisplayOptions,
                                unfinishedTaskCounts = unfinishedTaskCounts,
                                timeIndicator = null,
                                isCurrentPage = false,
                                onCourseClick = onCourseClick,
                                onEmptySlotClick = { _, _ -> },
                                onOverlappingClick = { overlappingCourses = it },
                            )
                        }
                    }
                }
            }
        }
    }

    overlappingCourses?.let { courses ->
        AlertDialog(
            onDismissRequest = { overlappingCourses = null },
            shape = RoundedCornerShape(24.dp),
            title = {
                Text(
                    "同一时段有${courses.size}门课程",
                    fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium,
                )
            },
            text = {
                LazyColumn(
                    Modifier.heightIn(max = 360.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(courses, key = { it.id }) { course ->
                        val courseSlot = ScheduleRules.determineCourseSlotState(displayedWeek, course.weeks)
                        Surface(
                            onClick = { overlappingCourses = null; onCourseClick(course.id) },
                            shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.surfaceContainerLow,
                            modifier = Modifier.fillMaxWidth().testTag("conflict_course_${course.id}"),
                        ) {
                            Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(course.name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                                    if (courseSlot is CourseSlotState.INACTIVE) {
                                        Text(
                                            "非本周",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Bold,
                                            color = MaterialTheme.colorScheme.outline,
                                            modifier = Modifier.padding(start = 6.dp),
                                        )
                                    }
                                }
                                val loc = course.location ?: "地点未提供"
                                val extra = if (courseSlot is CourseSlotState.INACTIVE) " · ${courseSlot.notice}" else ""
                                Text(
                                    "$loc$extra",
                                    color = MaterialTheme.colorScheme.outline,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { overlappingCourses = null }) {
                    Text("关闭", fontWeight = FontWeight.SemiBold)
                }
            },
        )
    }
}

@Composable
internal fun WeekHeaderRow(
    schedule: WeekSchedule,
    firstWeekMonday: LocalDate,
    today: LocalDate,
    dayWidth: Dp,
    compactHeader: Boolean,
    displayOptions: ScheduleDisplayOptions,
    isCurrentPage: Boolean,
    modifier: Modifier = Modifier,
) {
    val displayedDays = remember(schedule.week, firstWeekMonday, displayOptions.showWeekend, displayOptions.firstDayOfWeek) {
        calculateDisplayedDays(
            firstWeekMonday = firstWeekMonday,
            weekNum = schedule.week,
            showWeekend = displayOptions.showWeekend,
            firstDayOfWeek = displayOptions.firstDayOfWeek,
        )
    }
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        displayedDays.forEach { dayItem ->
            val label = if (compactHeader) dayItem.label.removePrefix(stringResource(R.string.week_grid_header_001)) else dayItem.label
            val dateLabel = if (compactHeader) "${dayItem.date.dayOfMonth}"
                else "%02d-%02d".format(dayItem.date.monthValue, dayItem.date.dayOfMonth)
            val isToday = dayItem.date == today
            val headerColor = if (isToday) {
                MaterialTheme.colorScheme.onPrimaryContainer
            } else if (displayOptions.wallpaperPath != null) {
                if (displayOptions.isWallpaperDark) Color.White.copy(alpha = 0.92f) else Color.Black.copy(alpha = 0.85f)
            } else {
                MaterialTheme.colorScheme.onSurface
            }

            Text(
                "$label\n$dateLabel",
                Modifier.width(dayWidth)
                    .background(
                        if (isToday) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                        shape = RoundedCornerShape(8.dp),
                    )
                    .padding(vertical = 5.dp)
                    .then(if (isCurrentPage) Modifier.testTag("day_${dayItem.dayOfWeek}") else Modifier),
                textAlign = TextAlign.Center,
                maxLines = 2,
                fontWeight = if (isToday) FontWeight.Bold else FontWeight.Medium,
                color = headerColor,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
            )
        }
    }
}
