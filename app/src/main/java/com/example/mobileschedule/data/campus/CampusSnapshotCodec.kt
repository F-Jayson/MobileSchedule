package com.example.mobileschedule.data.campus

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import com.example.mobileschedule.data.diagnostics.AppLog

object CampusSnapshotCodec {
    private val json = Json { prettyPrint = false }

    fun encode(snapshot: CampusSnapshot): String {
        val root = buildJsonObject {
            put("formatVersion", snapshot.formatVersion)
            put("academicYear", snapshot.academicYear)
            put("term", snapshot.term)
            put("xnm", snapshot.xnm)
            put("xqm", snapshot.xqm)
            put("sourceDigest", snapshot.sourceDigest)
            put("sourceFingerprints", buildJsonObject {
                snapshot.sourceFingerprints.toSortedMap().forEach { (name, hash) -> put(name, hash) }
            })
            put("verifiedWeeks", intArray(snapshot.verifiedWeeks))
            put("retainedUnverifiedWeeks", intArray(snapshot.retainedUnverifiedWeeks))
            put("verifiedSections", intArray(snapshot.verifiedSections))
            put("rooms", buildJsonArray {
                snapshot.rooms.forEach { room ->
                    add(buildJsonObject {
                        put("id", room.id)
                        put("name", room.name)
                        put("campus", room.campus)
                        put("building", room.building)
                        put("category", room.category)
                        put("capacity", room.capacity)
                        put("coverage", room.coverage.name)
                    })
                }
            })
            put("occupancy", buildJsonObject {
                snapshot.occupancy.toSortedMap().forEach { (roomId, cells) ->
                    val body = cells.sortedWith(compareBy(OccupancyCell::week, OccupancyCell::dayOfWeek, OccupancyCell::section))
                        .joinToString(",") { "${it.week}:${it.dayOfWeek}:${it.section}" }
                    put(roomId, body)
                }
            })
            put("diagnostics", diagnosticsJson(snapshot.diagnostics))
        }
        return json.encodeToString(JsonObject.serializer(), root)
    }

    fun decode(text: String): CampusSnapshot = decodeInternal(text, verifyDigest = true)

    /**
     * 解码云端快照，并在发布方摘要与内容不一致时按内容重新计算摘要。
     *
     * 管理端发布链路会重写快照 JSON，发布方写入的 sourceDigest 可能仍是重写前的值。
     * 这类快照结构完整、内容可校验，只是摘要标记过期；直接拒绝会让空教室功能一直无数据。
     * 本地缓存读取仍走严格校验，避免损坏文件被当作可用快照。
     */
    fun decodeRepairingDigest(text: String): CampusSnapshotDecodeResult {
        val parsed = decodeInternal(text, verifyDigest = false)
        val actual = CampusDigest.of(parsed)
        val repaired = !parsed.sourceDigest.equals(actual, ignoreCase = true)
        return CampusSnapshotDecodeResult(
            snapshot = if (repaired) parsed.copy(sourceDigest = actual) else parsed,
            declaredDigest = parsed.sourceDigest,
            digestRepaired = repaired,
        )
    }

    private fun decodeInternal(text: String, verifyDigest: Boolean): CampusSnapshot {
        val root = try {
            json.parseToJsonElement(text).jsonObject
        } catch (error: Exception) {
            AppLog.warn("CampusSnapshotCodec", "decode 执行失败", error)
            throw CampusSnapshotFormatException("无法读取快照：不是有效的 JSON")
        }
        val version = root.int("formatVersion")
            ?: throw CampusSnapshotFormatException("快照格式版本不受支持")
        if (version != CampusIndexBuilder.FORMAT_VERSION) {
            throw CampusSnapshotFormatException("快照格式版本不受支持")
        }
        val academicYear = root.string("academicYear").orEmpty()
        val term = root.int("term")
        val xnm = root.string("xnm").orEmpty()
        val xqm = root.string("xqm").orEmpty()
        if (academicYear.isBlank() || term == null || term < 1 || xnm.isBlank() || xqm.isBlank()) {
            throw CampusSnapshotFormatException("快照学期字段不完整")
        }
        val roomsElement = root["rooms"] as? JsonArray
            ?: throw CampusSnapshotFormatException("快照缺少场地或占用结构")
        val rooms = roomsElement.map { element ->
            val item = element.jsonObject
            val coverageName = item.string("coverage").orEmpty()
            val coverage = RoomCoverage.entries.firstOrNull { it.name == coverageName }
                ?: throw CampusSnapshotFormatException("快照里的场地覆盖状态无法识别")
            CampusRoom(
                id = item.string("id")?.takeIf { it.isNotBlank() }
                    ?: throw CampusSnapshotFormatException("快照里有场地缺少编号"),
                name = item.string("name").orEmpty(),
                campus = item.string("campus").orEmpty(),
                building = item.string("building").orEmpty(),
                category = item.string("category").orEmpty(),
                capacity = item.int("capacity"),
                coverage = coverage,
            )
        }
        if (rooms.isEmpty()) throw CampusSnapshotFormatException("快照没有场地记录")
        if (rooms.map { it.id }.distinct().size != rooms.size) {
            throw CampusSnapshotFormatException("场地编号重复")
        }
        val roomIds = rooms.map { it.id }.toSet()
        val occupancyElement = root["occupancy"] as? JsonObject
            ?: throw CampusSnapshotFormatException("快照缺少场地或占用结构")
        val occupancy = occupancyElement.mapValues { (roomId, value) ->
            if (roomId !in roomIds) throw CampusSnapshotFormatException("占用索引指向了不存在的场地")
            parseCells(value.jsonPrimitive.contentOrNull.orEmpty())
        }
        val diagnostics = parseDiagnostics(root["diagnostics"]?.jsonObject)
        val snapshot = CampusSnapshot(
            formatVersion = version,
            academicYear = academicYear,
            term = term,
            xnm = xnm,
            xqm = xqm,
            sourceDigest = root.string("sourceDigest").orEmpty(),
            sourceFingerprints = (root["sourceFingerprints"] as? JsonObject)?.mapNotNull { (name, value) ->
                value.jsonPrimitive.contentOrNull?.let { name to it }
            }?.toMap().orEmpty(),
            rooms = rooms,
            occupancy = occupancy,
            verifiedWeeks = intSet(root, "verifiedWeeks"),
            retainedUnverifiedWeeks = intSet(root, "retainedUnverifiedWeeks"),
            verifiedSections = intSet(root, "verifiedSections"),
            diagnostics = diagnostics,
        )
        if (verifyDigest && !snapshot.sourceDigest.equals(CampusDigest.of(snapshot), ignoreCase = true)) {
            throw CampusSnapshotFormatException("快照校验失败：内容摘要不一致")
        }
        return snapshot
    }

    private fun parseCells(body: String): Set<OccupancyCell> {
        if (body.isBlank()) return emptySet()
        return body.split(',').map { token ->
            val parts = token.split(':')
            if (parts.size != 3) throw CampusSnapshotFormatException("占用索引无法识别")
            val week = parts[0].toIntOrNull()
            val day = parts[1].toIntOrNull()
            val section = parts[2].toIntOrNull()
            if (week == null || day == null || section == null || week < 1 || day !in 1..7 || section < 1) {
                throw CampusSnapshotFormatException("占用索引无法识别")
            }
            OccupancyCell(week, day, section)
        }.toSet()
    }

    private fun parseDiagnostics(element: JsonObject?): CampusDiagnostics {
        val item = element ?: throw CampusSnapshotFormatException("快照缺少覆盖说明")
        return CampusDiagnostics(
            classDirectoryCount = item.int("classDirectoryCount") ?: 0,
            uniqueDirectoryKeys = item.int("uniqueDirectoryKeys") ?: 0,
            timetableCount = item.int("timetableCount") ?: 0,
            timetablesWithCourses = item.int("timetablesWithCourses") ?: 0,
            timetablesWithoutCourses = item.int("timetablesWithoutCourses") ?: 0,
            courseRows = item.int("courseRows") ?: 0,
            skippedCourseRows = item.int("skippedCourseRows") ?: 0,
            uniqueTimetableKeys = item.int("uniqueTimetableKeys") ?: 0,
            duplicateKeys = item.array("duplicateKeys").map { entry ->
                val row = entry.jsonObject
                DuplicateKeyDiagnostic(
                    key = row.string("key").orEmpty(),
                    className = row.string("className").orEmpty(),
                    copies = row.int("copies") ?: 0,
                    coursesDiffer = row.bool("coursesDiffer"),
                )
            },
            timetableExportsTjkbzxsdm = item.bool("timetableExportsTjkbzxsdm"),
            recordsAwaitingClassVerification = item.int("recordsAwaitingClassVerification") ?: 0,
            placeCombinations = item.int("placeCombinations") ?: 0,
            uniquePlaceMatches = item.int("uniquePlaceMatches") ?: 0,
            ambiguousPlaces = places(item, "ambiguousPlaces"),
            unmatchedPlaces = places(item, "unmatchedPlaces"),
            normalizationAssists = places(item, "normalizationAssists"),
            rawCellsOnlyInTimetable = item.int("rawCellsOnlyInTimetable") ?: 0,
            rawCellsOnlyInUsage = item.int("rawCellsOnlyInUsage") ?: 0,
            normalizedCellCount = item.int("normalizedCellCount") ?: 0,
            normalizedCellsMatch = item.boolOrNull("normalizedCellsMatch"),
            roomIndexedCellCount = item.int("roomIndexedCellCount") ?: 0,
            observedWeeks = intList(item, "observedWeeks"),
            observedSections = intList(item, "observedSections"),
            commonTeachingWeekMax = item.int("commonTeachingWeekMax") ?: 0,
            sourceTermConsistent = item.bool("sourceTermConsistent"),
            emptyTimetableImpact = item.string("emptyTimetableImpact").orEmpty(),
            calendarNote = item.string("calendarNote").orEmpty(),
        )
    }

    private fun diagnosticsJson(diagnostics: CampusDiagnostics) = buildJsonObject {
        put("classDirectoryCount", diagnostics.classDirectoryCount)
        put("uniqueDirectoryKeys", diagnostics.uniqueDirectoryKeys)
        put("timetableCount", diagnostics.timetableCount)
        put("timetablesWithCourses", diagnostics.timetablesWithCourses)
        put("timetablesWithoutCourses", diagnostics.timetablesWithoutCourses)
        put("courseRows", diagnostics.courseRows)
        put("skippedCourseRows", diagnostics.skippedCourseRows)
        put("uniqueTimetableKeys", diagnostics.uniqueTimetableKeys)
        put("duplicateKeys", buildJsonArray {
            diagnostics.duplicateKeys.forEach { item ->
                add(buildJsonObject {
                    put("key", item.key)
                    put("className", item.className)
                    put("copies", item.copies)
                    put("coursesDiffer", item.coursesDiffer)
                })
            }
        })
        put("timetableExportsTjkbzxsdm", diagnostics.timetableExportsTjkbzxsdm)
        put("recordsAwaitingClassVerification", diagnostics.recordsAwaitingClassVerification)
        put("placeCombinations", diagnostics.placeCombinations)
        put("uniquePlaceMatches", diagnostics.uniquePlaceMatches)
        put("ambiguousPlaces", placesJson(diagnostics.ambiguousPlaces))
        put("unmatchedPlaces", placesJson(diagnostics.unmatchedPlaces))
        put("normalizationAssists", placesJson(diagnostics.normalizationAssists))
        put("rawCellsOnlyInTimetable", diagnostics.rawCellsOnlyInTimetable)
        put("rawCellsOnlyInUsage", diagnostics.rawCellsOnlyInUsage)
        put("normalizedCellCount", diagnostics.normalizedCellCount)
        put("normalizedCellsMatch", diagnostics.normalizedCellsMatch)
        put("roomIndexedCellCount", diagnostics.roomIndexedCellCount)
        put("observedWeeks", intArray(diagnostics.observedWeeks))
        put("observedSections", intArray(diagnostics.observedSections))
        put("commonTeachingWeekMax", diagnostics.commonTeachingWeekMax)
        put("sourceTermConsistent", diagnostics.sourceTermConsistent)
        put("emptyTimetableImpact", diagnostics.emptyTimetableImpact)
        put("calendarNote", diagnostics.calendarNote)
    }

    private fun places(item: JsonObject, name: String) = item.array(name).map { entry ->
        val row = entry.jsonObject
        PlaceMatchDiagnostic(
            campus = row.string("campus").orEmpty(),
            place = row.string("place").orEmpty(),
            candidateRoomIds = row.array("candidateRoomIds").mapNotNull { it.jsonPrimitive.contentOrNull },
            detail = row.string("detail").orEmpty(),
        )
    }

    private fun placesJson(items: List<PlaceMatchDiagnostic>) = buildJsonArray {
        items.forEach { item ->
            add(buildJsonObject {
                put("campus", item.campus)
                put("place", item.place)
                put("candidateRoomIds", buildJsonArray { item.candidateRoomIds.forEach { add(JsonPrimitive(it)) } })
                put("detail", item.detail)
            })
        }
    }

    private fun intArray(values: Collection<Int>) = buildJsonArray {
        values.sorted().forEach { add(JsonPrimitive(it)) }
    }

    private fun intSet(root: JsonObject, name: String) = intList(root, name).toSet()

    private fun intList(root: JsonObject, name: String) = root.array(name).mapNotNull { it.jsonPrimitive.intOrNull }

    private fun JsonObject.string(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull

    private fun JsonObject.int(name: String): Int? = (this[name] as? JsonPrimitive)?.intOrNull

    private fun JsonObject.bool(name: String): Boolean = (this[name] as? JsonPrimitive)?.content == "true"

    private fun JsonObject.boolOrNull(name: String): Boolean? {
        val primitive = this[name] as? JsonPrimitive ?: return null
        if (primitive.contentOrNull == null) return null
        return when (primitive.content) {
            "true" -> true
            "false" -> false
            else -> null
        }
    }

    private fun JsonObject.array(name: String): JsonArray = this[name] as? JsonArray ?: JsonArray(emptyList())
}

/** 云端快照解码结果；[digestRepaired] 表示发布方摘要与内容不一致，已按内容重新计算。 */
data class CampusSnapshotDecodeResult(
    val snapshot: CampusSnapshot,
    val declaredDigest: String,
    val digestRepaired: Boolean,
)
