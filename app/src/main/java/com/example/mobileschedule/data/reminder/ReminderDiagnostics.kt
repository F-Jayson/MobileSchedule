package com.example.mobileschedule.data.reminder

import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.example.mobileschedule.data.dnd.ClassDndManager
import com.example.mobileschedule.data.preferences.AppPreferencesStore
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 提醒与免打扰的运行状态快照，用于设置页的「诊断」面板。
 *
 * 这两套闹钟都依赖系统权限（通知、精确闹钟、免打扰访问），失败时只会静默跳过排程，
 * 用户此前完全看不到「为什么今天没有提醒」。把关键状态摆到界面上，
 * 出问题时能直接判断是没开开关、没给权限，还是排程本身失败。
 */
data class ReminderDiagnosticsSnapshot(
    val notificationPermissionGranted: Boolean,
    val exactAlarmAllowed: Boolean,
    val reminderEnabled: Boolean,
    val scheduledCourseReminders: Int,
    val scheduledTaskReminders: Int,
    val classDndEnabled: Boolean,
    val classDndAccessGranted: Boolean,
    val scheduledDndAlarms: Int,
    val lastError: String?,
) {
    fun toLines(): List<String> = buildList {
        add(if (notificationPermissionGranted) "通知权限：已授予" else "通知权限：未授予（系统设置中开启通知后才能收到提醒）")
        add(if (exactAlarmAllowed) "精确闹钟：可用" else "精确闹钟：不可用（系统会推迟提醒，请在设置中允许「闹钟和提醒」）")
        add(
            if (reminderEnabled) {
                "课前提醒：已开启，已排程 $scheduledCourseReminders 个课程提醒、$scheduledTaskReminders 个任务提醒"
            } else {
                "课前提醒：已关闭"
            },
        )
        add(
            if (!classDndEnabled) {
                "上课自动静音：已关闭"
            } else if (!classDndAccessGranted) {
                "上课自动静音：已开启，但未获得免打扰访问权限（自动静音不会生效）"
            } else {
                "上课自动静音：已开启，已排程 $scheduledDndAlarms 个切换闹钟"
            },
        )
        add(lastError?.let { "最近一次排程异常：$it" } ?: "最近一次排程：无异常")
    }
}

object ReminderDiagnostics {
    private const val PREFS_NAME = "reminder_diagnostics_prefs"
    private const val KEY_LAST_ERROR = "last_error"
    private const val KEY_LAST_ERROR_AT = "last_error_at"

    /** 记录一次排程异常；只保留最近一条，避免无限增长。 */
    fun recordError(context: Context, message: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(KEY_LAST_ERROR, message)
            .putLong(KEY_LAST_ERROR_AT, System.currentTimeMillis())
            .apply()
    }

    fun clearError(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_LAST_ERROR).remove(KEY_LAST_ERROR_AT).apply()
    }

    fun snapshot(context: Context): ReminderDiagnosticsSnapshot {
        val prefs = AppPreferencesStore(context)
        return ReminderDiagnosticsSnapshot(
            notificationPermissionGranted = notificationsAllowed(context),
            exactAlarmAllowed = exactAlarmsAllowed(context),
            reminderEnabled = prefs.isReminderEnabled(),
            scheduledCourseReminders = CourseReminderScheduler.scheduledReminderCount(context),
            scheduledTaskReminders = CourseReminderScheduler.scheduledTaskReminderCount(context),
            classDndEnabled = prefs.isClassDndEnabled(),
            classDndAccessGranted = ClassDndManager.isNotificationPolicyAccessGranted(context),
            scheduledDndAlarms = ClassDndManager.scheduledAlarmCount(context),
            lastError = readLastError(context),
        )
    }

    private fun notificationsAllowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun exactAlarmsAllowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return false
        return alarmManager.canScheduleExactAlarms()
    }

    private fun readLastError(context: Context): String? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val message = prefs.getString(KEY_LAST_ERROR, null)?.takeIf { it.isNotBlank() } ?: return null
        val at = prefs.getLong(KEY_LAST_ERROR_AT, 0L)
        if (at <= 0L) return message
        val stamp = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(at))
        return "$stamp $message"
    }
}
