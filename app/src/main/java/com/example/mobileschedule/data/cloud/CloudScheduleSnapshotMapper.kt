package com.example.mobileschedule.data.cloud

import androidx.room.withTransaction
import com.example.mobileschedule.data.local.AppDatabase
import com.example.mobileschedule.data.local.entity.CampusTaskEntity
import com.example.mobileschedule.data.local.entity.CourseEntity
import com.example.mobileschedule.data.local.entity.CourseNoteEntity
import com.example.mobileschedule.data.local.entity.CourseOriginType
import com.example.mobileschedule.data.local.entity.CourseTaskEntity
import com.example.mobileschedule.data.local.entity.CourseWeekEntity
import com.example.mobileschedule.data.local.entity.ImportBatchEntity
import com.example.mobileschedule.data.local.entity.ScheduleOverrideEntity
import com.example.mobileschedule.data.local.entity.SectionTimeEntity
import com.example.mobileschedule.data.local.entity.SemesterConfigEntity
import com.example.mobileschedule.data.local.entity.SemesterEntity
import com.example.mobileschedule.data.local.entity.SourceBindingEntity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.security.MessageDigest
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.UUID

data class LocalSnapshotExport(
    val payloadJson: String,
    val contentHash: String,
    val semesterCount: Int,
    val totalCourses: Int,
)

data class RemoteSnapshotApplyResult(
    val semesterCount: Int,
    val totalCourses: Int,
)

object CloudScheduleSnapshotMapper {

    private val timeFormatter = DateTimeFormatter.ofPattern("HH:mm")

    private fun makeCourseKey(name: String, dayOfWeek: Int, startSection: Int, endSection: Int): String =
        "${name.trim()}|$dayOfWeek|$startSection|$endSection"

    private fun minutesToHm(minutes: Int): String {
        val safe = minutes.coerceIn(0, 23 * 60 + 59)
        return LocalTime.of(safe / 60, safe % 60).format(timeFormatter)
    }

    private fun hmToMinutes(hm: String): Int {
        val parts = hm.trim().split(":")
        if (parts.size != 2) return 0
        val h = parts[0].toIntOrNull()?.coerceIn(0, 23) ?: 0
        val m = parts[1].toIntOrNull()?.coerceIn(0, 59) ?: 0
        return h * 60 + m
    }

    private data class SemesterExportData(
        val semester: com.example.mobileschedule.data.local.entity.SemesterWithDetails,
        val courses: List<com.example.mobileschedule.data.local.entity.CourseWithWeeks>,
        val batchesById: Map<String, ImportBatchEntity>,
        val notes: List<CourseNoteEntity>,
        val overrides: List<ScheduleOverrideEntity>,
        val courseTasks: List<CourseTaskEntity>,
        val campusTasks: List<CampusTaskEntity>,
    )

    suspend fun exportLocalSnapshot(database: AppDatabase): LocalSnapshotExport {
        val (activeSemesterId, exportedSemesters) = database.withTransaction {
            val semesterDao = database.semesterDao()
            val courseDao = database.courseDao()
            val batchDao = database.importBatchDao()
            val noteDao = database.courseNoteDao()
            val overrideDao = database.scheduleOverrideDao()
            val courseTaskDao = database.courseTaskDao()
            val campusTaskDao = database.campusTaskDao()

            val activeId = semesterDao.getActiveSemesterId()
            val allSemesters = semesterDao.getAllSemesters()
            val list = allSemesters.map { sem ->
                val semesterId = sem.semester.id
                SemesterExportData(
                    semester = sem,
                    courses = courseDao.getSemesterCourses(semesterId),
                    batchesById = batchDao.getBatchesForSemester(semesterId).associateBy { it.id },
                    notes = noteDao.getNotesForSemester(semesterId),
                    overrides = overrideDao.getOverridesForSemester(semesterId),
                    courseTasks = courseTaskDao.getAllTasksForSemester(semesterId),
                    campusTasks = campusTaskDao.getTasksForSemester(semesterId),
                )
            }
            activeId to list
        }

        var totalCourses = 0
        val semestersJson = buildJsonObject {
            put("formatVersion", 1)
            put("updatedBy", "android")
            putJsonArray("semesters") {
                for (item in exportedSemesters) {
                    val sem = item.semester
                    val semesterId = sem.semester.id
                    val courses = item.courses
                    totalCourses += courses.size
                    val batchesById = item.batchesById
                    val courseKeyById = courses.associate { c ->
                        c.course.id to makeCourseKey(
                            c.course.name,
                            c.course.dayOfWeek,
                            c.course.startSection,
                            c.course.endSection,
                        )
                    }
                    val notes = item.notes
                    val overrides = item.overrides
                    val courseTasks = item.courseTasks
                    val campusTasks = item.campusTasks

                    addJsonObject {
                        put("displayName", sem.semester.displayName)
                        put("isActive", semesterId == activeSemesterId)
                        val cfg = sem.config
                        if (cfg != null) {
                            put("firstWeekMonday", LocalDate.ofEpochDay(cfg.firstWeekMonday).toString())
                            put("totalWeeks", cfg.totalWeeks)
                            put("totalSections", cfg.totalSections)
                        } else {
                            put("firstWeekMonday", JsonNull)
                            put("totalWeeks", JsonNull)
                            put("totalSections", JsonNull)
                        }
                        putJsonArray("sectionTimes") {
                            sem.sectionTimes.sortedBy { it.section }.forEach { slot ->
                                addJsonObject {
                                    put("section", slot.section)
                                    put("start", minutesToHm(slot.startMinute))
                                    put("end", minutesToHm(slot.endMinute))
                                }
                            }
                        }
                        putJsonArray("arrangements") {
                            courses.forEach { cw ->
                                val c = cw.course
                                val batch = c.importBatchId?.let { batchesById[it] }
                                addJsonObject {
                                    put("name", c.name)
                                    put("teacher", c.teacher?.let(::JsonPrimitive) ?: JsonNull)
                                    put("location", c.location?.let(::JsonPrimitive) ?: JsonNull)
                                    put("dayOfWeek", c.dayOfWeek)
                                    put("startSection", c.startSection)
                                    put("endSection", c.endSection)
                                    putJsonArray("weeks") {
                                        cw.weeks.map { it.week }.distinct().sorted().forEach { add(it) }
                                    }
                                    putJsonObject("origin") {
                                        if (c.originType == CourseOriginType.SCHOOL_IMPORT && batch != null) {
                                            put("type", "SCHOOL_IMPORT")
                                            put("schoolId", batch.schoolId)
                                            put("sourceId", batch.sourceId)
                                            put("sourceTermId", batch.sourceTermId)
                                            put("sourceEntryId", c.sourceEntryId?.let(::JsonPrimitive) ?: JsonNull)
                                        } else {
                                            put("type", if (c.originType == CourseOriginType.LEGACY) "LEGACY" else "MANUAL")
                                            put("schoolId", JsonNull)
                                            put("sourceId", JsonNull)
                                            put("sourceTermId", JsonNull)
                                            put("sourceEntryId", JsonNull)
                                        }
                                    }
                                }
                            }
                        }
                        putJsonArray("courseNotes") {
                            notes.forEach { n ->
                                addJsonObject {
                                    put("courseName", n.courseName)
                                    put("noteText", n.noteText)
                                    put("customColorIndex", n.customColorIndex?.let(::JsonPrimitive) ?: JsonNull)
                                    put("updatedAt", n.updatedAt)
                                }
                            }
                        }
                        putJsonArray("overrides") {
                            overrides.forEach { o ->
                                addJsonObject {
                                    put("type", o.overrideType)
                                    put(
                                        "targetCourseKey",
                                        o.targetCourseId?.let { courseKeyById[it] }?.let(::JsonPrimitive) ?: JsonNull,
                                    )
                                    put("targetWeek", o.targetWeek?.let(::JsonPrimitive) ?: JsonNull)
                                    put(
                                        "sourceDate",
                                        o.sourceDateEpochDay?.let { LocalDate.ofEpochDay(it).toString() }
                                            ?.let(::JsonPrimitive) ?: JsonNull,
                                    )
                                    put(
                                        "mappedDate",
                                        o.mappedDateEpochDay?.let { LocalDate.ofEpochDay(it).toString() }
                                            ?.let(::JsonPrimitive) ?: JsonNull,
                                    )
                                    put("overrideLocation", o.overrideLocation?.let(::JsonPrimitive) ?: JsonNull)
                                    put("overrideStartSection", o.overrideStartSection?.let(::JsonPrimitive) ?: JsonNull)
                                    put("overrideEndSection", o.overrideEndSection?.let(::JsonPrimitive) ?: JsonNull)
                                    put("reason", o.reason?.let(::JsonPrimitive) ?: JsonNull)
                                    put("createdAt", o.createdAt)
                                }
                            }
                        }
                        putJsonArray("courseTasks") {
                            courseTasks.forEach { t ->
                                val cKey = courseKeyById[t.courseId] ?: return@forEach
                                addJsonObject {
                                    put("courseKey", cKey)
                                    put("title", t.title)
                                    put("content", t.content?.let(::JsonPrimitive) ?: JsonNull)
                                    put("deadlineEpochMillis", t.deadlineEpochMillis)
                                    put("type", t.type)
                                    put("isCompleted", t.isCompleted)
                                    put("createdAt", t.createdAt)
                                }
                            }
                        }
                        putJsonArray("campusTasks") {
                            campusTasks.forEach { t ->
                                addJsonObject {
                                    put("title", t.title)
                                    put("content", t.content?.let(::JsonPrimitive) ?: JsonNull)
                                    put("deadlineEpochMillis", t.deadlineEpochMillis)
                                    put("type", t.type)
                                    put("isCompleted", t.isCompleted)
                                    put("createdAt", t.createdAt)
                                }
                            }
                        }
                    }
                }
            }
        }

        val payloadJson = Json.encodeToString(JsonObject.serializer(), semestersJson)
        val contentHash = computeSha256Hex(semestersJson["semesters"]?.jsonArray ?: JsonArray(emptyList()))
        return LocalSnapshotExport(
            payloadJson = payloadJson,
            contentHash = contentHash,
            semesterCount = exportedSemesters.size,
            totalCourses = totalCourses,
        )
    }

    suspend fun applyRemoteSnapshot(
        database: AppDatabase,
        remoteSnapshot: JsonObject,
    ): RemoteSnapshotApplyResult {
        val semestersArray = remoteSnapshot["semesters"]?.jsonArray ?: JsonArray(emptyList())
        return database.withTransaction {
            val semesterDao = database.semesterDao()
            val courseDao = database.courseDao()
            val batchDao = database.importBatchDao()
            val noteDao = database.courseNoteDao()
            val overrideDao = database.scheduleOverrideDao()
            val courseTaskDao = database.courseTaskDao()
            val campusTaskDao = database.campusTaskDao()

            // 按外键依赖逆序清空本地全部学期数据
            semesterDao.setActiveSemester(null)
            val existingSemesters = semesterDao.getAllSemesters()
            for (existing in existingSemesters) {
                val sid = existing.semester.id
                courseDao.deleteSemesterCourses(sid)
                batchDao.deleteSemesterBatches(sid)
                semesterDao.deleteSourceBindings(sid)
                semesterDao.deleteSemester(sid)
            }

            val now = System.currentTimeMillis()
            var activeSemesterId: Long? = null
            var firstSemesterId: Long? = null
            var totalCourses = 0

            for (elem in semestersArray) {
                val semObj = elem.jsonObject
                val displayName = semObj["displayName"]?.jsonPrimitive?.contentOrNull?.trim()
                    ?.takeIf { it.isNotEmpty() } ?: continue
                val isActive = semObj["isActive"]?.jsonPrimitive?.booleanOrNull == true

                val semesterId = semesterDao.insertSemester(SemesterEntity(displayName = displayName))
                if (firstSemesterId == null) firstSemesterId = semesterId
                if (isActive) activeSemesterId = semesterId

                val firstWeekMondayText = semObj["firstWeekMonday"]?.jsonPrimitive?.contentOrNull
                val totalWeeks = semObj["totalWeeks"]?.jsonPrimitive?.intOrNull
                val totalSections = semObj["totalSections"]?.jsonPrimitive?.intOrNull
                if (firstWeekMondayText != null && totalWeeks != null && totalSections != null) {
                    val mondayEpochDay = runCatching { LocalDate.parse(firstWeekMondayText).toEpochDay() }.getOrNull()
                    if (mondayEpochDay != null) {
                        semesterDao.insertConfig(
                            SemesterConfigEntity(
                                semesterId = semesterId,
                                firstWeekMonday = mondayEpochDay,
                                totalWeeks = totalWeeks,
                                totalSections = totalSections,
                                revision = 1L,
                            ),
                        )
                        val times = semObj["sectionTimes"]?.jsonArray.orEmpty().mapNotNull { slotElem ->
                            val slotObj = slotElem.jsonObject
                            val section = slotObj["section"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
                            val start = slotObj["start"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                            val end = slotObj["end"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                            SectionTimeEntity(
                                semesterId = semesterId,
                                section = section,
                                startMinute = hmToMinutes(start),
                                endMinute = hmToMinutes(end),
                            )
                        }
                        if (times.isNotEmpty()) {
                            semesterDao.insertSectionTimes(times)
                        }
                    }
                }

                val batchByScopeKey = mutableMapOf<String, String>()
                suspend fun ensureBatch(schoolId: String, sourceId: String, sourceTermId: String): String {
                    val key = "$schoolId|$sourceId|$sourceTermId"
                    batchByScopeKey[key]?.let { return it }
                    val existingBinding = semesterDao.getSourceBinding(schoolId, sourceId, sourceTermId)
                    if (existingBinding == null) {
                        semesterDao.insertSourceBinding(
                            SourceBindingEntity(
                                schoolId = schoolId,
                                sourceId = sourceId,
                                sourceTermId = sourceTermId,
                                semesterId = semesterId,
                                sourceTermLabel = displayName,
                            ),
                        )
                    }
                    val batchId = UUID.randomUUID().toString()
                    batchDao.insertBatch(
                        ImportBatchEntity(
                            id = batchId,
                            semesterId = semesterId,
                            schoolId = schoolId,
                            sourceId = sourceId,
                            sourceTermId = sourceTermId,
                            committedAt = now,
                            savedCount = 0,
                            removedCount = 0,
                        ),
                    )
                    batchByScopeKey[key] = batchId
                    return batchId
                }

                val courseIdByKey = mutableMapOf<String, Long>()
                val arrangements = semObj["arrangements"]?.jsonArray.orEmpty()
                for (arrElem in arrangements) {
                    val arrObj = arrElem.jsonObject
                    val name = arrObj["name"]?.jsonPrimitive?.contentOrNull?.trim()
                        ?.takeIf { it.isNotEmpty() } ?: continue
                    val dayOfWeek = arrObj["dayOfWeek"]?.jsonPrimitive?.intOrNull ?: continue
                    val startSection = arrObj["startSection"]?.jsonPrimitive?.intOrNull ?: continue
                    val endSection = arrObj["endSection"]?.jsonPrimitive?.intOrNull ?: continue
                    val weeks = arrObj["weeks"]?.jsonArray.orEmpty()
                        .mapNotNull { it.jsonPrimitive.intOrNull }
                        .distinct()
                        .sorted()
                    if (weeks.isEmpty()) continue

                    val originObj = arrObj["origin"] as? JsonObject
                    val rawOriginType = originObj?.get("type")?.jsonPrimitive?.contentOrNull ?: "MANUAL"
                    val schoolId = originObj?.get("schoolId")?.jsonPrimitive?.contentOrNull
                    val sourceId = originObj?.get("sourceId")?.jsonPrimitive?.contentOrNull
                    val sourceTermId = originObj?.get("sourceTermId")?.jsonPrimitive?.contentOrNull
                    val sourceEntryId = originObj?.get("sourceEntryId")?.jsonPrimitive?.contentOrNull

                    val (originType, batchId) = if (
                        rawOriginType == "SCHOOL_IMPORT" &&
                        !schoolId.isNullOrBlank() &&
                        !sourceId.isNullOrBlank() &&
                        !sourceTermId.isNullOrBlank()
                    ) {
                        CourseOriginType.SCHOOL_IMPORT to ensureBatch(schoolId, sourceId, sourceTermId)
                    } else if (rawOriginType == "LEGACY") {
                        CourseOriginType.LEGACY to null
                    } else {
                        CourseOriginType.MANUAL to null
                    }

                    val courseId = courseDao.insertCourse(
                        CourseEntity(
                            name = name,
                            teacher = arrObj["teacher"]?.jsonPrimitive?.contentOrNull,
                            location = arrObj["location"]?.jsonPrimitive?.contentOrNull,
                            dayOfWeek = dayOfWeek,
                            startSection = startSection,
                            endSection = endSection,
                            semesterId = semesterId,
                            originType = originType,
                            importBatchId = batchId,
                            sourceEntryId = if (originType == CourseOriginType.SCHOOL_IMPORT) sourceEntryId else null,
                        ),
                    )
                    courseDao.insertWeeks(weeks.map { CourseWeekEntity(courseId = courseId, week = it) })
                    totalCourses += 1
                    val cKey = makeCourseKey(name, dayOfWeek, startSection, endSection)
                    courseIdByKey.putIfAbsent(cKey, courseId)
                }

                for (noteElem in semObj["courseNotes"]?.jsonArray.orEmpty()) {
                    val noteObj = noteElem.jsonObject
                    val courseName = noteObj["courseName"]?.jsonPrimitive?.contentOrNull?.trim()
                        ?.takeIf { it.isNotEmpty() } ?: continue
                    noteDao.upsertNote(
                        CourseNoteEntity(
                            semesterId = semesterId,
                            courseName = courseName,
                            noteText = noteObj["noteText"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                            customColorIndex = noteObj["customColorIndex"]?.jsonPrimitive?.intOrNull,
                            updatedAt = noteObj["updatedAt"]?.jsonPrimitive?.longOrNull ?: now,
                        ),
                    )
                }

                for (ovElem in semObj["overrides"]?.jsonArray.orEmpty()) {
                    val ovObj = ovElem.jsonObject
                    val type = ovObj["type"]?.jsonPrimitive?.contentOrNull ?: continue
                    val targetCourseId = ovObj["targetCourseKey"]?.jsonPrimitive?.contentOrNull
                        ?.let { courseIdByKey[it] }
                    val sourceDay = ovObj["sourceDate"]?.jsonPrimitive?.contentOrNull
                        ?.let { runCatching { LocalDate.parse(it).toEpochDay() }.getOrNull() }
                    val mappedDay = ovObj["mappedDate"]?.jsonPrimitive?.contentOrNull
                        ?.let { runCatching { LocalDate.parse(it).toEpochDay() }.getOrNull() }
                    overrideDao.insertOverride(
                        ScheduleOverrideEntity(
                            semesterId = semesterId,
                            overrideType = type,
                            targetCourseId = targetCourseId,
                            targetWeek = ovObj["targetWeek"]?.jsonPrimitive?.intOrNull,
                            sourceDateEpochDay = sourceDay,
                            mappedDateEpochDay = mappedDay,
                            overrideLocation = ovObj["overrideLocation"]?.jsonPrimitive?.contentOrNull,
                            overrideStartSection = ovObj["overrideStartSection"]?.jsonPrimitive?.intOrNull,
                            overrideEndSection = ovObj["overrideEndSection"]?.jsonPrimitive?.intOrNull,
                            reason = ovObj["reason"]?.jsonPrimitive?.contentOrNull,
                            createdAt = ovObj["createdAt"]?.jsonPrimitive?.longOrNull ?: now,
                        ),
                    )
                }

                for (taskElem in semObj["courseTasks"]?.jsonArray.orEmpty()) {
                    val taskObj = taskElem.jsonObject
                    val courseId = taskObj["courseKey"]?.jsonPrimitive?.contentOrNull
                        ?.let { courseIdByKey[it] } ?: continue
                    val title = taskObj["title"]?.jsonPrimitive?.contentOrNull?.trim()
                        ?.takeIf { it.isNotEmpty() } ?: continue
                    val deadline = taskObj["deadlineEpochMillis"]?.jsonPrimitive?.longOrNull ?: continue
                    courseTaskDao.insertTask(
                        CourseTaskEntity(
                            courseId = courseId,
                            title = title,
                            content = taskObj["content"]?.jsonPrimitive?.contentOrNull,
                            deadlineEpochMillis = deadline,
                            type = taskObj["type"]?.jsonPrimitive?.contentOrNull ?: CourseTaskEntity.TYPE_HOMEWORK,
                            isCompleted = taskObj["isCompleted"]?.jsonPrimitive?.booleanOrNull == true,
                            createdAt = taskObj["createdAt"]?.jsonPrimitive?.longOrNull ?: now,
                        ),
                    )
                }

                for (taskElem in semObj["campusTasks"]?.jsonArray.orEmpty()) {
                    val taskObj = taskElem.jsonObject
                    val title = taskObj["title"]?.jsonPrimitive?.contentOrNull?.trim()
                        ?.takeIf { it.isNotEmpty() } ?: continue
                    val deadline = taskObj["deadlineEpochMillis"]?.jsonPrimitive?.longOrNull ?: continue
                    campusTaskDao.insertTask(
                        CampusTaskEntity(
                            semesterId = semesterId,
                            title = title,
                            content = taskObj["content"]?.jsonPrimitive?.contentOrNull,
                            deadlineEpochMillis = deadline,
                            type = taskObj["type"]?.jsonPrimitive?.contentOrNull ?: CourseTaskEntity.TYPE_CUSTOM,
                            isCompleted = taskObj["isCompleted"]?.jsonPrimitive?.booleanOrNull == true,
                            createdAt = taskObj["createdAt"]?.jsonPrimitive?.longOrNull ?: now,
                        ),
                    )
                }
            }

            semesterDao.setActiveSemester(activeSemesterId ?: firstSemesterId)
            RemoteSnapshotApplyResult(
                semesterCount = semestersArray.size,
                totalCourses = totalCourses,
            )
        }
    }

    private fun computeSha256Hex(semestersArray: JsonArray): String {
        val raw = Json.encodeToString(JsonArray.serializer(), semestersArray)
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
