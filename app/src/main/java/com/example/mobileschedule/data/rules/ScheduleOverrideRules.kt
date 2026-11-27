package com.example.mobileschedule.data.rules

import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.WeekPosition
import com.example.mobileschedule.data.model.WeekSchedule
import java.time.LocalDate

/**
 * Pure non-destructive overlay engine that applies single-week course cancellations,
 * temporary room/section reschedules, holiday off-days, and makeup-day swaps on top of
 * immutable imported or manual schedules.
 */
object ScheduleOverrideRules {

    fun applyToDay(
        semesterId: Long,
        config: SemesterConfig,
        date: LocalDate,
        allArrangements: List<CourseArrangement>,
        overrides: List<ScheduleOverride>,
    ): List<CourseArrangement> {
        val semesterOverrides = overrides.filter { it.semesterId == semesterId }
        val position = ScheduleRules.weekPosition(config, date)
        val weekNum = (position as? WeekPosition.InSemester)?.week ?: return emptyList()

        // 1. Check full-day holiday off rule
        if (semesterOverrides.any { it.type == ScheduleOverrideType.HOLIDAY_OFF && it.sourceDate == date }) {
            return emptyList()
        }

        // 2. Check makeup day rule (sourceDate follows mappedDate's schedule)
        val makeupRule = semesterOverrides.firstOrNull {
            it.type == ScheduleOverrideType.MAKEUP_DAY && it.sourceDate == date && it.mappedDate != null
        }
        val effectiveDate = makeupRule?.mappedDate ?: date
        val effectivePosition = ScheduleRules.weekPosition(config, effectiveDate)
        val effectiveWeek = (effectivePosition as? WeekPosition.InSemester)?.week ?: weekNum
        val effectiveDayOfWeek = effectiveDate.dayOfWeek.value

        val rawDayCourses = allArrangements.filter {
            it.semesterId == semesterId && effectiveWeek in it.weeks && it.dayOfWeek == effectiveDayOfWeek
        }.map { course ->
            if (makeupRule != null) course.copy(dayOfWeek = date.dayOfWeek.value) else course
        }

        // 3. Apply per-course single-week overrides (CANCEL_COURSE / RESCHEDULE_COURSE)
        return rawDayCourses.mapNotNull { course ->
            val cancelled = semesterOverrides.any {
                it.type == ScheduleOverrideType.CANCEL_COURSE &&
                    it.targetCourseId == course.id &&
                    it.targetWeek == weekNum
            }
            if (cancelled) return@mapNotNull null

            val rescheduled = semesterOverrides.firstOrNull {
                it.type == ScheduleOverrideType.RESCHEDULE_COURSE &&
                    it.targetCourseId == course.id &&
                    it.targetWeek == weekNum
            }
            if (rescheduled != null) {
                course.copy(
                    location = rescheduled.overrideLocation?.takeIf(String::isNotBlank) ?: course.location,
                    startSection = rescheduled.overrideStartSection?.coerceIn(1, config.totalSections) ?: course.startSection,
                    endSection = rescheduled.overrideEndSection?.coerceIn(
                        rescheduled.overrideStartSection ?: course.startSection,
                        config.totalSections,
                    ) ?: course.endSection,
                )
            } else {
                course
            }
        }.sortedWith(
            compareBy(
                CourseArrangement::startSection,
                CourseArrangement::endSection,
                CourseArrangement::id,
            )
        )
    }

    fun applyToWeek(
        semesterId: Long,
        config: SemesterConfig,
        week: Int,
        allArrangements: List<CourseArrangement>,
        overrides: List<ScheduleOverride>,
    ): WeekSchedule {
        val base = ScheduleRules.weekSchedule(semesterId, config, week, allArrangements)
        val semesterOverrides = overrides.filter { it.semesterId == semesterId }
        if (semesterOverrides.isEmpty()) return base

        val adjusted = (0L..6L).flatMap { dayOffset ->
            val date = base.monday.plusDays(dayOffset)
            applyToDay(semesterId, config, date, allArrangements, semesterOverrides)
        }.sortedWith(
            compareBy(
                CourseArrangement::dayOfWeek,
                CourseArrangement::startSection,
                CourseArrangement::endSection,
                CourseArrangement::id,
            )
        )
        return base.copy(arrangements = adjusted)
    }
}
