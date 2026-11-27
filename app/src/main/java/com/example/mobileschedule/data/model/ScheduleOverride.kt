package com.example.mobileschedule.data.model

import com.example.mobileschedule.data.local.entity.ScheduleOverrideEntity
import java.time.LocalDate

enum class ScheduleOverrideType {
    CANCEL_COURSE,
    RESCHEDULE_COURSE,
    HOLIDAY_OFF,
    MAKEUP_DAY;

    companion object {
        fun fromString(raw: String): ScheduleOverrideType =
            entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: CANCEL_COURSE
    }
}

data class ScheduleOverride(
    val id: Long = 0L,
    val semesterId: Long,
    val type: ScheduleOverrideType,
    val targetCourseId: Long? = null,
    val targetWeek: Int? = null,
    val sourceDate: LocalDate? = null,
    val mappedDate: LocalDate? = null,
    val overrideLocation: String? = null,
    val overrideStartSection: Int? = null,
    val overrideEndSection: Int? = null,
    val reason: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
)

fun ScheduleOverrideEntity.toModel(): ScheduleOverride = ScheduleOverride(
    id = id,
    semesterId = semesterId,
    type = ScheduleOverrideType.fromString(overrideType),
    targetCourseId = targetCourseId,
    targetWeek = targetWeek,
    sourceDate = sourceDateEpochDay?.let(LocalDate::ofEpochDay),
    mappedDate = mappedDateEpochDay?.let(LocalDate::ofEpochDay),
    overrideLocation = overrideLocation,
    overrideStartSection = overrideStartSection,
    overrideEndSection = overrideEndSection,
    reason = reason,
    createdAt = createdAt,
)

fun ScheduleOverride.toEntity(): ScheduleOverrideEntity = ScheduleOverrideEntity(
    id = id,
    semesterId = semesterId,
    overrideType = type.name,
    targetCourseId = targetCourseId,
    targetWeek = targetWeek,
    sourceDateEpochDay = sourceDate?.toEpochDay(),
    mappedDateEpochDay = mappedDate?.toEpochDay(),
    overrideLocation = overrideLocation,
    overrideStartSection = overrideStartSection,
    overrideEndSection = overrideEndSection,
    reason = reason,
    createdAt = createdAt,
)
