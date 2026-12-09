package com.example.mobileschedule.ui.widget

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit
import com.example.mobileschedule.data.diagnostics.AppLog

/**
 * 与桌面小组件解耦的常驻维护任务：续排上课提醒、刷新常驻通知与免打扰时段。
 *
 * 上课提醒只预排未来若干天（见 [com.example.mobileschedule.data.reminder.CourseReminderScheduler]），
 * 免打扰与常驻通知也需要随日期推进重新计算，因此这条任务必须无条件常驻，
 * 不能跟着小组件的增删一起被取消。
 */
class ScheduleMaintenanceWorker(
    context: Context,
    workerParams: WorkerParameters,
) : CoroutineWorker(context, workerParams) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            com.example.mobileschedule.data.reminder.CourseReminderNotifier.notifyDataChanged()
            com.example.mobileschedule.data.notification.OngoingScheduleNotificationManager.notifyDataChanged()
            com.example.mobileschedule.data.dnd.ClassDndManager.notifyDataChanged()
            Result.success()
        } catch (error: Exception) {
            if (error is java.util.concurrent.CancellationException) throw error
            AppLog.warn("ScheduleMaintenanceWorker", "doWork 执行失败", error)
            Result.retry()
        }
    }

    companion object {
        const val WORK_NAME = "schedule_maintenance_periodic_worker"

        fun enqueuePeriodicWork(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiresBatteryNotLow(false)
                .build()

            val request = PeriodicWorkRequestBuilder<ScheduleMaintenanceWorker>(
                15, TimeUnit.MINUTES,
                5, TimeUnit.MINUTES,
            ).setConstraints(constraints).build()

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request,
            )
        }

        fun cancelWork(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
        }
    }
}
