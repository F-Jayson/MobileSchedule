package com.example.mobileschedule.data.model

import com.example.mobileschedule.data.local.entity.CampusTaskEntity

/** General campus task (e.g. CET-4/6, physical test, club meeting) not tied to a single course. */
data class CampusTask(
    val id: Long = 0L,
    val semesterId: Long,
    val title: String,
    val content: String? = null,
    val deadlineEpochMillis: Long,
    val type: CourseTaskType = CourseTaskType.CUSTOM,
    val isCompleted: Boolean = false,
    val createdAt: Long = System.currentTimeMillis(),
)

fun CampusTaskEntity.toModel(): CampusTask = CampusTask(
    id = id,
    semesterId = semesterId,
    title = title,
    content = content,
    deadlineEpochMillis = deadlineEpochMillis,
    type = CourseTaskType.fromString(type),
    isCompleted = isCompleted,
    createdAt = createdAt,
)

fun CampusTask.toEntity(): CampusTaskEntity = CampusTaskEntity(
    id = id,
    semesterId = semesterId,
    title = title,
    content = content,
    deadlineEpochMillis = deadlineEpochMillis,
    type = type.name,
    isCompleted = isCompleted,
    createdAt = createdAt,
)
