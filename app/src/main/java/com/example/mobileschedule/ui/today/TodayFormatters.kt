package com.example.mobileschedule.ui.today

import com.example.mobileschedule.data.model.CourseTask
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

private val taskTimeFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
private val taskDateFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("M月d日")

/**
 * 把课程待办的截止时间格式化成今日页的一行提示。
 *
 * 返回「文案 + 是否需要注意」；[now] 只在测试里显式传入，生产调用使用系统当前时间。
 */
internal fun formatTodayTaskNotice(
    task: CourseTask,
    now: LocalDateTime = LocalDateTime.now(),
): Pair<String, Boolean> {
    val deadline = Instant.ofEpochMilli(task.deadlineEpochMillis)
        .atZone(ZoneId.systemDefault())
        .toLocalDateTime()
    val today = now.toLocalDate()
    val deadlineDate = deadline.toLocalDate()
    val daysDiff = ChronoUnit.DAYS.between(today, deadlineDate)
    val isPast = deadline.isBefore(now)
    val timeStr = deadline.format(taskTimeFormatter)

    val text = when {
        isPast -> "${task.title} · 已逾期"
        daysDiff == 0L -> "${task.title} · 今天 $timeStr 截止"
        daysDiff == 1L -> "${task.title} · 明天截止"
        daysDiff == 2L -> "${task.title} · 后天截止"
        daysDiff in 3..7 -> "${task.title} · ${daysDiff}天后截止"
        else -> "${task.title} · ${deadline.format(taskDateFormatter)}截止"
    }
    return Pair(text, isPast || daysDiff <= 1L)
}
