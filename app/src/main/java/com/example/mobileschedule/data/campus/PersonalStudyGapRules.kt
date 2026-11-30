package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SourceScope
import com.example.mobileschedule.data.model.TodaySchedule
import java.time.LocalDate

data class StudySectionGap(
    val sections: List<Int>,
    val label: String,
)

sealed interface RoomFinderOpening {
    data class Manual(
        val reason: String,
        val week: Int? = null,
        val dayOfWeek: Int? = null,
        val sections: List<Int> = emptyList(),
        val scopeNote: String? = null,
    ) : RoomFinderOpening

    data class Auto(
        val week: Int,
        val dayOfWeek: Int,
        val sections: List<Int>,
        val scopeNote: String?,
    ) : RoomFinderOpening
}

object PersonalStudyGapRules {
    const val MAKEUP_SCOPE_NOTE = "个人调休已改写这一天的课表。校园占用仍按快照里的教学周和星期计算，这一天的校园排课来源待核验。"

    fun gapsBetween(courses: List<CourseArrangement>): List<StudySectionGap> {
        val ordered = courses.sortedWith(compareBy(CourseArrangement::startSection, CourseArrangement::endSection, CourseArrangement::id))
        return ordered.zipWithNext { previous, next ->
            val sections = ((previous.endSection + 1) until next.startSection).toList()
            if (sections.isEmpty()) null
            else StudySectionGap(sections, "第${sections.first()}–${sections.last()}节")
        }.filterNotNull()
    }

    fun termBound(snapshot: CampusSnapshot, scopes: Set<SourceScope>): Boolean {
        val accepted = setOf(
            "${snapshot.xnm}-${snapshot.xqm}",
            "${snapshot.xnm}-${snapshot.term}",
            "${snapshot.academicYear}-${snapshot.term}",
        )
        return scopes.any { it.sourceTermId in accepted }
    }

    fun opening(
        schedule: TodaySchedule,
        snapshot: CampusSnapshot?,
        today: LocalDate,
        requestedSections: List<Int>,
        overrides: List<ScheduleOverride> = emptyList(),
    ): RoomFinderOpening {
        val sections = requestedSections.distinct().sorted()
        val scopeNote = scopeNote(schedule, today, overrides)
        if (snapshot == null) {
            return RoomFinderOpening.Manual("尚未导入校园快照", sections = sections, scopeNote = scopeNote)
        }
        val ready = schedule as? TodaySchedule.Ready
        val week = ready?.currentWeek
        val day = ready?.dayOfWeek
        when (schedule) {
            TodaySchedule.NoActiveSemester ->
                return RoomFinderOpening.Manual("还没有个人课表，请选择校园数据的教学周、星期和节次", sections = sections)
            is TodaySchedule.ConfigRequired ->
                return RoomFinderOpening.Manual("学期日期尚未配置，请选择校园数据的教学周、星期和节次", sections = sections)
            is TodaySchedule.BeforeSemester, is TodaySchedule.AfterSemester ->
                return RoomFinderOpening.Manual("这一天不在已配置的学期日期内，请选择校园数据的教学周、星期和节次", sections = sections, scopeNote = scopeNote)
            is TodaySchedule.Ready -> Unit
        }
        if (ready == null) {
            return RoomFinderOpening.Manual("请选择校园数据的教学周、星期和节次", sections = sections, scopeNote = scopeNote)
        }
        if (!termBound(snapshot, ready.semester.sourceBindings)) {
            return RoomFinderOpening.Manual(
                reason = "校园学期未与个人课表绑定，请确认教学周、星期和节次",
                week = week,
                dayOfWeek = day,
                sections = sections,
                scopeNote = scopeNote,
            )
        }
        if (week == null || week !in snapshot.verifiedWeeks) {
            return RoomFinderOpening.Manual(
                reason = "该日期对应的教学周尚未与校历核定，请确认后再查询",
                week = week,
                dayOfWeek = day,
                sections = sections,
                scopeNote = scopeNote,
            )
        }
        if (sections.isEmpty()) {
            return RoomFinderOpening.Manual(
                reason = "请选择要查询的节次",
                week = week,
                dayOfWeek = day,
                scopeNote = scopeNote,
            )
        }
        if (sections.any { it !in snapshot.verifiedSections }) {
            return RoomFinderOpening.Manual(
                reason = "所选节次超出已核定范围，请确认后再查询",
                week = week,
                dayOfWeek = day,
                sections = sections,
                scopeNote = scopeNote,
            )
        }
        return RoomFinderOpening.Auto(week, day ?: today.dayOfWeek.value, sections, scopeNote)
    }

    fun scopeNote(schedule: TodaySchedule, today: LocalDate, overrides: List<ScheduleOverride>): String? {
        val semesterId = when (schedule) {
            is TodaySchedule.Ready -> schedule.semester.id
            is TodaySchedule.ConfigRequired -> schedule.semester.id
            is TodaySchedule.BeforeSemester -> schedule.semester.id
            is TodaySchedule.AfterSemester -> schedule.semester.id
            TodaySchedule.NoActiveSemester -> return null
        }
        val personalAdjustment = overrides.any { override ->
            override.semesterId == semesterId &&
                override.sourceDate == today &&
                (override.type == ScheduleOverrideType.MAKEUP_DAY || override.type == ScheduleOverrideType.HOLIDAY_OFF)
        }
        return if (personalAdjustment) MAKEUP_SCOPE_NOTE else null
    }

    fun boundSemester(snapshot: CampusSnapshot?, semester: Semester?): Boolean {
        if (snapshot == null || semester == null) return false
        return termBound(snapshot, semester.sourceBindings)
    }
}
