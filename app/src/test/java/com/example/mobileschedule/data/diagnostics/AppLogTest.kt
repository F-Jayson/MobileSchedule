package com.example.mobileschedule.data.diagnostics

import org.junit.Test

/**
 * 诊断日志在 JVM 单测环境里必须保持静默可用。
 *
 * `android.util.Log` 在本地单测中是未实现的桩，直接调用会抛
 * `RuntimeException: Method w in android.util.Log not mocked`。如果哪天有人把
 * [AppLog] 里的 `runCatching` 去掉，所有在 catch 分支里记日志的业务代码都会在单测中炸掉，
 * 因此这里用最直接的方式把这个约定钉住。
 */
class AppLogTest {
    @Test
    fun warnAndErrorStaySilentWithoutAndroidRuntime() {
        AppLog.warn("unit-test", "普通告警")
        AppLog.warn("unit-test", "带异常", IllegalStateException("boom"))
        AppLog.error("unit-test", "错误")
        AppLog.error("unit-test", "带异常的错误", IllegalStateException("boom"))
    }

    @Test
    fun nestedCausesAreAlsoSwallowedSafely() {
        val cause = IllegalStateException("outer", IllegalArgumentException("inner"))
        AppLog.error("unit-test", "嵌套异常", cause)
    }
}
