package com.example.mobileschedule.data.diagnostics

import android.util.Log

/**
 * 轻量诊断日志入口。
 *
 * 后台任务（小组件刷新、闹钟续排、课表加载）过去把异常整段吞掉，出问题时只能看到
 * 「没有数据」而查不到原因。这里统一走一个入口，便于以后替换成持久化诊断或上传。
 *
 * 注意：JVM 单元测试里 `android.util.Log` 是未实现的桩，直接调用会抛
 * `RuntimeException: Method e in android.util.Log not mocked`，因此所有写入都用
 * [runCatching] 包住——测试环境自动退化为静默，不影响被测逻辑。
 */
object AppLog {
    private const val TAG_PREFIX = "MobileSchedule"

    fun warn(scope: String, message: String, error: Throwable? = null) {
        write(scope, message, error) { tag, text, cause -> Log.w(tag, text, cause) }
    }

    fun error(scope: String, message: String, error: Throwable? = null) {
        write(scope, message, error) { tag, text, cause -> Log.e(tag, text, cause) }
    }

    private inline fun write(
        scope: String,
        message: String,
        error: Throwable?,
        emit: (tag: String, message: String, error: Throwable?) -> Int,
    ) {
        runCatching { emit("$TAG_PREFIX/$scope", message, error) }
    }
}
