package com.example.mobileschedule.data.campus

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

object CampusSourceReader {
    private val json = Json { ignoreUnknownKeys = true }

    fun read(directory: File): CampusSourceBundle {
        val schoolFile = directory.resolve("school-2026-1.json")
        val timetableFile = directory.resolve("timetables-2026-1.jsonl")
        val roomFile = directory.resolve("rooms-2026-1.json")
        val usageFile = directory.resolve("room-usage-2026-1.json")
        val schoolText = schoolFile.readText(Charsets.UTF_8).trimStart('\uFEFF')
        val roomText = roomFile.readText(Charsets.UTF_8).trimStart('\uFEFF')
        val usageText = usageFile.readText(Charsets.UTF_8).trimStart('\uFEFF')
        val school = json.parseToJsonElement(schoolText).jsonObject
        val roomsRoot = json.parseToJsonElement(roomText).jsonObject
        val usageRoot = json.parseToJsonElement(usageText).jsonObject
        val classes = school.array("classes").map { element ->
            val item = element.jsonObject
            val extra = item["extra"]?.jsonObject
            CampusClassRecord(
                key = listOf(
                    item.string("class_id").orEmpty(),
                    item.string("tjkbzdm").orEmpty(),
                    item.string("major_id").orEmpty(),
                    item.string("grade_id").orEmpty(),
                ).joinToString("|"),
                className = item.string("class_name").orEmpty(),
                tjkbzxsdm = item.string("tjkbzxsdm"),
                xnm = extra?.string("xnm"),
                xqm = extra?.string("xqm"),
                academicYearName = extra?.string("xnmc"),
            )
        }
        val timetables = timetableFile.bufferedReader(Charsets.UTF_8).useLines { lines ->
            lines.map { it.trim() }.filter { it.isNotEmpty() }.map { line ->
                val item = json.parseToJsonElement(line.trimStart('\uFEFF')).jsonObject
                CampusTimetableRecord(
                    key = item.string("key").orEmpty(),
                    className = item.string("class_name").orEmpty(),
                    exportsTjkbzxsdm = item.containsKey("tjkbzxsdm"),
                    courses = item.array("courses").map { courseElement ->
                        val course = courseElement.jsonObject
                        val sessions = intList(course, "list_sessions")
                        val weeks = intList(course, "list_weeks")
                        CampusCourseRow(
                            weekday = course.int("weekday"),
                            sessions = sessions,
                            weeks = weeks,
                            campus = course.string("campus").orEmpty(),
                            place = course.string("place").orEmpty(),
                            fingerprint = listOf(
                                course.string("title").orEmpty(),
                                course.string("teacher").orEmpty(),
                                course.int("weekday")?.toString().orEmpty(),
                                sessions.joinToString(","),
                                weeks.joinToString(","),
                                course.string("campus").orEmpty(),
                                course.string("place").orEmpty(),
                            ).joinToString("|"),
                        )
                    },
                )
            }.toList()
        }
        val rooms = roomsRoot.array("rooms").map { element ->
            val item = element.jsonObject
            CampusRoomRecord(
                id = item.string("room_id").orEmpty(),
                name = item.string("room_name").orEmpty(),
                campus = item.string("campus").orEmpty(),
                building = item.string("building").orEmpty(),
                category = item.string("category").orEmpty(),
                capacity = item.string("capacity")?.trim()?.toIntOrNull()?.takeIf { it >= 0 },
            )
        }
        val usageCells = linkedSetOf<UsageCell>()
        (usageRoot["usage"] as? JsonObject)?.forEach { (place, byDay) ->
            (byDay as? JsonObject)?.forEach { (dayText, bySection) ->
                val day = dayText.toIntOrNull() ?: return@forEach
                (bySection as? JsonObject)?.forEach { (sectionText, weeks) ->
                    val section = sectionText.toIntOrNull() ?: return@forEach
                    (weeks as? JsonArray)?.forEach { weekElement ->
                        val week = weekElement.jsonPrimitive.intOrNull ?: return@forEach
                        usageCells.add(UsageCell(place, week, day, section))
                    }
                }
            }
        }
        return CampusSourceBundle(
            year = school.int("year") ?: roomsRoot.int("year") ?: 0,
            term = school.int("term") ?: roomsRoot.int("term") ?: 0,
            classes = classes,
            timetables = timetables,
            rooms = rooms,
            usageCells = usageCells,
            sourceFingerprints = mapOf(
                schoolFile.name to CampusDigest.sha256(schoolFile.readBytes()),
                timetableFile.name to CampusDigest.sha256(timetableFile.readBytes()),
                roomFile.name to CampusDigest.sha256(roomFile.readBytes()),
                usageFile.name to CampusDigest.sha256(usageFile.readBytes()),
            ),
        )
    }

    private fun JsonObject.array(name: String): JsonArray = this[name] as? JsonArray ?: JsonArray(emptyList())

    private fun JsonObject.string(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.int(name: String): Int? = (this[name] as? JsonPrimitive)?.intOrNull

    private fun intList(item: JsonObject, name: String): List<Int> =
        (item[name] as? JsonArray)?.mapNotNull { it.jsonPrimitive.intOrNull }.orEmpty()
}
