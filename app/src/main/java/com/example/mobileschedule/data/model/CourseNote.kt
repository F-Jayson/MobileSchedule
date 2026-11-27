package com.example.mobileschedule.data.model

/**
 * Persistent per-course note and custom palette override keyed by (semesterId, courseName),
 * allowing user annotations and colors to survive Zhengfang schedule re-imports.
 */
data class CourseNote(
    val id: Long = 0L,
    val semesterId: Long,
    val courseName: String,
    val noteText: String = "",
    val customColorIndex: Int? = null,
    val updatedAt: Long = System.currentTimeMillis(),
)
