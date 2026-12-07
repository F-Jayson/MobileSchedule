package com.example.mobileschedule.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.example.mobileschedule.data.local.entity.CampusTaskEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface CampusTaskDao {
    @Query("SELECT * FROM campus_tasks WHERE semesterId = :semesterId ORDER BY isCompleted ASC, deadlineEpochMillis ASC, id ASC")
    fun observeTasksForSemester(semesterId: Long): Flow<List<CampusTaskEntity>>

    @Query("SELECT * FROM campus_tasks WHERE semesterId = :semesterId ORDER BY isCompleted ASC, deadlineEpochMillis ASC, id ASC")
    suspend fun getTasksForSemester(semesterId: Long): List<CampusTaskEntity>

    @Query("SELECT * FROM campus_tasks WHERE semesterId = :semesterId AND isCompleted = 0 ORDER BY deadlineEpochMillis ASC, id ASC")
    fun observeUnfinishedTasksForSemester(semesterId: Long): Flow<List<CampusTaskEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTask(task: CampusTaskEntity): Long

    @Query("UPDATE campus_tasks SET isCompleted = :isCompleted WHERE id = :taskId")
    suspend fun updateTaskCompletion(taskId: Long, isCompleted: Boolean): Int

    @Query("DELETE FROM campus_tasks WHERE id = :taskId")
    suspend fun deleteTaskById(taskId: Long): Int
}
