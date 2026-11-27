package com.example.mobileschedule.data.local.entity

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "schedule_overrides",
    foreignKeys = [
        ForeignKey(
            entity = SemesterEntity::class,
            parentColumns = ["id"],
            childColumns = ["semesterId"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [
        Index("semesterId"),
        Index(value = ["semesterId", "targetWeek"]),
        Index(value = ["semesterId", "sourceDateEpochDay"]),
    ],
)
data class ScheduleOverrideEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0L,
    val semesterId: Long,
    val overrideType: String,
    val targetCourseId: Long? = null,
    val targetWeek: Int? = null,
    val sourceDateEpochDay: Long? = null,
    val mappedDateEpochDay: Long? = null,
    val overrideLocation: String? = null,
    val overrideStartSection: Int? = null,
    val overrideEndSection: Int? = null,
    val reason: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
) {
    companion object {
        const val TYPE_CANCEL_COURSE = "CANCEL_COURSE"
        const val TYPE_RESCHEDULE_COURSE = "RESCHEDULE_COURSE"
        const val TYPE_HOLIDAY_OFF = "HOLIDAY_OFF"
        const val TYPE_MAKEUP_DAY = "MAKEUP_DAY"
    }
}
