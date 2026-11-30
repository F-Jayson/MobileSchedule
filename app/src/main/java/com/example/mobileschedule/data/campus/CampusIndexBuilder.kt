package com.example.mobileschedule.data.campus

import java.security.MessageDigest
import java.text.Normalizer

object CampusNames {
    fun normalize(raw: String): String = Normalizer.normalize(raw, Normalizer.Form.NFKC).trim()
}

object CampusDigest {
    fun sha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02X".format(it) }
    }

    fun of(snapshot: CampusSnapshot): String = sha256(canonical(snapshot).toByteArray(Charsets.UTF_8))

    private fun canonical(snapshot: CampusSnapshot): String = buildString {
        append("v").append(snapshot.formatVersion).append('\n')
        append(snapshot.academicYear).append('|').append(snapshot.term).append('|')
        append(snapshot.xnm).append('|').append(snapshot.xqm).append('\n')
        append("weeks ").append(snapshot.verifiedWeeks.sorted().joinToString(",")).append('\n')
        append("retained ").append(snapshot.retainedUnverifiedWeeks.sorted().joinToString(",")).append('\n')
        append("sections ").append(snapshot.verifiedSections.sorted().joinToString(",")).append('\n')
        snapshot.sourceFingerprints.toSortedMap().forEach { (name, hash) ->
            append("src ").append(name).append(' ').append(hash).append('\n')
        }
        snapshot.rooms.sortedBy { it.id }.forEach { room ->
            append("room ").append(room.id).append('|').append(room.name).append('|')
            append(room.campus).append('|').append(room.building).append('|')
            append(room.category).append('|').append(room.capacity ?: "").append('|')
            append(room.coverage.name).append('\n')
        }
        snapshot.occupancy.toSortedMap().forEach { (roomId, cells) ->
            val body = cells.sortedWith(compareBy(OccupancyCell::week, OccupancyCell::dayOfWeek, OccupancyCell::section))
                .joinToString(",") { "${it.week}:${it.dayOfWeek}:${it.section}" }
            append("occ ").append(roomId).append(' ').append(body).append('\n')
        }
        val diagnostics = snapshot.diagnostics
        append("diag ")
        append(diagnostics.classDirectoryCount).append('|')
        append(diagnostics.uniqueDirectoryKeys).append('|')
        append(diagnostics.timetableCount).append('|')
        append(diagnostics.timetablesWithCourses).append('|')
        append(diagnostics.timetablesWithoutCourses).append('|')
        append(diagnostics.courseRows).append('|')
        append(diagnostics.skippedCourseRows).append('|')
        append(diagnostics.uniqueTimetableKeys).append('|')
        append(diagnostics.timetableExportsTjkbzxsdm).append('|')
        append(diagnostics.recordsAwaitingClassVerification).append('|')
        append(diagnostics.placeCombinations).append('|')
        append(diagnostics.uniquePlaceMatches).append('|')
        append(diagnostics.rawCellsOnlyInTimetable).append('|')
        append(diagnostics.rawCellsOnlyInUsage).append('|')
        append(diagnostics.normalizedCellCount).append('|')
        append(diagnostics.normalizedCellsMatch).append('|')
        append(diagnostics.roomIndexedCellCount).append('|')
        append(diagnostics.commonTeachingWeekMax).append('|')
        append(diagnostics.sourceTermConsistent).append('\n')
        diagnostics.duplicateKeys.sortedBy { it.key }.forEach { item ->
            append("dup ").append(item.key).append('|').append(item.className).append('|')
            append(item.copies).append('|').append(item.coursesDiffer).append('\n')
        }
        fun placeLine(prefix: String, items: List<PlaceMatchDiagnostic>) {
            items.sortedWith(compareBy(PlaceMatchDiagnostic::campus, PlaceMatchDiagnostic::place)).forEach { item ->
                append(prefix).append(' ').append(item.campus).append('|').append(item.place).append('|')
                append(item.candidateRoomIds.joinToString(",")).append('|').append(item.detail).append('\n')
            }
        }
        placeLine("amb", diagnostics.ambiguousPlaces)
        placeLine("miss", diagnostics.unmatchedPlaces)
        placeLine("assist", diagnostics.normalizationAssists)
        append("note ").append(diagnostics.emptyTimetableImpact).append('\n')
        append("calendar ").append(diagnostics.calendarNote).append('\n')
    }
}

object CampusIndexBuilder {
    const val FORMAT_VERSION = 1

    fun build(bundle: CampusSourceBundle): CampusSnapshot {
        val academicYears = bundle.classes.mapNotNull { it.academicYearName?.takeIf(String::isNotBlank) }.distinct()
        val xnmValues = bundle.classes.mapNotNull { it.xnm?.takeIf(String::isNotBlank) }.distinct()
        val xqmValues = bundle.classes.mapNotNull { it.xqm?.takeIf(String::isNotBlank) }.distinct()
        val academicYear = academicYears.singleOrNull() ?: "${bundle.year}-${bundle.year + 1}"
        val xnm = xnmValues.singleOrNull() ?: bundle.year.toString()
        val xqm = xqmValues.singleOrNull() ?: bundle.term.toString()
        val sourceTermConsistent = academicYears.size <= 1 && xnmValues.size <= 1 && xqmValues.size <= 1

        val roomsByExact = bundle.rooms.groupBy { it.campus to it.name }
        val roomsByNormalized = bundle.rooms.groupBy { it.campus to CampusNames.normalize(it.name) }
        val ambiguousRoomIds = roomsByExact.filterValues { it.size > 1 }.values.flatten().map { it.id }.toSet()

        val occupancy = mutableMapOf<String, MutableSet<OccupancyCell>>()
        val observedWeeks = sortedSetOf<Int>()
        val observedSections = sortedSetOf<Int>()
        val maxWeekCounts = mutableMapOf<Int, Int>()
        var courseRows = 0
        var skippedCourseRows = 0
        val placeCombinations = linkedSetOf<Pair<String, String>>()
        val timetableCells = linkedSetOf<CellKey>()
        val normalizedTimetableCells = linkedSetOf<CellKey>()

        bundle.timetables.forEach { timetable ->
            timetable.courses.forEach { course ->
                courseRows += 1
                val weekday = course.weekday
                if (weekday == null || weekday !in 1..7 || course.sessions.isEmpty() || course.weeks.isEmpty()) {
                    skippedCourseRows += 1
                    return@forEach
                }
                placeCombinations.add(course.campus to course.place)
                val maxWeek = course.weeks.max()
                maxWeekCounts[maxWeek] = (maxWeekCounts[maxWeek] ?: 0) + 1
                val hits = roomsByExact[course.campus to course.place].orEmpty()
                course.weeks.forEach { week ->
                    observedWeeks.add(week)
                    course.sessions.forEach { section ->
                        observedSections.add(section)
                        timetableCells.add(CellKey(course.place, week, weekday, section))
                        normalizedTimetableCells.add(CellKey(CampusNames.normalize(course.place), week, weekday, section))
                        if (hits.size == 1) {
                            val roomId = hits[0].id
                            val cells = occupancy.getOrPut(roomId) { linkedSetOf() }
                            cells.add(OccupancyCell(week, weekday, section))
                        }
                    }
                }
            }
        }

        val uniquePlaces = mutableListOf<Pair<String, String>>()
        val ambiguousPlaces = mutableListOf<PlaceMatchDiagnostic>()
        val unmatchedPlaces = mutableListOf<PlaceMatchDiagnostic>()
        val assists = mutableListOf<PlaceMatchDiagnostic>()
        placeCombinations.forEach { (campus, place) ->
            val exact = roomsByExact[campus to place].orEmpty()
            when {
                exact.size == 1 -> uniquePlaces.add(campus to place)
                exact.size > 1 -> ambiguousPlaces.add(
                    PlaceMatchDiagnostic(
                        campus = campus,
                        place = place,
                        candidateRoomIds = exact.map { it.id }.sorted(),
                        detail = "同一校区与名称对应 ${exact.size} 个场地",
                    ),
                )
                else -> {
                    val normalized = roomsByNormalized[campus to CampusNames.normalize(place)].orEmpty()
                    if (normalized.size == 1) {
                        assists.add(
                            PlaceMatchDiagnostic(
                                campus = campus,
                                place = place,
                                candidateRoomIds = listOf(normalized[0].id),
                                detail = "精确名称未命中，标准化后对应唯一场地，未自动写入占用索引",
                            ),
                        )
                    } else {
                        unmatchedPlaces.add(
                            PlaceMatchDiagnostic(
                                campus = campus,
                                place = place,
                                candidateRoomIds = normalized.map { it.id }.sorted(),
                                detail = if (normalized.isEmpty()) {
                                    "校区与名称精确匹配不到场地"
                                } else {
                                    "精确名称未命中，标准化后仍有 ${normalized.size} 个候选"
                                },
                            ),
                        )
                    }
                }
            }
        }

        val usageComparison = compareUsage(timetableCells, normalizedTimetableCells, bundle.usageCells)
        val commonTeachingWeekMax = maxWeekCounts.entries
            .maxWithOrNull(compareBy<Map.Entry<Int, Int>> { it.value }.thenBy { it.key })
            ?.key ?: 0
        val verifiedWeeks = if (commonTeachingWeekMax > 0 && (1..commonTeachingWeekMax).all { it in observedWeeks }) {
            (1..commonTeachingWeekMax).toSet()
        } else {
            emptySet()
        }
        val retainedWeeks = observedWeeks.filter { it !in verifiedWeeks }.toSet()
        val verifiedSections = if (observedSections.isNotEmpty() && observedSections.first() == 1 &&
            (1..observedSections.last()).all { it in observedSections }
        ) {
            observedSections.toSet()
        } else {
            emptySet()
        }

        val coveredRoomIds = occupancy.keys
        val rooms = bundle.rooms.map { record ->
            val coverage = when {
                record.id in ambiguousRoomIds -> RoomCoverage.IDENTITY_AMBIGUOUS
                record.id in coveredRoomIds -> RoomCoverage.CONFIRMED
                else -> RoomCoverage.NO_SCHEDULE_COVERAGE
            }
            CampusRoom(
                id = record.id,
                name = record.name,
                campus = record.campus,
                building = record.building,
                category = record.category,
                capacity = record.capacity,
                coverage = coverage,
            )
        }.sortedWith(compareBy(CampusRoom::campus, CampusRoom::building, CampusRoom::name, CampusRoom::id))

        val duplicateKeys = bundle.timetables.groupBy { it.key }
            .filterValues { it.size > 1 }
            .map { (key, copies) ->
                val fingerprints = copies.map { copy -> copy.courses.map { it.fingerprint }.sorted() }
                DuplicateKeyDiagnostic(
                    key = key,
                    className = copies.first().className,
                    copies = copies.size,
                    coursesDiffer = fingerprints.toSet().size > 1,
                )
            }
            .sortedBy { it.key }
        val awaiting = duplicateKeys.sumOf { diagnostic ->
            val copies = bundle.timetables.filter { it.key == diagnostic.key }
            if (copies.all { it.exportsTjkbzxsdm }) 0 else copies.size
        }
        val withCourses = bundle.timetables.count { it.courses.isNotEmpty() }
        val withoutCourses = bundle.timetables.size - withCourses
        val roomIndexedCellCount = occupancy.values.sumOf { it.size }
        val diagnostics = CampusDiagnostics(
            classDirectoryCount = bundle.classes.size,
            uniqueDirectoryKeys = bundle.classes.map { it.key }.toSet().size,
            timetableCount = bundle.timetables.size,
            timetablesWithCourses = withCourses,
            timetablesWithoutCourses = withoutCourses,
            courseRows = courseRows,
            skippedCourseRows = skippedCourseRows,
            uniqueTimetableKeys = bundle.timetables.map { it.key }.toSet().size,
            duplicateKeys = duplicateKeys,
            timetableExportsTjkbzxsdm = bundle.timetables.any { it.exportsTjkbzxsdm },
            recordsAwaitingClassVerification = awaiting,
            placeCombinations = placeCombinations.size,
            uniquePlaceMatches = uniquePlaces.size,
            ambiguousPlaces = ambiguousPlaces.sortedWith(compareBy(PlaceMatchDiagnostic::campus, PlaceMatchDiagnostic::place)),
            unmatchedPlaces = unmatchedPlaces.sortedWith(compareBy(PlaceMatchDiagnostic::campus, PlaceMatchDiagnostic::place)),
            normalizationAssists = assists.sortedWith(compareBy(PlaceMatchDiagnostic::campus, PlaceMatchDiagnostic::place)),
            rawCellsOnlyInTimetable = usageComparison.onlyTimetable,
            rawCellsOnlyInUsage = usageComparison.onlyUsage,
            normalizedCellCount = normalizedTimetableCells.size,
            normalizedCellsMatch = usageComparison.normalizedMatch,
            roomIndexedCellCount = roomIndexedCellCount,
            observedWeeks = observedWeeks.toList(),
            observedSections = observedSections.toList(),
            commonTeachingWeekMax = commonTeachingWeekMax,
            sourceTermConsistent = sourceTermConsistent,
            emptyTimetableImpact = if (withoutCourses == 0) {
                "每条班级课表都有课程安排。"
            } else {
                "有 $withoutCourses 条班级课表未返回课程，这些班级不产生占用格，也不会把场地标成有排课。"
            },
            calendarNote = if (retainedWeeks.isEmpty()) {
                "来源未附带校历。观察到的周次连续落在已核定范围内。"
            } else {
                "来源未附带校历。已核定周次是课程结束周众数 $commonTeachingWeekMax 以内、且从第 1 周连续出现的周次。" +
                    "第 ${retainedWeeks.sorted().joinToString("、")} 周仍保留在索引中，查询时标明与校历的对应关系待核验。"
            },
        )
        val draft = CampusSnapshot(
            formatVersion = FORMAT_VERSION,
            academicYear = academicYear,
            term = bundle.term,
            xnm = xnm,
            xqm = xqm,
            sourceDigest = "",
            sourceFingerprints = bundle.sourceFingerprints.toSortedMap(),
            rooms = rooms,
            occupancy = occupancy.mapValues { (_, cells) -> cells.toSet() }.toSortedMap(),
            verifiedWeeks = verifiedWeeks,
            retainedUnverifiedWeeks = retainedWeeks,
            verifiedSections = verifiedSections,
            diagnostics = diagnostics,
        )
        return draft.copy(sourceDigest = CampusDigest.of(draft))
    }

    private fun compareUsage(
        rawTimetable: Set<CellKey>,
        normalizedTimetable: Set<CellKey>,
        usage: Set<UsageCell>?,
    ): UsageComparison {
        if (usage == null) return UsageComparison(0, 0, null)
        val rawUsage = usage.map { CellKey(it.place, it.week, it.dayOfWeek, it.section) }.toSet()
        val normalizedUsage = usage.map {
            CellKey(CampusNames.normalize(it.place), it.week, it.dayOfWeek, it.section)
        }.toSet()
        return UsageComparison(
            onlyTimetable = (rawTimetable - rawUsage).size,
            onlyUsage = (rawUsage - rawTimetable).size,
            normalizedMatch = normalizedTimetable == normalizedUsage,
        )
    }

    private data class CellKey(val place: String, val week: Int, val dayOfWeek: Int, val section: Int)
    private data class UsageComparison(val onlyTimetable: Int, val onlyUsage: Int, val normalizedMatch: Boolean?)
}
