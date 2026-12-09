package com.example.mobileschedule.ui.schedule

import com.example.mobileschedule.data.model.SemesterConfig
import java.time.LocalTime
import java.time.temporal.ChronoUnit

internal data class CurrentTimeIndicator(
    /** 1-based section index currently in progress or immediately upcoming. */
    val activeSection: Int?,
    /** Vertical position in section units (0.0 = top of section 1, totalSections = bottom of last section). */
    val sectionPosition: Float,
    /** True when [now] falls directly inside a class section interval. */
    val isInClassSection: Boolean,
)

/**
 * Computes the vertical position of the current-time hairline in the week grid
 * using configured semester section times (or default display times when unconfigured).
 */
internal object ScheduleTimeIndicatorHelper {

    fun compute(now: LocalTime, config: SemesterConfig): CurrentTimeIndicator? {
        val intervals = (1..config.totalSections).mapNotNull { section ->
            ScheduleDisplayDefaults.forSection(config, section)?.let { section to it }
        }
        if (intervals.isEmpty()) return null

        val first = intervals.first()
        val last = intervals.last()
        if (now.isBefore(first.second.start) || now.isAfter(last.second.end)) {
            return null
        }

        // Direct match inside a section
        for ((section, interval) in intervals) {
            if (!now.isBefore(interval.start) && !now.isAfter(interval.end)) {
                val totalMinutes = ChronoUnit.MINUTES.between(interval.start, interval.end).coerceAtLeast(1)
                val elapsed = ChronoUnit.MINUTES.between(interval.start, now).coerceIn(0, totalMinutes)
                val fraction = elapsed.toFloat() / totalMinutes.toFloat()
                return CurrentTimeIndicator(
                    activeSection = section,
                    sectionPosition = (section - 1) + fraction,
                    isInClassSection = true,
                )
            }
        }

        // Between two sections (break / lunch / dinner)
        for (i in 0 until intervals.lastIndex) {
            val (prevSection, prevInterval) = intervals[i]
            val (nextSection, nextInterval) = intervals[i + 1]
            if (now.isAfter(prevInterval.end) && now.isBefore(nextInterval.start)) {
                val gapMinutes = ChronoUnit.MINUTES.between(prevInterval.end, nextInterval.start).coerceAtLeast(1)
                val elapsed = ChronoUnit.MINUTES.between(prevInterval.end, now).coerceIn(0, gapMinutes)
                val ratio = elapsed.toFloat() / gapMinutes.toFloat()
                // 行高按节次均分且相邻行首尾相接：课间没有纵向空间，时间线只能停在两行的分界线上，
                // 因此相邻节次（nextSection - prevSection == 1）时位置恒为 prevSection，这是几何结果而非卡死。
                // 若中间有节次未配置时间（例如只有 4 节和 6 节），才会按时间在空出来的行间插值。
                val gapTop = prevSection.toFloat()
                val gapBottom = (nextSection - 1).toFloat()
                val position = gapTop + (gapBottom - gapTop) * ratio
                return CurrentTimeIndicator(
                    activeSection = null,
                    sectionPosition = position.coerceIn(0f, config.totalSections.toFloat()),
                    isInClassSection = false,
                )
            }
        }

        return null
    }
}
