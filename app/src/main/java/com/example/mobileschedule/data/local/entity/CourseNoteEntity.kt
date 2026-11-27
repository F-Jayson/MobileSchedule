package com.example.mobileschedule.data.local.entity

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import com.example.mobileschedule.data.model.CourseNote

@Entity(
    tableName = "course_notes",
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
        Index(value = ["semesterId", "courseName"], unique = true),
    ],
)
data class CourseNoteEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0L,
    val semesterId: Long,
    val courseName: String,
    val noteText: String = "",
    val customColorIndex: Int? = null,
    val updatedAt: Long = System.currentTimeMillis(),
)

fun CourseNoteEntity.toModel(): CourseNote = CourseNote(
    id = id,
    semesterId = semesterId,
    courseName = courseName,
    noteText = noteText,
    customColorIndex = customColorIndex,
    updatedAt = updatedAt,
)

fun CourseNote.toEntity(): CourseNoteEntity = CourseNoteEntity(
    id = id,
    semesterId = semesterId,
    courseName = courseName,
    noteText = noteText,
    customColorIndex = customColorIndex,
    updatedAt = updatedAt,
)
