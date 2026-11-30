package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.model.SectionTime

object CampusRoomQueryRules {
    val DEFAULT_CATEGORIES = setOf("普通教室", "多媒体教室")

    fun query(snapshot: CampusSnapshot, request: CampusRoomQuery, scopeNote: String? = null): CampusQueryOutcome {
        val campus = request.campus.trim()
        if (campus.isEmpty()) return CampusQueryOutcome.Invalid("请选择校区")
        if (request.categories.isEmpty()) return CampusQueryOutcome.Invalid("请选择场地类别")
        if (request.dayOfWeek !in 1..7) return CampusQueryOutcome.Invalid("请选择星期")
        if (request.week < 1) return CampusQueryOutcome.Invalid("请选择教学周")
        val sections = request.sections.distinct().sorted()
        if (sections.isEmpty()) return CampusQueryOutcome.Invalid("请选择节次")
        if (sections.any { it < 1 }) return CampusQueryOutcome.Invalid("节次需要从第 1 节开始编号")

        val building = request.building?.trim()?.takeIf { it.isNotEmpty() }
        val selected = snapshot.rooms.filter { room ->
            room.campus == campus &&
                (building == null || room.building == building) &&
                room.category in request.categories
        }
        val hits = selected.map { room -> classify(snapshot, room, request.copy(sections = sections)) }
        val matched = hits.filter { it.availability != RoomAvailability.INSUFFICIENT }
            .sortedWith(hitOrder)
        val insufficient = hits.filter { it.availability == RoomAvailability.INSUFFICIENT }
            .sortedWith(hitOrder)
        val reasonCounts = insufficient.mapNotNull { it.reason }
            .groupingBy { it }
            .eachCount()
            .toSortedMap()
        return CampusQueryOutcome.Ready(
            CampusQueryResult(
                matched = matched,
                insufficient = insufficient,
                insufficientReasonCounts = reasonCounts,
                scopeNote = scopeNote,
            ),
        )
    }

    private fun classify(snapshot: CampusSnapshot, room: CampusRoom, request: CampusRoomQuery): RoomQueryHit {
        val reason = when {
            !request.snapshotTermMatchesQuery -> CampusQueryReasons.TERM
            room.coverage == RoomCoverage.IDENTITY_AMBIGUOUS -> CampusQueryReasons.AMBIGUOUS
            room.coverage != RoomCoverage.CONFIRMED -> CampusQueryReasons.NO_COVERAGE
            request.week !in snapshot.verifiedWeeks -> {
                if (request.week in snapshot.retainedUnverifiedWeeks) CampusQueryReasons.WEEK_RETAINED
                else CampusQueryReasons.WEEK_ABSENT
            }
            request.sections.any { it !in snapshot.verifiedSections } -> CampusQueryReasons.SECTION
            else -> null
        }
        if (reason != null) {
            return RoomQueryHit(room, RoomAvailability.INSUFFICIENT, reason, emptyList(), emptyList())
        }
        val occupied = request.sections.filter { section ->
            OccupancyCell(request.week, request.dayOfWeek, section) in snapshot.occupancy[room.id].orEmpty()
        }
        return if (occupied.isNotEmpty()) {
            RoomQueryHit(
                room = room,
                availability = RoomAvailability.OCCUPIED,
                reason = null,
                occupiedSections = occupied,
                clearSections = request.sections.filter { it !in occupied },
            )
        } else {
            RoomQueryHit(
                room = room,
                availability = RoomAvailability.FREE_IN_SNAPSHOT,
                reason = null,
                occupiedSections = emptyList(),
                clearSections = request.sections,
            )
        }
    }

    private val hitOrder = compareBy<RoomQueryHit>(
        { if (it.availability == RoomAvailability.FREE_IN_SNAPSHOT) 0 else 1 },
        { it.room.building },
        { it.room.name },
        { it.room.id },
    )
}

sealed interface CampusQueryOutcome {
    data class Invalid(val message: String) : CampusQueryOutcome
    data class Ready(val result: CampusQueryResult) : CampusQueryOutcome
}

fun confirmedSectionClock(times: List<SectionTime>, sections: List<Int>, confirmed: Boolean): String? {
    if (!confirmed || sections.isEmpty()) return null
    val start = times.firstOrNull { it.section == sections.min() }?.start ?: return null
    val end = times.firstOrNull { it.section == sections.max() }?.end ?: return null
    return "$start–$end"
}
