package com.example.mobileschedule.data.local.entity

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "campus_tasks",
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
        Index("deadlineEpochMillis"),
    ],
)
data class CampusTaskEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0L,
    val semesterId: Long,
    val title: String,
    val content: String? = null,
    val deadlineEpochMillis: Long,
    val type: String = CourseTaskEntity.TYPE_CUSTOM,
    val isCompleted: Boolean = false,
    val createdAt: Long = System.currentTimeMillis(),
)
