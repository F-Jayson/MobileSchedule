package com.example.mobileschedule.ui.today

import com.example.mobileschedule.data.model.CourseTask
import java.time.LocalDateTime
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TodayFormattersTest {
    private val now = LocalDateTime.of(2026, 12, 9, 10, 0)

    private fun task(title: String, deadline: LocalDateTime) = CourseTask(
        courseId = 1L,
        title = title,
        deadlineEpochMillis = deadline.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(),
    )

    @Test fun pastDeadlineIsMarkedOverdue() {
        val (text, urgent) = formatTodayTaskNotice(task("实验报告", now.minusHours(2)), now)
        assertEquals("实验报告 · 已逾期", text)
        assertTrue(urgent)
    }

    @Test fun sameDayDeadlineShowsTime() {
        val (text, urgent) = formatTodayTaskNotice(task("作业一", now.plusHours(2)), now)
        assertEquals("作业一 · 今天 12:00 截止", text)
        assertTrue(urgent)
    }

    @Test fun tomorrowAndDayAfterUseRelativeWording() {
        val (tomorrow, tomorrowUrgent) = formatTodayTaskNotice(task("作业二", now.plusDays(1)), now)
        assertEquals("作业二 · 明天截止", tomorrow)
        assertTrue(tomorrowUrgent)

        val (dayAfter, dayAfterUrgent) = formatTodayTaskNotice(task("作业三", now.plusDays(2)), now)
        assertEquals("作业三 · 后天截止", dayAfter)
        assertFalse(dayAfterUrgent)
    }

    @Test fun withinAWeekCountsDays() {
        val (text, urgent) = formatTodayTaskNotice(task("作业四", now.plusDays(5)), now)
        assertEquals("作业四 · 5天后截止", text)
        assertFalse(urgent)
    }

    @Test fun farDeadlineFallsBackToDate() {
        val (text, urgent) = formatTodayTaskNotice(task("作业五", now.plusDays(30)), now)
        assertEquals("作业五 · 1月8日截止", text)
        assertFalse(urgent)
    }
}
