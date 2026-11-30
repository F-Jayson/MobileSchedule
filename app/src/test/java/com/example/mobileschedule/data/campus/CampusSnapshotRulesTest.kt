package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.SourceScope
import com.example.mobileschedule.data.model.TodayCourseItem
import com.example.mobileschedule.data.model.TodaySchedule
import com.example.mobileschedule.data.rules.ScheduleRules
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CampusSnapshotRulesTest {

    @Test
    fun sameSourceRebuildsTheSameDigestAndIndex() {
        val first = CampusIndexBuilder.build(sampleBundle())
        val second = CampusIndexBuilder.build(sampleBundle())
        assertEquals(first, second)
        assertEquals(first.sourceDigest, second.sourceDigest)
        assertTrue(first.sourceDigest.isNotBlank())
        assertEquals(CampusDigest.of(first), first.sourceDigest)
    }

    @Test
    fun exactCampusSeparatesRoomsThatShareAName() {
        val snapshot = CampusIndexBuilder.build(sampleBundle())
        val qishan = snapshot.rooms.single { it.id == "qishan-lib" }
        val cangshan = snapshot.rooms.single { it.id == "cangshan-lib" }
        assertEquals(RoomCoverage.CONFIRMED, qishan.coverage)
        assertEquals(RoomCoverage.NO_SCHEDULE_COVERAGE, cangshan.coverage)
        assertTrue(OccupancyCell(1, 1, 1) in snapshot.occupancy.getValue("qishan-lib"))
        assertFalse(snapshot.occupancy.containsKey("cangshan-lib"))
    }

    @Test
    fun duplicateNameOnOneCampusStaysUnresolved() {
        val snapshot = CampusIndexBuilder.build(sampleBundle())
        val ambiguous = snapshot.rooms.filter { it.name == "同名教室" }
        assertEquals(2, ambiguous.size)
        assertTrue(ambiguous.all { it.coverage == RoomCoverage.IDENTITY_AMBIGUOUS })
        assertTrue(snapshot.occupancy.keys.none { id -> ambiguous.any { it.id == id } })
        assertEquals(1, snapshot.diagnostics.ambiguousPlaces.size)
        val result = query(snapshot, campus = "旗山校区", week = 1, sections = listOf(1))
        val hits = result.insufficient.filter { it.room.name == "同名教室" }
        assertEquals(2, hits.size)
        assertTrue(hits.all { it.reason == CampusQueryReasons.AMBIGUOUS })
    }

    @Test
    fun trailingSpaceIsReportedAndNotWrittenIntoTheIndex() {
        val bundle = sampleBundle(
            extraRooms = listOf(room("spaced", "致广1-104", "旗山校区")),
            extraCourses = listOf(course("旗山校区", "致广1-104 ", 1, listOf(3), listOf(1))),
            usage = setOf(UsageCell("致广1-104", 1, 1, 3)),
        )
        val snapshot = CampusIndexBuilder.build(bundle)
        assertEquals(1, snapshot.diagnostics.normalizationAssists.size)
        assertFalse(snapshot.occupancy.containsKey("spaced"))
        assertEquals(RoomCoverage.NO_SCHEDULE_COVERAGE, snapshot.rooms.single { it.id == "spaced" }.coverage)
        assertTrue(snapshot.diagnostics.rawCellsOnlyInTimetable > 0)
        assertTrue(snapshot.diagnostics.rawCellsOnlyInUsage > 0)
    }

    @Test
    fun oddEvenWeekendAndCrossSectionCellsStayDiscrete() {
        val snapshot = CampusIndexBuilder.build(sampleBundle())
        val cells = snapshot.occupancy.getValue("odd-room")
        assertTrue(OccupancyCell(1, 7, 1) in cells)
        assertTrue(OccupancyCell(1, 7, 2) in cells)
        assertFalse(cells.any { it.week == 2 })
        val weekend = query(snapshot, campus = "旗山校区", week = 1, day = 7, sections = listOf(1, 2), categories = setOf("普通教室"))
        assertEquals(RoomAvailability.OCCUPIED, weekend.matched.single { it.room.id == "odd-room" }.availability)
        val evenWeek = query(snapshot, campus = "旗山校区", week = 2, day = 7, sections = listOf(1, 2), categories = setOf("普通教室"))
        assertEquals(RoomAvailability.FREE_IN_SNAPSHOT, evenWeek.matched.single { it.room.id == "odd-room" }.availability)
    }

    @Test
    fun occupiedSectionInsideARangeMarksTheRoomOccupied() {
        val snapshot = directSnapshot(
            rooms = listOf(confirmed("a", "A")),
            occupancy = mapOf("a" to setOf(OccupancyCell(14, 1, 2))),
        )
        val result = query(snapshot, campus = "旗山校区", week = 14, sections = listOf(1, 2, 3))
        val hit = result.matched.single()
        assertEquals(RoomAvailability.OCCUPIED, hit.availability)
        assertEquals(listOf(2), hit.occupiedSections)
        assertEquals(listOf(1, 3), hit.clearSections)
    }

    @Test
    fun missingCoverageOtherTermAndUnverifiedWeekStayInsufficient() {
        val snapshot = directSnapshot(
            rooms = listOf(confirmed("covered", "有覆盖"), plain("bare", "无覆盖")),
            occupancy = mapOf("covered" to setOf(OccupancyCell(1, 1, 1))),
            verifiedWeeks = setOf(1, 14),
            retained = setOf(20, 22),
        )
        val missing = query(snapshot, campus = "旗山校区", week = 14, sections = listOf(3, 4))
        assertEquals(RoomAvailability.FREE_IN_SNAPSHOT, missing.matched.single { it.room.id == "covered" }.availability)
        assertEquals(CampusQueryReasons.NO_COVERAGE, missing.insufficient.single().reason)

        val otherTerm = query(snapshot, campus = "旗山校区", week = 14, sections = listOf(3, 4), termMatches = false)
        assertEquals(0, otherTerm.freeCount)
        assertTrue(otherTerm.insufficient.all { it.reason == CampusQueryReasons.TERM })

        val week20 = query(snapshot, campus = "旗山校区", week = 20, sections = listOf(3, 4))
        assertEquals(CampusQueryReasons.WEEK_RETAINED, week20.insufficient.single { it.room.id == "covered" }.reason)
        assertTrue(OccupancyCell(20, 1, 1) !in snapshot.occupancy.getValue("covered"))
    }

    @Test
    fun retainedWeeksFollowTheCommonTeachingSpan() {
        val snapshot = CampusIndexBuilder.build(weekSpanBundle())
        assertEquals((1..18).toSet(), snapshot.verifiedWeeks)
        assertEquals(setOf(20, 22), snapshot.retainedUnverifiedWeeks)
        assertTrue(snapshot.diagnostics.calendarNote.contains("20"))
        assertTrue(snapshot.diagnostics.calendarNote.contains("22"))
        assertTrue(OccupancyCell(20, 1, 1) in snapshot.occupancy.getValue("span-room"))
        val result = query(snapshot, campus = "旗山校区", week = 20, sections = listOf(1), categories = setOf("普通教室"))
        assertEquals(CampusQueryReasons.WEEK_RETAINED, result.insufficient.single().reason)
    }

    @Test
    fun duplicateKeysAndEmptyTimetablesAreExplained() {
        val snapshot = CampusIndexBuilder.build(sampleBundle())
        val duplicate = snapshot.diagnostics.duplicateKeys.single()
        assertTrue(duplicate.coursesDiffer)
        assertFalse(snapshot.diagnostics.timetableExportsTjkbzxsdm)
        assertEquals(2, snapshot.diagnostics.recordsAwaitingClassVerification)
        assertEquals(1, snapshot.diagnostics.timetablesWithoutCourses)
        assertTrue(snapshot.diagnostics.emptyTimetableImpact.contains("1"))
    }

    @Test
    fun codecRejectsATamperedSnapshotAndStoreKeepsThePreviousOne() {
        val snapshot = CampusIndexBuilder.build(sampleBundle())
        val encoded = CampusSnapshotCodec.encode(snapshot)
        assertEquals(snapshot, CampusSnapshotCodec.decode(encoded))
        val tampered = encoded.replace(snapshot.rooms.first().name, snapshot.rooms.first().name + "改")
        val error = runCatching { CampusSnapshotCodec.decode(tampered) }.exceptionOrNull()
        assertTrue(error is CampusSnapshotFormatException)
        assertEquals("快照校验失败：内容摘要不一致", (error as CampusSnapshotFormatException).reason)

        val directory = File(System.getProperty("java.io.tmpdir"), "campus-store-${System.nanoTime()}")
        val store = CampusSnapshotStore(directory)
        val first = store.import(encoded) as CampusImportResult.Activated
        assertFalse(first.reused)
        val second = store.import(encoded) as CampusImportResult.Activated
        assertTrue(second.reused)
        val rejected = store.import("{") as CampusImportResult.Rejected
        assertTrue(rejected.reason.contains("JSON"))
        val still = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(snapshot.sourceDigest, still.snapshot.sourceDigest)

        File(directory, "${snapshot.sourceDigest}.json").writeText("损坏", Charsets.UTF_8)
        store.reload()
        assertTrue(store.active.value is CampusSnapshotLoad.Damaged)
    }

    @Test
    fun personalGapUsesAdjustedSectionsAndMarksMakeupScope() {
        val courses = listOf(arrangement(1, 1, 2), arrangement(2, 5, 6))
        val gaps = PersonalStudyGapRules.gapsBetween(courses)
        assertEquals(listOf(3, 4), gaps.single().sections)

        val snapshot = directSnapshot(rooms = listOf(confirmed("a", "A")), occupancy = emptyMap())
        val monday = LocalDate.of(2026, 9, 7)
        val ready = readySchedule(sourceTermId = "2026-3", date = monday, courses = courses)
        val auto = PersonalStudyGapRules.opening(ready, snapshot, monday, listOf(3, 4))
        assertTrue(auto is RoomFinderOpening.Auto)
        assertEquals(1, (auto as RoomFinderOpening.Auto).week)
        assertNull(auto.scopeNote)

        val makeup = ScheduleOverride(
            semesterId = 1,
            type = ScheduleOverrideType.MAKEUP_DAY,
            sourceDate = monday,
            mappedDate = monday.plusDays(1),
        )
        val marked = PersonalStudyGapRules.opening(ready, snapshot, monday, listOf(3, 4), listOf(makeup))
        assertEquals(PersonalStudyGapRules.MAKEUP_SCOPE_NOTE, (marked as RoomFinderOpening.Auto).scopeNote)

        val unbound = PersonalStudyGapRules.opening(
            readySchedule(sourceTermId = "2025-1", date = monday, courses = courses),
            snapshot,
            monday,
            listOf(3, 4),
        )
        assertTrue(unbound is RoomFinderOpening.Manual)
        assertTrue((unbound as RoomFinderOpening.Manual).reason.contains("未与个人课表绑定"))

        val noConfig = PersonalStudyGapRules.opening(
            TodaySchedule.ConfigRequired(ready.semester.copy(config = null)),
            snapshot,
            monday,
            listOf(3, 4),
        )
        assertTrue((noConfig as RoomFinderOpening.Manual).reason.contains("日期尚未配置"))

        val noSnapshot = PersonalStudyGapRules.opening(ready, null, monday, listOf(3, 4))
        assertTrue((noSnapshot as RoomFinderOpening.Manual).reason.contains("尚未导入"))
    }

    @Test
    fun confirmedSectionClockRequiresACompleteTimetable() {
        val times = ScheduleRules.defaultSectionTimes
        assertEquals("10:20–12:00", confirmedSectionClock(times, listOf(3, 4), confirmed = true))
        assertNull(confirmedSectionClock(times, listOf(3, 4), confirmed = false))
        assertNull(confirmedSectionClock(emptyList(), listOf(3, 4), confirmed = true))
    }

    private fun query(
        snapshot: CampusSnapshot,
        campus: String,
        week: Int,
        day: Int = 1,
        sections: List<Int>,
        categories: Set<String> = setOf("普通教室", "多媒体教室"),
        termMatches: Boolean = true,
    ): CampusQueryResult {
        val outcome = CampusRoomQueryRules.query(
            snapshot,
            CampusRoomQuery(campus, null, categories, week, day, sections, termMatches),
        )
        return (outcome as CampusQueryOutcome.Ready).result
    }

    private fun sampleBundle(
        extraRooms: List<CampusRoomRecord> = emptyList(),
        extraCourses: List<CampusCourseRow> = emptyList(),
        usage: Set<UsageCell>? = null,
    ): CampusSourceBundle {
        val span = (1..18).toList()
        val courses = listOf(
            course("旗山校区", "图书馆", 1, listOf(1), listOf(1)),
            course("旗山校区", "同名教室", 1, listOf(1), listOf(1)),
            course("旗山校区", "单周教室", 7, listOf(1, 2), listOf(1, 3, 5)),
        ) + extraCourses
        val duplicateA = course("旗山校区", "图书馆", 2, listOf(3), span)
        val duplicateB = course("旗山校区", "无课教室", 2, listOf(3), span)
        return CampusSourceBundle(
            year = 2026,
            term = 1,
            classes = listOf(
                classRecord("class-a"),
                classRecord("class-b"),
            ),
            timetables = listOf(
                CampusTimetableRecord("class-a", "甲班", courses, false),
                CampusTimetableRecord("dup", "重复班", listOf(duplicateA), false),
                CampusTimetableRecord("dup", "重复班", listOf(duplicateB), false),
                CampusTimetableRecord("empty", "空班", emptyList(), false),
            ),
            rooms = listOf(
                room("qishan-lib", "图书馆", "旗山校区", category = "多媒体教室"),
                room("cangshan-lib", "图书馆", "仓山校区", category = "多媒体教室"),
                room("same-1", "同名教室", "旗山校区"),
                room("same-2", "同名教室", "旗山校区"),
                room("odd-room", "单周教室", "旗山校区"),
                room("bare-room", "无课教室", "旗山校区"),
            ) + extraRooms,
            usageCells = usage,
            sourceFingerprints = mapOf("sample.json" to "ABC"),
        )
    }

    private fun weekSpanBundle(): CampusSourceBundle {
        val span = (1..18).toList()
        return CampusSourceBundle(
            year = 2026,
            term = 1,
            classes = listOf(classRecord("span")),
            timetables = listOf(
                CampusTimetableRecord(
                    "span",
                    "跨周",
                    listOf(
                        course("旗山校区", "跨周教室", 1, listOf(1), span),
                        course("旗山校区", "跨周教室", 1, listOf(1), span),
                        course("旗山校区", "跨周教室", 1, listOf(1), listOf(20)),
                        course("旗山校区", "跨周教室", 1, listOf(1), listOf(22)),
                    ),
                    false,
                ),
            ),
            rooms = listOf(room("span-room", "跨周教室", "旗山校区")),
            usageCells = null,
        )
    }

    private fun classRecord(key: String) = CampusClassRecord(
        key = key,
        className = key,
        tjkbzxsdm = "0",
        xnm = "2026",
        xqm = "3",
        academicYearName = "2026-2027",
    )

    private fun room(
        id: String,
        name: String,
        campus: String,
        building: String = "教学楼",
        category: String = "普通教室",
    ) = CampusRoomRecord(id, name, campus, building, category, 40)

    private fun course(
        campus: String,
        place: String,
        weekday: Int,
        sessions: List<Int>,
        weeks: List<Int>,
    ) = CampusCourseRow(weekday, sessions, weeks, campus, place, "$place|$weekday|$sessions|$weeks")

    private fun confirmed(id: String, name: String) = CampusRoom(id, name, "旗山校区", "楼", "普通教室", 40, RoomCoverage.CONFIRMED)

    private fun plain(id: String, name: String) = CampusRoom(id, name, "旗山校区", "楼", "普通教室", null, RoomCoverage.NO_SCHEDULE_COVERAGE)

    private fun directSnapshot(
        rooms: List<CampusRoom>,
        occupancy: Map<String, Set<OccupancyCell>>,
        verifiedWeeks: Set<Int> = setOf(1, 14),
        retained: Set<Int> = emptySet(),
    ) = CampusSnapshot(
        formatVersion = 1,
        academicYear = "2026-2027",
        term = 1,
        xnm = "2026",
        xqm = "3",
        sourceDigest = "DIRECT",
        sourceFingerprints = emptyMap(),
        rooms = rooms,
        occupancy = occupancy,
        verifiedWeeks = verifiedWeeks,
        retainedUnverifiedWeeks = retained,
        verifiedSections = (1..12).toSet(),
        diagnostics = CampusDiagnostics(
            classDirectoryCount = 0,
            uniqueDirectoryKeys = 0,
            timetableCount = 0,
            timetablesWithCourses = 0,
            timetablesWithoutCourses = 0,
            courseRows = 0,
            skippedCourseRows = 0,
            uniqueTimetableKeys = 0,
            duplicateKeys = emptyList(),
            timetableExportsTjkbzxsdm = false,
            recordsAwaitingClassVerification = 0,
            placeCombinations = 0,
            uniquePlaceMatches = 0,
            ambiguousPlaces = emptyList(),
            unmatchedPlaces = emptyList(),
            normalizationAssists = emptyList(),
            rawCellsOnlyInTimetable = 0,
            rawCellsOnlyInUsage = 0,
            normalizedCellCount = 0,
            normalizedCellsMatch = null,
            roomIndexedCellCount = occupancy.values.sumOf { it.size },
            observedWeeks = verifiedWeeks.sorted(),
            observedSections = (1..12).toList(),
            commonTeachingWeekMax = verifiedWeeks.maxOrNull() ?: 0,
            sourceTermConsistent = true,
            emptyTimetableImpact = "",
            calendarNote = "",
        ),
    )

    private fun arrangement(id: Long, start: Int, end: Int) = CourseArrangement(
        id = id,
        semesterId = 1,
        name = "课程$id",
        teacher = null,
        location = null,
        dayOfWeek = 1,
        startSection = start,
        endSection = end,
        weeks = setOf(1),
        origin = CourseOrigin.Manual,
    )

    private fun readySchedule(sourceTermId: String, date: LocalDate, courses: List<CourseArrangement>): TodaySchedule.Ready {
        val config = SemesterConfig(date, 19, 12, ScheduleRules.defaultSectionTimes, 1)
        val semester = Semester(1, "2026-2027-1", setOf(SourceScope("fjnu", "zhengfang", sourceTermId)), config)
        return TodaySchedule.Ready(
            semester = semester,
            currentWeek = 1,
            date = date,
            dayOfWeek = 1,
            courses = courses.map {
                TodayCourseItem(it, LocalTime.of(8, 20), LocalTime.of(10, 0), com.example.mobileschedule.data.model.CourseStatus.UPCOMING)
            },
        )
    }

}
