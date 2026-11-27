package com.example.mobileschedule.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.example.mobileschedule.data.local.entity.ScheduleOverrideEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface ScheduleOverrideDao {
    @Query("SELECT * FROM schedule_overrides WHERE semesterId = :semesterId ORDER BY createdAt DESC, id DESC")
    fun observeOverridesForSemester(semesterId: Long): Flow<List<ScheduleOverrideEntity>>

    @Query("SELECT * FROM schedule_overrides WHERE semesterId = :semesterId ORDER BY createdAt DESC, id DESC")
    suspend fun getOverridesForSemester(semesterId: Long): List<ScheduleOverrideEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertOverride(override: ScheduleOverrideEntity): Long

    @Query("DELETE FROM schedule_overrides WHERE id = :overrideId")
    suspend fun deleteOverride(overrideId: Long): Int

    @Query("DELETE FROM schedule_overrides WHERE semesterId = :semesterId")
    suspend fun deleteOverridesForSemester(semesterId: Long): Int
}
