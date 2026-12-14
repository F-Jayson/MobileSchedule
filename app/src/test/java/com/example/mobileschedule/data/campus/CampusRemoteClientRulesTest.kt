package com.example.mobileschedule.data.campus

import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * 校园课表只读客户端的**故障转移语义与安全规则**单元测试（纯 JVM，不依赖真实网络）。
 *
 * 覆盖：
 * 1. [CampusRemoteException.retryable] 的向后兼容默认值与显式标记；
 * 2. 404 / 401 / 403 等业务错误**不触发**故障转移（不把原因甩给备用节点后被超时覆盖），
 *    408 / 429 / 5xx 触发故障转移；
 * 3. 明文回环地址（`http://localhost` / `127.0.0.1` / `10.0.2.2`）的放行严格跟随
 *    [BuildConfig.DEBUG]，非回环域名即使 Debug 也必须 HTTPS；
 * 4. 粘滞路由用单一不可变值对象原子读写：成功切换后优先复用，TTL 过期后恢复主域名优先，
 *    [CampusRemoteClient.clearStickyRoute] 可立即复位。
 */
class CampusRemoteClientRulesTest {

    private lateinit var server: MockWebServer
    private lateinit var client: CampusRemoteClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = CampusRemoteClient(CloudAccountStore())
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun origin(server: MockWebServer): String = server.url("/").toString().trimEnd('/')

    private val termsBody = """{"activeTermKey":"2025-2","terms":[]}"""

    // ---------------------------------------------------------------- retryable 语义

    @Test
    fun `CampusRemoteException defaults to non-retryable for backward compatibility`() {
        val plain = CampusRemoteException("管理员尚未发布该项校园课表数据（HTTP 404）")
        assertFalse("默认必须是不可重试，保持既有调用方语义", plain.retryable)
        assertEquals("管理员尚未发布该项校园课表数据（HTTP 404）", plain.message)

        val withCause = CampusRemoteException("无法连接校园课表服务", RuntimeException("boom"))
        assertFalse(withCause.retryable)

        val retryable = CampusRemoteException("节点暂时不可用", retryable = true)
        assertTrue(retryable.retryable)

        val retryableWithCause = CampusRemoteException("节点暂时不可用", RuntimeException("boom"), retryable = true)
        assertTrue(retryableWithCause.retryable)
        assertTrue(retryableWithCause.cause is RuntimeException)
    }

    @Test
    fun `404 business error is not retried on fallback node`() = runTest {
        val fallback = MockWebServer()
        fallback.start()
        try {
            server.enqueue(
                MockResponse()
                    .setResponseCode(404)
                    .setBody("""{"error":"尚未发布该学期的教室课表"}"""),
            )
            fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

            val error = runCatching {
                client.fetchRoomOverview(
                    termKey = "2027-1",
                    originOverride = origin(server),
                    extraFallbacks = listOf(origin(fallback)),
                )
            }.exceptionOrNull()

            assertTrue(error is CampusRemoteException)
            assertEquals("尚未发布该学期的教室课表", error?.message)
            assertFalse("404 必须标记为不可重试", (error as CampusRemoteException).retryable)
            assertEquals("404 不应把请求甩给备用节点", 0, fallback.requestCount)
        } finally {
            fallback.shutdown()
        }
    }

    @Test
    fun `401 and 403 are terminal and never hit the fallback node`() = runTest {
        for (code in listOf(401, 403)) {
            val fallback = MockWebServer()
            fallback.start()
            try {
                server.enqueue(MockResponse().setResponseCode(code).setBody("""{"error":"未开放访问"}"""))
                fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

                val error = runCatching {
                    client.fetchTerms(
                        originOverride = origin(server),
                        extraFallbacks = listOf(origin(fallback)),
                    )
                }.exceptionOrNull()

                assertTrue("HTTP $code 应抛 CampusRemoteException", error is CampusRemoteException)
                assertFalse(
                    "HTTP $code 是终态，不应标记为可重试",
                    (error as CampusRemoteException).retryable,
                )
                assertEquals("HTTP $code 不应请求备用节点", 0, fallback.requestCount)
                server.takeRequest(5, TimeUnit.SECONDS)
                assertTrue(server.requestCount >= 1)
            } finally {
                fallback.shutdown()
            }
        }
    }

    @Test
    fun `other 4xx business errors are terminal but 408 and 429 are retryable`() = runTest {
        for (code in listOf(400, 422)) {
            val fallback = MockWebServer()
            fallback.start()
            try {
                server.enqueue(MockResponse().setResponseCode(code).setBody("""{"error":"参数不合法"}"""))
                fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

                val error = runCatching {
                    client.fetchTerms(originOverride = origin(server), extraFallbacks = listOf(origin(fallback)))
                }.exceptionOrNull()

                assertTrue(error is CampusRemoteException)
                assertEquals("参数不合法", error?.message)
                assertFalse("HTTP $code 是业务错误，不可重试", (error as CampusRemoteException).retryable)
                assertEquals("HTTP $code 不应请求备用节点", 0, fallback.requestCount)
            } finally {
                fallback.shutdown()
            }
        }

        for (code in listOf(408, 429)) {
            val fallback = MockWebServer()
            fallback.start()
            try {
                server.enqueue(MockResponse().setResponseCode(code).setBody("""{"error":"稍后重试"}"""))
                fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

                val catalog = client.fetchTerms(
                    originOverride = origin(server),
                    extraFallbacks = listOf(origin(fallback)),
                )

                assertEquals("2025-2", catalog.activeTermKey)
                assertEquals("HTTP $code 应触发故障转移", 1, fallback.requestCount)
            } finally {
                fallback.shutdown()
            }
        }
    }

    @Test
    fun `5xx gateway errors still fail over to the mirror node`() = runTest {
        val fallback = MockWebServer()
        fallback.start()
        try {
            server.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"节点维护中"}"""))
            fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

            val catalog = client.fetchTerms(
                originOverride = origin(server),
                extraFallbacks = listOf(origin(fallback)),
            )

            assertEquals("2025-2", catalog.activeTermKey)
            assertEquals(1, fallback.requestCount)
        } finally {
            fallback.shutdown()
        }
    }

    // ---------------------------------------------------------------- 明文 HTTP 门控

    @Test
    fun `plain http loopback allowance follows BuildConfig DEBUG gate`() {
        // 回环明文是否放行，必须严格等于 BuildConfig.DEBUG：
        // Debug 构建允许本地调试，Release 正式包一律要求 HTTPS。
        for (loopback in listOf("http://localhost:8080", "http://127.0.0.1:9090", "http://10.0.2.2:8080")) {
            val allowed = runCatching { client.normalizeOrigin(loopback) }.isSuccess
            assertEquals(
                "$loopback 的放行结果必须跟随 BuildConfig.DEBUG（当前 DEBUG=${BuildConfig.DEBUG}）",
                BuildConfig.DEBUG,
                allowed,
            )
            if (allowed) {
                assertEquals(loopback, client.normalizeOrigin(loopback))
            }
        }
    }

    @Test
    fun `plain http public domains are always rejected regardless of build type`() {
        for (url in listOf("http://kb.fjayson.com", "http://example.edu:8080", "http://192.168.1.10")) {
            val error = runCatching { client.normalizeOrigin(url) }.exceptionOrNull()
            assertTrue("$url 必须被拒绝", error is CampusRemoteException)
            assertTrue(
                "$url 的错误提示应说明必须使用 HTTPS，实际：${error?.message}",
                error?.message?.contains("HTTPS") == true,
            )
        }
    }

    @Test
    fun `https origins are normalized by trimming trailing slashes`() {
        assertEquals("https://mirror.example.edu", client.normalizeOrigin("https://mirror.example.edu/"))
        assertEquals("https://mirror.example.edu", client.normalizeOrigin("  https://mirror.example.edu//  "))
    }

    @Test
    fun `candidate origins keep https mirror ordering and drop unusable extras`() {
        assertEquals(
            listOf(
                CloudAccountConfig.DEFAULT_SERVER_ORIGIN,
                CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN,
            ),
            client.resolveCandidateOrigins(CloudAccountConfig.DEFAULT_SERVER_ORIGIN),
        )
        // 非法备用地址（明文公网域名）被静默丢弃，不影响主候选
        assertEquals(
            listOf(CloudAccountConfig.DEFAULT_SERVER_ORIGIN, CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN),
            client.resolveCandidateOrigins(
                CloudAccountConfig.DEFAULT_SERVER_ORIGIN,
                extraFallbacks = listOf("http://kb.fjayson.com", "https://cdn-kb.fjayson.com"),
            ),
        )
    }

    // ---------------------------------------------------------------- 粘滞路由原子值对象

    @Test
    fun `sticky route prefers the node that actually served the fallback request`() = runTest {
        val primary = MockWebServer()
        primary.start()
        val fallback = MockWebServer()
        fallback.start()
        try {
            primary.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"节点维护中"}"""))
            fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

            val primaryOrigin = origin(primary)
            val fallbackOrigin = origin(fallback)

            // 初始顺序：主节点在前
            assertEquals(
                listOf(primaryOrigin, fallbackOrigin),
                client.resolveCandidateOrigins(primaryOrigin, extraFallbacks = listOf(fallbackOrigin)),
            )

            // 主节点返回 503 → 切到备用节点成功 → 记录粘滞
            val catalog = client.fetchTerms(
                originOverride = primaryOrigin,
                extraFallbacks = listOf(fallbackOrigin),
            )
            assertEquals("2025-2", catalog.activeTermKey)

            // 粘滞窗口内（origin 与 expiresAt 是同一个不可变对象）应优先复用备用节点，
            // 避免下一次请求又重新等待主节点超时。
            assertEquals(
                listOf(fallbackOrigin, primaryOrigin),
                client.resolveCandidateOrigins(primaryOrigin, extraFallbacks = listOf(fallbackOrigin)),
            )

            // 15 分钟窗口过期后自动恢复主域名优先
            val afterTtl = System.currentTimeMillis() + 16L * 60L * 1000L
            assertEquals(
                listOf(primaryOrigin, fallbackOrigin),
                client.resolveCandidateOrigins(
                    primaryOrigin,
                    extraFallbacks = listOf(fallbackOrigin),
                    nowMillis = afterTtl,
                ),
            )
        } finally {
            primary.shutdown()
            fallback.shutdown()
        }
    }

    @Test
    fun `clearStickyRoute immediately restores primary-first ordering`() = runTest {
        val primary = MockWebServer()
        primary.start()
        val fallback = MockWebServer()
        fallback.start()
        try {
            primary.enqueue(MockResponse().setResponseCode(502).setBody("Bad Gateway"))
            fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

            val primaryOrigin = origin(primary)
            val fallbackOrigin = origin(fallback)

            client.fetchTerms(originOverride = primaryOrigin, extraFallbacks = listOf(fallbackOrigin))
            assertEquals(
                listOf(fallbackOrigin, primaryOrigin),
                client.resolveCandidateOrigins(primaryOrigin, extraFallbacks = listOf(fallbackOrigin)),
            )

            // 用户手动切换服务器域名 → 粘滞状态必须立刻清空，不残留旧 origin
            client.clearStickyRoute()
            assertEquals(
                listOf(primaryOrigin, fallbackOrigin),
                client.resolveCandidateOrigins(primaryOrigin, extraFallbacks = listOf(fallbackOrigin)),
            )
        } finally {
            primary.shutdown()
            fallback.shutdown()
        }
    }

    @Test
    fun `sticky route only applies when the node is still among candidates`() = runTest {
        val primary = MockWebServer()
        primary.start()
        val fallback = MockWebServer()
        fallback.start()
        try {
            primary.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"维护中"}"""))
            fallback.enqueue(MockResponse().setResponseCode(200).setBody(termsBody))

            val primaryOrigin = origin(primary)
            val fallbackOrigin = origin(fallback)

            client.fetchTerms(originOverride = primaryOrigin, extraFallbacks = listOf(fallbackOrigin))

            // 用户改成完全不同的自定义域名：粘滞节点不在候选里，不能被强行插入
            val custom = "https://custom.example.edu"
            assertEquals(
                listOf(custom),
                client.resolveCandidateOrigins(custom),
            )
        } finally {
            primary.shutdown()
            fallback.shutdown()
        }
    }

    // ---------------------------------------------------------------- 响应体上限（8 MB）

    @Test
    fun `oversized response is rejected with readable Chinese error`() = runTest {
        // 构造 9 MB 响应体：超过 MAX_RESPONSE_BYTES（8 MB）必须快速失败，而不是整段读进内存
        val bigBody = "{\"activeTermKey\":\"2025-2\",\"terms\":[]}" + " ".repeat(9 * 1024 * 1024)
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json; charset=utf-8")
                .setBody(bigBody),
        )

        val error = runCatching { client.fetchTerms(originOverride = origin(server)) }.exceptionOrNull()

        assertTrue(error is CampusRemoteException)
        val message = error?.message.orEmpty()
        assertTrue("错误提示应说明数据过大，实际：$message", message.contains("过大"))
        assertTrue("错误提示应给出 8 MB 上限，实际：$message", message.contains("8 MB"))
    }
}
