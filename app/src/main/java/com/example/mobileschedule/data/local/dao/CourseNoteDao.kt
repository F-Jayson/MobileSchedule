package com.example.mobileschedule.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.example.mobileschedule.data.local.entity.CourseNoteEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface CourseNoteDao {
    @Query("SELECT * FROM course_notes WHERE semesterId = :semesterId AND courseName = :courseName LIMIT 1")
    fun observeNote(semesterId: Long, courseName: String): Flow<CourseNoteEntity?>

    @Query("SELECT * FROM course_notes WHERE semesterId = :semesterId AND courseName = :courseName LIMIT 1")
    suspend fun getNote(semesterId: Long, courseName: String): CourseNoteEntity?

    @Query("SELECT * FROM course_notes WHERE semesterId = :semesterId ORDER BY updatedAt DESC")
    fun observeNotesForSemester(semesterId: Long): Flow<List<CourseNoteEntity>>

    @Query("SELECT * FROM course_notes WHERE semesterId = :semesterId")
    suspend fun getNotesForSemester(semesterId: Long): List<CourseNoteEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertNote(note: CourseNoteEntity): Long

    @Query("DELETE FROM course_notes WHERE semesterId = :semesterId AND courseName = :courseName")
    suspend fun deleteNote(semesterId: Long, courseName: String): Int
}
