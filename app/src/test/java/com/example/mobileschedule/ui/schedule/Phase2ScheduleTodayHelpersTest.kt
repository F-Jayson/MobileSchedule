package com.example.mobileschedule.ui.schedule

import com.example.mobileschedule.data.model.SectionTime
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.ui.today.TodayTimelineHelper
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Phase2ScheduleTodayHelpersTest {

    private val defaultConfig = SemesterConfig(
        firstWeekMonday = LocalDate.of(2026, 9, 7),
        totalWeeks = 18,
        totalSections = 8,
        sectionTimes = emptyList(),
        revision = 1L,
    )

    @Test
    fun smartWeekendMode_expandsOnlyWhenWeekendCoursesExist() {
        val autoOptions = ScheduleDisplayOptions(weekendDisplayMode = WeekendDisplayMode.AUTO_SMART)
        assertFalse(autoOptions.shouldShowWeekendFor(hasWeekendCourses = false))
        assertTrue(autoOptions.shouldShowWeekendFor(hasWeekendCourses = true))

        val alwaysOptions = ScheduleDisplayOptions(weekendDisplayMode = WeekendDisplayMode.ALWAYS_SHOW)
        assertTrue(alwaysOptions.shouldShowWeekendFor(hasWeekendCourses = false))
        assertTrue(alwaysOptions.shouldShowWeekendFor(hasWeekendCourses = true))

        val hideOptions = ScheduleDisplayOptions(weekendDisplayMode = WeekendDisplayMode.HIDE_WEEKEND)
        assertFalse(hideOptions.shouldShowWeekendFor(hasWeekendCourses = false))
        assertFalse(hideOptions.shouldShowWeekendFor(hasWeekendCourses = true))
    }

    @Test
    fun legacyShowWeekendFalse_mapsToHideWeekendModeByDefault() {
        val legacyHidden = ScheduleDisplayOptions(showWeekend = false)
        assertEquals(WeekendDisplayMode.HIDE_WEEKEND, legacyHidden.weekendDisplayMode)
        assertFalse(legacyHidden.shouldShowWeekendFor(hasWeekendCourses = true))
    }

    @Test
    fun timeIndicator_computesInClassAndBreakPositionsAccurately() {
        // Before 08:20 -> null
        assertNull(ScheduleTimeIndicatorHelper.compute(LocalTime.of(7, 30), defaultConfig))

        // Midpoint of section 1 (08:20 - 09:05) -> ~0.5
        val inSection1 = ScheduleTimeIndicatorHelper.compute(LocalTime.of(8, 42), defaultConfig)
        assertNotNull(inSection1)
        assertEquals(1, inSection1!!.activeSection)
        assertTrue(inSection1.isInClassSection)
        assertEquals(22f / 45f, inSection1.sectionPosition, 0.02f)

        // Lunch break between section 4 (ends 12:00) and section 5 (starts 14:00)
        val lunch = ScheduleTimeIndicatorHelper.compute(LocalTime.of(13, 0), defaultConfig)
        assertNotNull(lunch)
        assertNull(lunch!!.activeSection)
        assertFalse(lunch.isInClassSection)
        assertEquals(4.0f, lunch.sectionPosition, 0.05f)

        // After 17:30 -> null
        assertNull(ScheduleTimeIndicatorHelper.compute(LocalTime.of(19, 0), defaultConfig))
    }

    @Test
    fun timeIndicator_respectsCustomSectionTimes() {
        val customConfig = defaultConfig.copy(
            totalSections = 2,
            sectionTimes = listOf(
                SectionTime(1, LocalTime.of(8, 0), LocalTime.of(9, 0)),
                SectionTime(2, LocalTime.of(9, 10), LocalTime.of(10, 10)),
            ),
        )
        val halfway = ScheduleTimeIndicatorHelper.compute(LocalTime.of(8, 30), customConfig)
        assertNotNull(halfway)
        assertEquals(1, halfway!!.activeSection)
        assertEquals(0.5f, halfway.sectionPosition, 0.01f)
    }

    @Test
    fun todayTimelineHelper_calculatesLiveClassProgress() {
        val p = TodayTimelineHelper.calculateClassProgress(
            startTime = LocalTime.of(8, 20),
            endTime = LocalTime.of(10, 0),
            now = LocalTime.of(9, 10),
        )
        assertNotNull(p)
        assertEquals(0.5f, p!!, 0.01f)

        assertNull(TodayTimelineHelper.calculateClassProgress(null, LocalTime.of(10, 0), LocalTime.of(9, 0)))
    }

    @Test
    fun todayTimelineHelper_buildsSmartBreakGapLabels() {
        // Short 10-minute gap is omitted
        assertNull(TodayTimelineHelper.calculateBreakGap(LocalTime.of(9, 5), LocalTime.of(9, 15)))

        // 20-minute class break
        val shortBreak = TodayTimelineHelper.calculateBreakGap(LocalTime.of(10, 0), LocalTime.of(10, 20))
        assertNotNull(shortBreak)
        assertEquals("课间休息 · 20分钟", shortBreak!!.label)
        assertFalse(shortBreak.isLunchOrLongBreak)

        // 2-hour lunch break
        val lunch = TodayTimelineHelper.calculateBreakGap(LocalTime.of(12, 0), LocalTime.of(14, 0))
        assertNotNull(lunch)
        assertEquals("午间休息 · 2小时", lunch!!.label)
        assertTrue(lunch.isLunchOrLongBreak)

        // 1h30m dinner break
        val dinner = TodayTimelineHelper.calculateBreakGap(LocalTime.of(17, 30), LocalTime.of(19, 0))
        assertNotNull(dinner)
        assertEquals("晚间休息 · 1小时30分钟", dinner!!.label)
        assertTrue(dinner.isLunchOrLongBreak)
    }
}
