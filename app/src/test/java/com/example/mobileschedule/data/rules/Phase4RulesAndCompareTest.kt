package com.example.mobileschedule.data.rules

import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.ui.compare.FreeTimeCompareEngine
import com.example.mobileschedule.ui.compare.PeerSchedule
import com.example.mobileschedule.ui.compare.PeerSlot
import com.example.mobileschedule.ui.compare.SlotOccupancyStatus
import com.example.mobileschedule.ui.schedule.ScheduleDisplayDefaults
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Phase4RulesAndCompareTest {

    private val monday = LocalDate.of(2026, 9, 7)
    private val config = SemesterConfig(monday, 18, 12, emptyList(), 1L)

    private val monCourse = CourseArrangement(
        id = 1L, semesterId = 1L, name = "高等数学", teacher = "张教授", location = "知明1-101",
        dayOfWeek = 1, startSection = 1, endSection = 2, weeks = (1..16).toSet(), origin = CourseOrigin.Manual,
    )
    private val wedCourse = CourseArrangement(
        id = 2L, semesterId = 1L, name = "软件工程", teacher = "王老师", location = "笃行2-305",
        dayOfWeek = 3, startSection = 3, endSection = 4, weeks = (1..16).toSet(), origin = CourseOrigin.Manual,
    )

    @Test
    fun fjnuStandardSectionDefaultsCoverAllTwelveSectionsIncludingEvening() {
        assertEquals(12, ScheduleDisplayDefaults.fjnuStandardSections.size)
        val sec9 = ScheduleDisplayDefaults.forSection(config, 9)
        val sec12 = ScheduleDisplayDefaults.forSection(config, 12)
        assertNotNull(sec9)
        assertNotNull(sec12)
        assertEquals(LocalTime.of(18, 30), sec9!!.start)
        assertEquals(LocalTime.of(22, 0), sec12!!.end)
    }

    @Test
    fun singleWeekCancelAndRelocateDoNotAffectOtherWeeks() {
        val overrides = listOf(
            ScheduleOverride(
                id = 10L, semesterId = 1L, type = ScheduleOverrideType.CANCEL_COURSE,
                targetCourseId = 1L, targetWeek = 2, reason = "老师出差停课",
            ),
            ScheduleOverride(
                id = 11L, semesterId = 1L, type = ScheduleOverrideType.RESCHEDULE_COURSE,
                targetCourseId = 2L, targetWeek = 2, overrideLocation = "知明3-402", reason = "临时换教室",
            ),
        )

        val week1 = ScheduleOverrideRules.applyToWeek(1L, config, 1, listOf(monCourse, wedCourse), overrides)
        assertEquals(2, week1.arrangements.size)
        assertEquals("笃行2-305", week1.arrangements.first { it.id == 2L }.location)

        val week2 = ScheduleOverrideRules.applyToWeek(1L, config, 2, listOf(monCourse, wedCourse), overrides)
        assertEquals(1, week2.arrangements.size)
        assertEquals(2L, week2.arrangements.single().id)
        assertEquals("知明3-402", week2.arrangements.single().location)
    }

    @Test
    fun holidayOffAndMakeupDaySwapWorkCorrectly() {
        val wednesdayDate = monday.plusDays(2) // 2026-09-09 (Wed)
        val sundayDate = monday.plusDays(6)    // 2026-09-13 (Sun)
        val overrides = listOf(
            ScheduleOverride(
                id = 20L, semesterId = 1L, type = ScheduleOverrideType.HOLIDAY_OFF,
                sourceDate = wednesdayDate, reason = "节假日放假",
            ),
            ScheduleOverride(
                id = 21L, semesterId = 1L, type = ScheduleOverrideType.MAKEUP_DAY,
                sourceDate = sundayDate, mappedDate = wednesdayDate, reason = "周日补周三课",
            ),
        )

        val wedCourses = ScheduleOverrideRules.applyToDay(1L, config, wednesdayDate, listOf(monCourse, wedCourse), overrides)
        assertTrue(wedCourses.isEmpty())

        val sunCourses = ScheduleOverrideRules.applyToDay(1L, config, sundayDate, listOf(monCourse, wedCourse), overrides)
        assertEquals(1, sunCourses.size)
        assertEquals("软件工程", sunCourses.single().name)
        assertEquals(7, sunCourses.single().dayOfWeek)
    }

    @Test
    fun freeTimeCompareEngineComputesOccupancyAndBestCommonWindows() {
        val self = FreeTimeCompareEngine.fromSelfArrangements("我", listOf(monCourse, wedCourse))
        val peer = PeerSchedule(
            id = "peer1",
            ownerName = "舍友",
            arrangements = listOf(
                PeerSlot("大学物理", 1, 1, 2, (1..16).toSet()), // both busy Mon 1-2
                PeerSlot("大学英语", 1, 3, 4, (1..16).toSet()), // peer busy Mon 3-4
            ),
        )
        val matrix = FreeTimeCompareEngine.buildMatrix(listOf(self, peer), week = 1, totalSections = 4)
        val mon1 = matrix.first { it.dayOfWeek == 1 && it.section == 1 }
        val mon3 = matrix.first { it.dayOfWeek == 1 && it.section == 3 }
        val tue1 = matrix.first { it.dayOfWeek == 2 && it.section == 1 }

        assertEquals(SlotOccupancyStatus.ALL_BUSY, mon1.status)
        assertEquals(SlotOccupancyStatus.PARTIAL_BUSY, mon3.status)
        assertEquals(SlotOccupancyStatus.ALL_FREE, tue1.status)

        val windows = FreeTimeCompareEngine.findBestCommonFreeWindows(matrix, minSpan = 2)
        assertTrue(windows.any { it.dayOfWeek == 2 && it.startSection == 1 && it.endSection == 4 })
    }

    @Test
    fun freeTimeCompareEngineParsesStandardBackupJson() {
        val json = """
            {
              "formatVersion": 1,
              "semester": { "displayName": "2026秋 · 舍友A" },
              "arrangements": [
                { "name": "计算机网络", "dayOfWeek": 2, "startSection": 5, "endSection": 6, "weeks": [1, 2, 3] }
              ]
            }
        """.trimIndent()
        val parsed = FreeTimeCompareEngine.parseBackupJson(json).getOrThrow()
        assertEquals("2026秋 · 舍友A", parsed.ownerName)
        assertEquals(1, parsed.arrangements.size)
        assertEquals("计算机网络", parsed.arrangements.single().courseName)
    }
}
