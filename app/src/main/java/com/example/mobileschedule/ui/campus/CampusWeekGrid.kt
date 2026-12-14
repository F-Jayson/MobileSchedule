package com.example.mobileschedule.ui.campus

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.data.campus.CampusForecastCourse
import com.example.mobileschedule.data.campus.CampusRoomSlot
import com.example.mobileschedule.data.campus.CampusScheduleCourse
import com.example.mobileschedule.data.campus.CampusWeekFormatter
import com.example.mobileschedule.data.rules.ScheduleRules
import com.example.mobileschedule.ui.theme.CourseColorTheme
import com.example.mobileschedule.ui.theme.LocalIsDarkTheme
import java.time.format.DateTimeFormatter

/**
 * 全校 / 教室 / 前瞻课表共用的只读周课表网格。
 *
 * 视觉与课表首页（`ScheduleScreen.kt`）保持一致：固定星期栏、左侧 12 节时间轴、
 * 柔和网格线以及圆角彩色课程胶囊（课程胶囊顶部不再绘制彩色横线）。
 *
 * 本文件内只做展示，不提供任何校园课表导入 / 上传入口。
 */

/** 网格固定显示 12 节，与课表首页一致。 */
internal const val CAMPUS_GRID_SECTIONS: Int = 12

/** 左侧时间轴宽度，与课表首页的 `sectionWidth` 一致。 */
private val CampusGridRulerWidth: Dp = 40.dp

/** 单节行高，取值在课表首页 52.dp ~ 72.dp 的区间内。 */
private val CampusGridRowHeight: Dp = 66.dp

/**
 * 2 门重叠课程并排放置所需的最小日列宽。
 * 列宽不足时退化为「此时段有 N 门课」汇总卡片，避免胶囊被压到无法阅读。
 */
internal val CAMPUS_GRID_SPLIT_MIN_DAY_WIDTH: Dp = 76.dp

private val campusTimeFormat: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

/** 只读网格中的一门课程（三个标签页共用的通用结构）。 */
data class CampusGridCourseItem(
    val id: String,
    val title: String,
    val subtitle: String? = null,
    val teacher: String? = null,
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
    val weeks: List<Int> = emptyList(),
    /** 紧凑徽章，例如前瞻课表的「共修」/「选修」，教室课表的「3班合班」。 */
    val badgeText: String? = null,
    /** 详情弹窗中的扩展信息（完整合班名单、共修比例、来源班级等）。 */
    val detailLines: List<Pair<String, String>> = emptyList(),
) {
    val normalizedStartSection: Int get() = startSection.coerceIn(1, CAMPUS_GRID_SECTIONS)

    val normalizedEndSection: Int get() = endSection.coerceIn(normalizedStartSection, CAMPUS_GRID_SECTIONS)

    val sectionSpan: Int get() = normalizedEndSection - normalizedStartSection + 1

    val sectionLabel: String
        get() = if (normalizedEndSection <= normalizedStartSection) {
            "第 $normalizedStartSection 节"
        } else {
            "第 $normalizedStartSection–$normalizedEndSection 节"
        }

    /** 该课程是否在 [week] 上课；`week == null`（全部周）或周次未标注时视为上课。 */
    fun activeInWeek(week: Int?): Boolean = week == null || weeks.isEmpty() || weeks.contains(week)
}

/** 同一天中时间相互重叠的课程聚成一个网格簇。 */
internal data class CampusGridCluster(
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
    val items: List<CampusGridCourseItem>,
) {
    val sectionSpan: Int get() = endSection - startSection + 1

    val overlapCount: Int get() = items.size

    val isOverlap: Boolean get() = items.size > 1
}

/** 网格簇的渲染方式。 */
internal enum class CampusGridClusterMode {
    /** 单门课程，占满整个日列宽度。 */
    SINGLE,

    /** 2 门重叠课程左右分栏并排。 */
    SPLIT,

    /** 3 门及以上重叠（或列宽不足）时合并为汇总提示卡。 */
    SUMMARY,
}

/** 网格实际展示的星期列：数据含周末排课或用户勾选「周末」时展示 7 列。 */
internal fun campusGridDays(showWeekend: Boolean, hasWeekendCourses: Boolean): List<Int> =
    if (showWeekend || hasWeekendCourses) (1..7).toList() else (1..5).toList()

/**
 * 按「星期 + 重叠时段」把课程聚合成网格簇（纯函数，便于单元测试）。
 *
 * - 过滤非法星期、被隐藏的课程，以及不属于 [week] 的课程；
 * - 同一天内按起始节次排序，与上一簇时间重叠则合并（与课表首页 `buildWeekGridSlots` 语义一致）。
 */
internal fun buildCampusGridClusters(
    items: List<CampusGridCourseItem>,
    week: Int? = null,
    hiddenIds: Set<String> = emptySet(),
): List<CampusGridCluster> {
    val filtered = items.asSequence()
        .filter { it.dayOfWeek in 1..7 }
        .filter { it.id !in hiddenIds }
        .filter { it.activeInWeek(week) }
        .toList()

    return filtered.groupBy { it.dayOfWeek }
        .toSortedMap()
        .flatMap { (day, dayItems) ->
            val clusters = mutableListOf<CampusGridCluster>()
            dayItems.sortedWith(
                compareBy<CampusGridCourseItem> { it.normalizedStartSection }
                    .thenBy { it.normalizedEndSection }
                    .thenBy { it.id },
            ).forEach { item ->
                val previous = clusters.lastOrNull()
                if (previous != null && item.normalizedStartSection <= previous.endSection) {
                    clusters[clusters.lastIndex] = previous.copy(
                        endSection = maxOf(previous.endSection, item.normalizedEndSection),
                        items = previous.items + item,
                    )
                } else {
                    clusters += CampusGridCluster(
                        dayOfWeek = day,
                        startSection = item.normalizedStartSection,
                        endSection = item.normalizedEndSection,
                        items = listOf(item),
                    )
                }
            }
            clusters
        }
}

/** 决定单个网格簇的渲染方式（纯函数，便于单元测试）。 */
internal fun campusGridClusterMode(
    cluster: CampusGridCluster,
    allowSideBySide: Boolean = true,
): CampusGridClusterMode = when {
    cluster.items.size <= 1 -> CampusGridClusterMode.SINGLE
    cluster.items.size == 2 && allowSideBySide -> CampusGridClusterMode.SPLIT
    else -> CampusGridClusterMode.SUMMARY
}

/** 仅保留多班共修课程的过滤（前瞻课表「仅看多班共修」开关）。 */
internal fun filterCampusGridItemsByBadge(
    items: List<CampusGridCourseItem>,
    badgeText: String?,
): List<CampusGridCourseItem> = if (badgeText == null) items else items.filter { it.badgeText == badgeText }

/**
 * 只读周课表网格。
 *
 * 结构严格为：外层普通 `Column` → `Modifier.weight(1f)` → 唯一的 `verticalScroll`。
 * 网格内部**不使用** `LazyColumn`，避免 Compose 嵌套滚动崩溃。
 */
@Composable
fun CampusWeekGrid(
    items: List<CampusGridCourseItem>,
    modifier: Modifier = Modifier,
    week: Int? = null,
    showWeekend: Boolean = false,
    resetKey: Any? = null,
    emptyText: String = "所选周次没有课程安排",
) {
    val isDark = LocalIsDarkTheme.current
    var hiddenIds by remember(resetKey) { mutableStateOf(emptySet<String>()) }
    var detailCourse by remember(resetKey) { mutableStateOf<CampusGridCourseItem?>(null) }
    var overlapCluster by remember(resetKey) { mutableStateOf<CampusGridCluster?>(null) }

    val hasWeekendCourses = remember(items) { items.any { it.dayOfWeek in 6..7 } }
    val days = remember(showWeekend, hasWeekendCourses) { campusGridDays(showWeekend, hasWeekendCourses) }
    val clusters = remember(items, week, hiddenIds) {
        buildCampusGridClusters(items = items, week = week, hiddenIds = hiddenIds)
    }
    val visibleClusters = remember(clusters, days) { clusters.filter { it.dayOfWeek in days } }
    val hiddenCount = remember(items, hiddenIds) { hiddenIds.count { id -> items.any { it.id == id } } }
    val scrollState = rememberScrollState()

    Column(modifier = modifier.fillMaxSize().testTag("campus_week_grid")) {
        if (hiddenCount > 0) {
            HiddenCoursesBar(
                hiddenCount = hiddenCount,
                onRestore = { hiddenIds = emptySet() },
            )
        }
        WeekdayHeaderRow(days = days)
        Row(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(scrollState)
                .testTag("campus_week_grid_scroll"),
        ) {
            Column(Modifier.width(CampusGridRulerWidth)) {
                repeat(CAMPUS_GRID_SECTIONS) { index ->
                    SectionRulerCell(section = index + 1)
                }
            }
            BoxWithConstraints(
                Modifier
                    .weight(1f)
                    .height(CampusGridRowHeight * CAMPUS_GRID_SECTIONS),
            ) {
                val dayWidth: Dp = maxWidth / days.size.coerceAtLeast(1)
                val allowSideBySide = dayWidth >= CAMPUS_GRID_SPLIT_MIN_DAY_WIDTH
                CampusGridLines(dayCount = days.size, dayWidth = dayWidth)
                visibleClusters.forEach { cluster ->
                    val columnIndex = days.indexOf(cluster.dayOfWeek)
                    if (columnIndex >= 0) {
                        ClusterCell(
                            cluster = cluster,
                            columnIndex = columnIndex,
                            dayWidth = dayWidth,
                            isDark = isDark,
                            allowSideBySide = allowSideBySide,
                            onCourseClick = { detailCourse = it },
                            onOverlapClick = { overlapCluster = cluster },
                        )
                    }
                }
                if (visibleClusters.isEmpty()) {
                    EmptyGridHint(text = emptyText)
                }
            }
        }
    }

    // 课程详情：展示完整课程名、星期与节次、周次、地点、教师以及扩展信息，并提供临时隐藏入口。
    detailCourse?.let { course ->
        CampusCourseDetailDialog(
            item = course,
            isDark = isDark,
            onDismiss = { detailCourse = null },
            onHide = {
                hiddenIds = hiddenIds + course.id
                detailCourse = null
            },
        )
    }

    // 多门重叠：先列出该时段所有课程，再逐门打开详情。
    overlapCluster?.let { cluster ->
        CampusOverlapDialog(
            cluster = cluster,
            onDismiss = { overlapCluster = null },
            onCourseSelected = { course ->
                overlapCluster = null
                detailCourse = course
            },
        )
    }
}

@Composable
private fun HiddenCoursesBar(hiddenCount: Int, onRestore: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Surface(
            shape = RoundedCornerShape(999.dp),
            color = MaterialTheme.colorScheme.secondaryContainer,
            modifier = Modifier.testTag("campus_week_grid_hidden_bar"),
        ) {
            Row(
                Modifier.padding(start = 8.dp, end = 2.dp, top = 1.dp, bottom = 1.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "已隐藏 $hiddenCount 门",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                    color = MaterialTheme.colorScheme.onSecondaryContainer,
                )
                Text(
                    "· 恢复",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .testTag("campus_week_grid_restore_hidden")
                        .clickable(onClick = onRestore)
                        .padding(horizontal = 6.dp, vertical = 3.dp),
                )
            }
        }
    }
}

@Composable
private fun WeekdayHeaderRow(days: List<Int>) {
    Row(
        Modifier.fillMaxWidth().testTag("campus_week_grid_header"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(CampusGridRulerWidth))
        days.forEach { day ->
            Text(
                CampusWeekFormatter.dayLabel(day).removePrefix("周"),
                Modifier
                    .weight(1f)
                    .padding(vertical = 5.dp),
                textAlign = TextAlign.Center,
                maxLines = 1,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
            )
        }
    }
}

@Composable
private fun SectionRulerCell(section: Int) {
    val interval = ScheduleRules.defaultSectionTimes.getOrNull(section - 1)
    Column(
        Modifier.height(CampusGridRowHeight).fillMaxWidth().padding(top = 5.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            "$section",
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.8f),
            style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp),
        )
        Text(
            interval?.let { "${it.start.format(campusTimeFormat)}\n${it.end.format(campusTimeFormat)}" } ?: "—",
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.outline,
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 11.sp),
        )
    }
}

@Composable
private fun CampusGridLines(dayCount: Int, dayWidth: Dp) {
    val lineColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.42f)
    val periodDividerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.26f)
    Canvas(Modifier.fillMaxSize()) {
        for (day in 0..dayCount) {
            val x = dayWidth.toPx() * day
            drawLine(lineColor, Offset(x, 0f), Offset(x, size.height), 0.75.dp.toPx())
        }
        for (section in 0..CAMPUS_GRID_SECTIONS) {
            val y = CampusGridRowHeight.toPx() * section
            val isPeriodBoundary = section == 4 || section == 8
            drawLine(
                color = if (isPeriodBoundary) periodDividerColor else lineColor,
                start = Offset(0f, y),
                end = Offset(size.width, y),
                strokeWidth = if (isPeriodBoundary) 1.4.dp.toPx() else 0.75.dp.toPx(),
            )
        }
    }
}

@Composable
private fun EmptyGridHint(text: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = 0.9f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
            modifier = Modifier.padding(top = 28.dp).testTag("campus_week_grid_empty"),
        ) {
            Text(
                text,
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun ClusterCell(
    cluster: CampusGridCluster,
    columnIndex: Int,
    dayWidth: Dp,
    isDark: Boolean,
    allowSideBySide: Boolean,
    onCourseClick: (CampusGridCourseItem) -> Unit,
    onOverlapClick: () -> Unit,
) {
    val top = CampusGridRowHeight * (cluster.startSection - 1) + 2.dp
    val height = CampusGridRowHeight * cluster.sectionSpan - 4.dp
    val left = dayWidth * columnIndex + 1.5.dp
    when (campusGridClusterMode(cluster, allowSideBySide)) {
        CampusGridClusterMode.SINGLE -> {
            val item = cluster.items.first()
            CampusGridCourseCard(
                item = item,
                isDark = isDark,
                modifier = Modifier
                    .offset(x = left, y = top)
                    .width(dayWidth - 3.dp)
                    .height(height),
                onClick = { onCourseClick(item) },
            )
        }

        CampusGridClusterMode.SPLIT -> {
            cluster.items.take(2).forEachIndexed { lane, item ->
                CampusGridCourseCard(
                    item = item,
                    isDark = isDark,
                    modifier = Modifier
                        .offset(x = left + (dayWidth / 2) * lane, y = top)
                        .width(dayWidth / 2 - 3.dp)
                        .height(height),
                    onClick = { onCourseClick(item) },
                )
            }
        }

        CampusGridClusterMode.SUMMARY -> {
            CampusOverlapSummaryCard(
                cluster = cluster,
                // 3 门及以上重叠常跨越多节，给汇总卡一个最小可读高度。
                minimumHeight = height,
                modifier = Modifier
                    .offset(x = left, y = top)
                    .width(dayWidth - 3.dp),
                onClick = onOverlapClick,
            )
        }
    }
}

@Composable
private fun CampusGridCourseCard(
    item: CampusGridCourseItem,
    isDark: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val palette = CourseColorTheme.forCourse(item.title, isDark = isDark, colorIndex = null)
    val description = buildString {
        append(CampusWeekFormatter.dayLabel(item.dayOfWeek))
        append("，")
        append(item.sectionLabel)
        append("，")
        append(item.title)
        item.subtitle?.takeIf { it.isNotBlank() }?.let { append("，").append(it) }
        item.teacher?.takeIf { it.isNotBlank() }?.let { append("，").append(it) }
    }
    // 课程胶囊不再绘制顶部彩色横线，内边距四边统一为 4.dp。
    Card(
        modifier = modifier
            .testTag("campus_grid_course_${item.id}")
            .clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = description },
        shape = RoundedCornerShape(10.dp),
        colors = CardDefaults.cardColors(
            containerColor = palette.container,
            contentColor = palette.onContainer,
        ),
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            Text(
                item.title.ifBlank { "未命名课程" },
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
                fontWeight = FontWeight.SemiBold,
                color = palette.onContainer,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
            )
            item.subtitle?.takeIf { it.isNotBlank() }?.let { subtitle ->
                Text(
                    subtitle,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    color = palette.secondaryText,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 11.sp),
                )
            }
            item.teacher?.takeIf { it.isNotBlank() }?.let { teacher ->
                Text(
                    teacher,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    color = palette.secondaryText,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                )
            }
            item.badgeText?.takeIf { it.isNotBlank() }?.let { badge ->
                Text(
                    badge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.Bold,
                    color = palette.accent,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 8.sp, lineHeight = 10.sp),
                )
            }
        }
    }
}

@Composable
private fun CampusOverlapSummaryCard(
    cluster: CampusGridCluster,
    minimumHeight: Dp,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Card(
        modifier = modifier
            .height(if (minimumHeight > 44.dp) minimumHeight else 44.dp)
            .testTag("campus_grid_overlap_${cluster.dayOfWeek}_${cluster.startSection}")
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(10.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.85f),
            contentColor = MaterialTheme.colorScheme.onErrorContainer,
        ),
    ) {
        Column(
            Modifier.fillMaxSize().padding(horizontal = 4.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            Text(
                "此时段有 ${cluster.overlapCount} 门课",
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onErrorContainer,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp, lineHeight = 12.sp),
            )
            Text(
                "· 点击查看",
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.onErrorContainer.copy(alpha = 0.8f),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
            )
        }
    }
}

@Composable
private fun CampusOverlapDialog(
    cluster: CampusGridCluster,
    onDismiss: () -> Unit,
    onCourseSelected: (CampusGridCourseItem) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("campus_grid_overlap_dialog"),
        shape = RoundedCornerShape(22.dp),
        title = {
            Text(
                "${CampusWeekFormatter.dayLabel(cluster.dayOfWeek)} 第 ${cluster.startSection}–${cluster.endSection} 节有 ${cluster.overlapCount} 门课程",
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleSmall,
            )
        },
        text = {
            Column(
                Modifier
                    .verticalScroll(rememberScrollState())
                    .testTag("campus_grid_overlap_list"),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                cluster.items.forEach { item ->
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("campus_grid_overlap_item_${item.id}")
                            .clickable { onCourseSelected(item) },
                    ) {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                            Text(
                                item.title.ifBlank { "未命名课程" },
                                fontWeight = FontWeight.SemiBold,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            Text(
                                listOfNotNull(
                                    item.sectionLabel,
                                    item.subtitle?.takeIf { it.isNotBlank() },
                                    item.teacher?.takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
    )
}

@Composable
private fun CampusCourseDetailDialog(
    item: CampusGridCourseItem,
    isDark: Boolean,
    onDismiss: () -> Unit,
    onHide: () -> Unit,
) {
    val palette = CourseColorTheme.forCourse(item.title, isDark = isDark, colorIndex = null)
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("campus_grid_course_dialog"),
        shape = RoundedCornerShape(22.dp),
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    item.title.ifBlank { "未命名课程" },
                    fontWeight = FontWeight.Bold,
                    style = MaterialTheme.typography.titleMedium,
                )
                item.badgeText?.takeIf { it.isNotBlank() }?.let { badge ->
                    Text(
                        badge,
                        fontWeight = FontWeight.Bold,
                        color = palette.accent,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        },
        text = {
            Column(
                Modifier
                    .verticalScroll(rememberScrollState())
                    .testTag("campus_grid_course_detail"),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                CampusDetailRow(
                    "星期与节次",
                    "${CampusWeekFormatter.dayLabel(item.dayOfWeek)} · ${item.sectionLabel}",
                )
                CampusDetailRow("上课周次", CampusWeekFormatter.format(item.weeks))
                item.subtitle?.takeIf { it.isNotBlank() }?.let { CampusDetailRow("地点 / 班级", it.removePrefix("@")) }
                item.teacher?.takeIf { it.isNotBlank() }?.let { CampusDetailRow("教师", it) }
                item.detailLines.forEach { (label, value) ->
                    if (value.isNotBlank()) CampusDetailRow(label, value)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
        dismissButton = {
            TextButton(onClick = onHide, modifier = Modifier.testTag("campus_grid_hide_course")) {
                Text("隐藏此课程")
            }
        },
    )
}

@Composable
private fun CampusDetailRow(label: String, value: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.outline,
        )
        Text(
            value,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

/**
 * 网格顶栏：周次筛选条 + 可选的额外筛选芯片 + 周末开关。
 * 横向芯片行独立滚动，不与外侧网格滚动嵌套。
 */
@Composable
fun CampusGridToolbar(
    maxWeek: Int,
    selectedWeek: Int?,
    onWeekSelected: (Int?) -> Unit,
    showWeekend: Boolean,
    onShowWeekendChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    weekTestTag: String = "campus_grid_weeks",
    weekendTestTag: String = "campus_grid_weekend",
    extraChips: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            Modifier
                .weight(1f)
                .horizontalScroll(rememberScrollState())
                .testTag(weekTestTag),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            CampusCompactChip(
                selected = selectedWeek == null,
                label = "全部周",
                onClick = { onWeekSelected(null) },
            )
            if (maxWeek > 0) {
                (1..maxWeek.coerceAtMost(30)).forEach { week ->
                    CampusCompactChip(
                        selected = selectedWeek == week,
                        label = "第 $week 周",
                        onClick = { onWeekSelected(week) },
                    )
                }
            }
            extraChips?.invoke()
        }
        CampusCompactChip(
            selected = showWeekend,
            label = "周末",
            onClick = { onShowWeekendChange(!showWeekend) },
            modifier = Modifier.testTag(weekendTestTag),
        )
    }
}

@Composable
private fun CampusCompactChip(
    selected: Boolean,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
        modifier = modifier.clickable(onClick = onClick),
    ) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
            maxLines = 1,
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 供调用方快速判断网格是否需要展示周末列。 */
internal fun campusGridHasWeekendCourses(items: List<CampusGridCourseItem>): Boolean =
    items.any { it.dayOfWeek in 6..7 }

/** 网格周次筛选条的最大周次（课程周次与后端 maxWeek 取大者）。 */
internal fun campusGridMaxWeek(items: List<CampusGridCourseItem>, backendMaxWeek: Int = 0): Int =
    backendMaxWeek.coerceAtLeast(items.flatMap { it.weeks }.maxOrNull() ?: 0)

/** 前瞻课表「多班共修」徽章文本。 */
internal const val CAMPUS_COMMON_BADGE = "共修"

/** 前瞻课表「选修 / 分方向」徽章文本。 */
internal const val CAMPUS_ELECTIVE_BADGE = "选修"

/**
 * 全校课表（单个班级）→ 只读网格课程。
 *
 * 卡片副标题显示 `@教室`，教师单独一行，不额外提供扩展详情。
 */
internal fun campusGridItemsFromClassSchedule(
    courses: List<CampusScheduleCourse>,
): List<CampusGridCourseItem> = courses.mapIndexed { index, course ->
    CampusGridCourseItem(
        id = "class-${course.id.ifBlank { index.toString() }}-${course.dayOfWeek}-" +
            "${course.startSection}-${course.endSection}",
        title = course.name,
        subtitle = course.location?.takeIf { it.isNotBlank() }?.let { "@$it" },
        teacher = course.teacher?.takeIf { it.isNotBlank() },
        dayOfWeek = course.dayOfWeek,
        startSection = course.startSection,
        endSection = course.endSection,
        weeks = course.weeks,
        badgeText = null,
        detailLines = emptyList(),
    )
}

/** 教室课表中的合班摘要，例如「2024软工1班 等3班」。 */
internal fun campusRoomClassSummary(classNames: List<String>): String? {
    val names = classNames.filter { it.isNotBlank() }
    return when {
        names.isEmpty() -> null
        names.size == 1 -> names.first()
        else -> "${names.first()} 等${names.size}班"
    }
}

/**
 * 教室课表（单间教室）→ 只读网格课程。
 *
 * 卡片副标题显示合班摘要、徽章显示「N 班合班」，点击详情展示完整合班名单。
 */
internal fun campusGridItemsFromRoomSlots(
    slots: List<CampusRoomSlot>,
    roomName: String,
): List<CampusGridCourseItem> = slots.mapIndexed { index, slot ->
    val names = slot.classNames.filter { it.isNotBlank() }
    CampusGridCourseItem(
        id = "room-${slot.id.ifBlank { index.toString() }}-${slot.dayOfWeek}-" +
            "${slot.startSection}-${slot.endSection}",
        title = slot.courseName,
        subtitle = campusRoomClassSummary(names),
        teacher = slot.teacher?.takeIf { it.isNotBlank() },
        dayOfWeek = slot.dayOfWeek,
        startSection = slot.startSection,
        endSection = slot.endSection,
        weeks = slot.weeks,
        badgeText = if (names.size > 1) "${names.size}班合班" else null,
        detailLines = buildList {
            if (roomName.isNotBlank()) add("教室" to roomName)
            if (names.isNotEmpty()) add("合班班级（${names.size} 个）" to names.joinToString("、"))
        },
    )
}

/**
 * 前瞻课表 → 只读网格课程。
 *
 * 卡片徽章标注共修 / 选修，详情展示共修比例与来源班级列表。
 */
internal fun campusGridItemsFromForecast(
    courses: List<CampusForecastCourse>,
): List<CampusGridCourseItem> = courses.mapIndexed { index, course ->
    val arrangement = course.arrangement
    CampusGridCourseItem(
        id = "forecast-${course.listKey}#$index",
        title = arrangement.name,
        subtitle = arrangement.location?.takeIf { it.isNotBlank() }?.let { "@$it" },
        teacher = arrangement.teacher?.takeIf { it.isNotBlank() },
        dayOfWeek = arrangement.dayOfWeek,
        startSection = arrangement.startSection,
        endSection = arrangement.endSection,
        weeks = arrangement.weeks,
        badgeText = if (course.isCommonRequired) CAMPUS_COMMON_BADGE else CAMPUS_ELECTIVE_BADGE,
        detailLines = buildList {
            add("共修比例" to course.coverageLabel)
            if (course.sourceClassNames.isNotEmpty()) {
                add("来源班级（${course.sourceClassNames.size} 个）" to course.sourceClassNames.joinToString("、"))
            }
        },
    )
}
