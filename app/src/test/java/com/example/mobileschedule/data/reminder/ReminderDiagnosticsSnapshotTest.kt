package com.example.mobileschedule.data.reminder

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 只覆盖纯数据部分的文案拼装：真正的 Context 相关采集在设备上由设置页触发，
 * JVM 单测没有 Android 运行时，无法构造。
 */
class ReminderDiagnosticsSnapshotTest {

    private fun snapshot(
        notificationPermissionGranted: Boolean = true,
        exactAlarmAllowed: Boolean = true,
        reminderEnabled: Boolean = true,
        scheduledCourseReminders: Int = 0,
        scheduledTaskReminders: Int = 0,
        classDndEnabled: Boolean = false,
        classDndAccessGranted: Boolean = false,
        scheduledDndAlarms: Int = 0,
        lastError: String? = null,
    ) = ReminderDiagnosticsSnapshot(
        notificationPermissionGranted = notificationPermissionGranted,
        exactAlarmAllowed = exactAlarmAllowed,
        reminderEnabled = reminderEnabled,
        scheduledCourseReminders = scheduledCourseReminders,
        scheduledTaskReminders = scheduledTaskReminders,
        classDndEnabled = classDndEnabled,
        classDndAccessGranted = classDndAccessGranted,
        scheduledDndAlarms = scheduledDndAlarms,
        lastError = lastError,
    )

    @Test
    fun lines_reportScheduledCountsAndHealthyState() {
        val lines = snapshot(
            scheduledCourseReminders = 12,
            scheduledTaskReminders = 3,
        ).toLines()

        assertEquals(5, lines.size)
        assertTrue(lines[2].contains("12 个课程提醒"))
        assertTrue(lines[2].contains("3 个任务提醒"))
        assertEquals("最近一次排程：无异常", lines[4])
    }

    @Test
    fun lines_callOutMissingPermissions() {
        val lines = snapshot(
            notificationPermissionGranted = false,
            exactAlarmAllowed = false,
            classDndEnabled = true,
            classDndAccessGranted = false,
        ).toLines()

        assertTrue(lines[0].contains("未授予"))
        assertTrue(lines[1].contains("不可用"))
        assertTrue(lines[3].contains("未获得免打扰访问权限"))
    }

    @Test
    fun lines_showLastErrorWhenPresent() {
        val lines = snapshot(lastError = "SecurityException: 无法设置精确闹钟").toLines()

        assertTrue(lines[4].contains("最近一次排程异常"))
        assertTrue(lines[4].contains("SecurityException"))
    }
}
