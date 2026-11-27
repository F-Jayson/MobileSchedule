package com.example.mobileschedule.ui.today

import com.example.mobileschedule.data.model.CourseTask
import java.time.LocalTime
import java.time.temporal.ChronoUnit

data class TodayTaskPreview(
    val task: CourseTask,
    val courseName: String,
)

data class TodayBreakGap(
    val minutes: Long,
    val label: String,
    val isLunchOrLongBreak: Boolean,
)

internal object TodayTimelineHelper {

    /** Returns 0f..1f progress for an ongoing class, or null when start/end times are unavailable or invalid. */
    fun calculateClassProgress(
        startTime: LocalTime?,
        endTime: LocalTime?,
        now: LocalTime,
    ): Float? {
        if (startTime == null || endTime == null) return null
        val totalMinutes = ChronoUnit.MINUTES.between(startTime, endTime)
        if (totalMinutes <= 0L) return null
        val elapsed = ChronoUnit.MINUTES.between(startTime, now).coerceIn(0L, totalMinutes)
        return (elapsed.toFloat() / totalMinutes.toFloat()).coerceIn(0f, 1f)
    }

    /** Computes a human-friendly break pill between two consecutive classes if the gap is at least 15 minutes. */
    fun calculateBreakGap(
        previousEnd: LocalTime?,
        nextStart: LocalTime?,
    ): TodayBreakGap? {
        if (previousEnd == null || nextStart == null) return null
        val minutes = ChronoUnit.MINUTES.between(previousEnd, nextStart)
        if (minutes < 15L) return null

        val durationText = formatBreakDuration(minutes)
        val isLunchWindow = previousEnd <= LocalTime.of(12, 30) && nextStart >= LocalTime.of(13, 30)
        val isDinnerWindow = previousEnd <= LocalTime.of(18, 0) && nextStart >= LocalTime.of(18, 30)
        val label = when {
            isLunchWindow -> "午间休息 · $durationText"
            isDinnerWindow -> "晚间休息 · $durationText"
            minutes >= 60L -> "空闲时段 · $durationText"
            else -> "课间休息 · $durationText"
        }
        return TodayBreakGap(
            minutes = minutes,
            label = label,
            isLunchOrLongBreak = isLunchWindow || isDinnerWindow || minutes >= 60L,
        )
    }

    internal fun formatBreakDuration(minutes: Long): String {
        val hours = minutes / 60
        val rem = minutes % 60
        return when {
            hours > 0 && rem > 0 -> "${hours}小时${rem}分钟"
            hours > 0 -> "${hours}小时"
            else -> "${minutes}分钟"
        }
    }
}
