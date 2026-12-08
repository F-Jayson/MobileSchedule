package com.example.mobileschedule.data.rules

import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.TodaySchedule
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 覆盖「调休/覆盖后今日课表」两条路径：
 * - 常规路径 [ScheduleRules.todaySchedule] 仍按 weeks + dayOfWeek 过滤；
 * - 覆盖路径 [ScheduleRules.todayScheduleResolved] 直接渲染已解析的课程，
 *   不再要求 weeks 命中当前周、也不再要求 dayOfWeek 等于今天（调休会把课挪到别的日期）。
 */
class TodayScheduleResolvedTest {
    private val monday = LocalDate.of(2026, 9, 7)
    private val today = LocalDate.of(2026, 9, 9) // 第 1 周周三

    private fun semester(id: Long = 1L) = Semester(
        id = id,
        displayName = "合成学期",
        sourceBindings = emptySet(),
        config = SemesterConfig(monday, 20, 12, emptyList(), 1),
    )

    private fun course(
        id: Long,
        name: String,
        dayOfWeek: Int = 3,
        weeks: Set<Int> = setOf(1),
        startSection: Int = 1,
        endSection: Int = 2,
        semesterId: Long = 1L,
    ) = CourseArrangement(
        id = id,
        semesterId = semesterId,
        name = name,
        teacher = null,
        location = null,
        dayOfWeek = dayOfWeek,
        startSection = startSection,
        endSection = endSection,
        weeks = weeks,
        origin = CourseOrigin.Manual,
    )

    private fun readyNames(schedule: TodaySchedule): List<String> {
        assertTrue("期望 InSemester 的 Ready 状态，实际 $schedule", schedule is TodaySchedule.Ready)
        return (schedule as TodaySchedule.Ready).courses.map { it.arrangement.name }
    }

    @Test
    fun todayScheduleKeepsWeekAndWeekdayFilter() {
        val semester = semester()
        val arrangements = listOf(
            course(1, "数据结构"),
            course(2, "只在第 3 周", weeks = setOf(3)),
            course(3, "只在周四", dayOfWeek = 4),
        )

        assertEquals(listOf("数据结构"), readyNames(ScheduleRules.todaySchedule(semester, arrangements, today, LocalTime.of(8, 0))))
    }

    @Test
    fun resolvedScheduleRendersMappedCourseWithoutWeekOrWeekdayMatch() {
        val semester = semester()
        // 模拟调休：课程原始周次是第 3 周、原始星期是周六，覆盖后落到今天（第 1 周周三）
        val resolved = listOf(course(9, "调休补课", dayOfWeek = 6, weeks = setOf(3)))

        assertEquals(
            listOf("调休补课"),
            readyNames(ScheduleRules.todayScheduleResolved(semester, resolved, today, LocalTime.of(8, 0))),
        )
        // 同样的数据在常规路径下会被过滤掉，说明两条路径语义确实不同
        assertEquals(emptyList<String>(), readyNames(ScheduleRules.todaySchedule(semester, resolved, today, LocalTime.of(8, 0))))
    }

    @Test
    fun resolvedScheduleSortsBySectionAndIgnoresOtherSemesters() {
        val semester = semester()
        val resolved = listOf(
            course(2, "第三节课", startSection = 5, endSection = 6),
            course(1, "第一节课", startSection = 1, endSection = 2),
            course(3, "别的学期", semesterId = 2L),
        )

        assertEquals(
            listOf("第一节课", "第三节课"),
            readyNames(ScheduleRules.todayScheduleResolved(semester, resolved, today, LocalTime.of(8, 0))),
        )
    }
}
