package com.example.mobileschedule.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Transaction
import com.example.mobileschedule.data.local.entity.*
import kotlinx.coroutines.flow.Flow

/** Storage primitives for the data layer. Validation and multi-table writes belong in the Repository. */
@Dao
interface SemesterDao {
    @Insert suspend fun insertSemester(semester: SemesterEntity): Long
    @Insert suspend fun insertConfig(config: SemesterConfigEntity)
    @Insert suspend fun insertSectionTimes(times: List<SectionTimeEntity>)
    @Insert suspend fun insertSourceBinding(binding: SourceBindingEntity)

    @Query("SELECT * FROM source_bindings WHERE schoolId = :schoolId AND sourceId = :sourceId AND sourceTermId = :sourceTermId")
    suspend fun getSourceBinding(schoolId: String, sourceId: String, sourceTermId: String): SourceBindingEntity?

    @Transaction
    @Query("SELECT * FROM semesters ORDER BY id")
    fun observeSemesters(): Flow<List<SemesterWithDetails>>

    @Transaction
    @Query("SELECT * FROM semesters ORDER BY id")
    suspend fun getAllSemesters(): List<SemesterWithDetails>

    @Transaction
    @Query("SELECT * FROM semesters WHERE id = :semesterId")
    suspend fun getSemester(semesterId: Long): SemesterWithDetails?

    @Transaction
    @Query("SELECT * FROM semesters WHERE id = :semesterId")
    fun observeSemester(semesterId: Long): Flow<SemesterWithDetails?>

    @Transaction
    @Query("SELECT * FROM semesters WHERE id = (SELECT activeSemesterId FROM app_settings WHERE id = 0)")
    fun observeActiveSemester(): Flow<SemesterWithDetails?>

    @Query("UPDATE semesters SET displayName = :displayName WHERE id = :semesterId")
    suspend fun updateDisplayName(semesterId: Long, displayName: String)

    @Query("UPDATE semester_configs SET firstWeekMonday = :firstWeekMonday, totalWeeks = :totalWeeks, totalSections = :totalSections, revision = :revision WHERE semesterId = :semesterId")
    suspend fun updateConfig(semesterId: Long, firstWeekMonday: Long, totalWeeks: Int, totalSections: Int, revision: Long)

    @Query("DELETE FROM section_times WHERE semesterId = :semesterId")
    suspend fun deleteSectionTimes(semesterId: Long)

    @Query("DELETE FROM source_bindings WHERE semesterId = :semesterId")
    suspend fun deleteSourceBindings(semesterId: Long)

    @Query("DELETE FROM semesters WHERE id = :semesterId")
    suspend fun deleteSemester(semesterId: Long)

    @Query("SELECT activeSemesterId FROM app_settings WHERE id = 0")
    suspend fun getActiveSemesterId(): Long?

    @Query("SELECT id FROM semesters ORDER BY id DESC LIMIT 1")
    suspend fun getLatestSemesterId(): Long?

    @Query("UPDATE semester_configs SET revision = revision + 1 WHERE semesterId = :semesterId")
    suspend fun advanceConfigRevision(semesterId: Long)

    // This leaf row has no dependents; REPLACE is also supported by SQLite on API 26.
    @Query("INSERT OR REPLACE INTO app_settings (id, activeSemesterId) VALUES (0, :semesterId)")
    suspend fun setActiveSemester(semesterId: Long?)

    @Transaction
    @Query("SELECT * FROM semesters WHERE displayName = :displayName LIMIT 1")
    suspend fun getSemesterByDisplayName(displayName: String): SemesterWithDetails?

    @Query("SELECT displayName FROM semesters")
    suspend fun getAllSemesterNames(): List<String>
}
