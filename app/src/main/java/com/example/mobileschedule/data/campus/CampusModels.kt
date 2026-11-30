package com.example.mobileschedule.data.campus

/**
 * 校园空教室快照。个人课表仍留在原 Room 库，这里只保存场地、占用和覆盖说明。
 */
data class CampusSnapshot(
    val formatVersion: Int,
    val academicYear: String,
    val term: Int,
    val xnm: String,
    val xqm: String,
    val sourceDigest: String,
    val sourceFingerprints: Map<String, String>,
    val rooms: List<CampusRoom>,
    val occupancy: Map<String, Set<OccupancyCell>>,
    val verifiedWeeks: Set<Int>,
    val retainedUnverifiedWeeks: Set<Int>,
    val verifiedSections: Set<Int>,
    val diagnostics: CampusDiagnostics,
) {
    val label: String
        get() = "$academicYear 学年 第${term}学期"

    val digestPrefix: String
        get() = sourceDigest.take(8)
}

data class CampusRoom(
    val id: String,
    val name: String,
    val campus: String,
    val building: String,
    val category: String,
    val capacity: Int?,
    val coverage: RoomCoverage,
)

enum class RoomCoverage {
    CONFIRMED,
    NO_SCHEDULE_COVERAGE,
    IDENTITY_AMBIGUOUS,
}

data class OccupancyCell(val week: Int, val dayOfWeek: Int, val section: Int)

data class CampusDiagnostics(
    val classDirectoryCount: Int,
    val uniqueDirectoryKeys: Int,
    val timetableCount: Int,
    val timetablesWithCourses: Int,
    val timetablesWithoutCourses: Int,
    val courseRows: Int,
    val skippedCourseRows: Int,
    val uniqueTimetableKeys: Int,
    val duplicateKeys: List<DuplicateKeyDiagnostic>,
    val timetableExportsTjkbzxsdm: Boolean,
    val recordsAwaitingClassVerification: Int,
    val placeCombinations: Int,
    val uniquePlaceMatches: Int,
    val ambiguousPlaces: List<PlaceMatchDiagnostic>,
    val unmatchedPlaces: List<PlaceMatchDiagnostic>,
    val normalizationAssists: List<PlaceMatchDiagnostic>,
    val rawCellsOnlyInTimetable: Int,
    val rawCellsOnlyInUsage: Int,
    val normalizedCellCount: Int,
    val normalizedCellsMatch: Boolean?,
    val roomIndexedCellCount: Int,
    val observedWeeks: List<Int>,
    val observedSections: List<Int>,
    val commonTeachingWeekMax: Int,
    val sourceTermConsistent: Boolean,
    val emptyTimetableImpact: String,
    val calendarNote: String,
)

data class DuplicateKeyDiagnostic(
    val key: String,
    val className: String,
    val copies: Int,
    val coursesDiffer: Boolean,
)

data class PlaceMatchDiagnostic(
    val campus: String,
    val place: String,
    val candidateRoomIds: List<String>,
    val detail: String,
)

data class CampusClassRecord(
    val key: String,
    val className: String,
    val tjkbzxsdm: String?,
    val xnm: String?,
    val xqm: String?,
    val academicYearName: String?,
)

data class CampusCourseRow(
    val weekday: Int?,
    val sessions: List<Int>,
    val weeks: List<Int>,
    val campus: String,
    val place: String,
    val fingerprint: String,
)

data class CampusTimetableRecord(
    val key: String,
    val className: String,
    val courses: List<CampusCourseRow>,
    val exportsTjkbzxsdm: Boolean,
)

data class CampusRoomRecord(
    val id: String,
    val name: String,
    val campus: String,
    val building: String,
    val category: String,
    val capacity: Int?,
)

data class UsageCell(
    val place: String,
    val week: Int,
    val dayOfWeek: Int,
    val section: Int,
)

data class CampusSourceBundle(
    val year: Int,
    val term: Int,
    val classes: List<CampusClassRecord>,
    val timetables: List<CampusTimetableRecord>,
    val rooms: List<CampusRoomRecord>,
    val usageCells: Set<UsageCell>?,
    val sourceFingerprints: Map<String, String> = emptyMap(),
)

enum class RoomAvailability {
    OCCUPIED,
    FREE_IN_SNAPSHOT,
    INSUFFICIENT,
}

data class CampusRoomQuery(
    val campus: String,
    val building: String? = null,
    val categories: Set<String> = CampusRoomQueryRules.DEFAULT_CATEGORIES,
    val week: Int,
    val dayOfWeek: Int,
    val sections: List<Int>,
    val snapshotTermMatchesQuery: Boolean = true,
)

data class RoomQueryHit(
    val room: CampusRoom,
    val availability: RoomAvailability,
    val reason: String?,
    val occupiedSections: List<Int>,
    val clearSections: List<Int>,
)

data class CampusQueryResult(
    val matched: List<RoomQueryHit>,
    val insufficient: List<RoomQueryHit>,
    val insufficientReasonCounts: Map<String, Int>,
    val scopeNote: String?,
) {
    val freeCount: Int get() = matched.count { it.availability == RoomAvailability.FREE_IN_SNAPSHOT }
    val occupiedCount: Int get() = matched.count { it.availability == RoomAvailability.OCCUPIED }
}

object CampusQueryReasons {
    const val TERM = "快照与查询学期不一致"
    const val AMBIGUOUS = "场地名称在该校区对应多个场地，身份待核验"
    const val NO_COVERAGE = "目录中的场地缺少可唯一匹配的排课覆盖"
    const val WEEK_RETAINED = "该周次已保留在快照中，与校历的对应关系待核验"
    const val WEEK_ABSENT = "快照不包含该周次"
    const val SECTION = "查询节次超出已核定范围"
}

class CampusSnapshotFormatException(val reason: String) : Exception(reason)
