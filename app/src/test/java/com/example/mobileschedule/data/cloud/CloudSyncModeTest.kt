package com.example.mobileschedule.data.cloud

import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 云端同步方向（[CloudSyncMode]）单元测试：
 * - wire 解析默认回退「仅手机 → 网页」；
 * - [CloudAccountStore] 本地持久化 syncMode；
 * - [CloudAccountClient] 解析 /sync/meta 的 syncMode，并以 PUT /api/v1/sync/settings 上报方向。
 */
class CloudSyncModeTest {

    private lateinit var server: MockWebServer
    private lateinit var client: CloudAccountClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = CloudAccountClient()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    // ==================== 1. 枚举 wire 解析 ====================

    @Test
    fun `fromWire falls back to MOBILE_TO_WEB for null blank and unknown values`() {
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire(null))
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire(""))
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire("   "))
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire("UNKNOWN_MODE"))
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire("bidirectional2"))
    }

    @Test
    fun `fromWire accepts all three wire values in any case`() {
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire("MOBILE_TO_WEB"))
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.fromWire("mobile_to_web"))
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, CloudSyncMode.fromWire("WEB_TO_MOBILE"))
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, CloudSyncMode.fromWire(" web_to_mobile "))
        assertEquals(CloudSyncMode.BIDIRECTIONAL, CloudSyncMode.fromWire("BIDIRECTIONAL"))
        assertEquals(CloudSyncMode.BIDIRECTIONAL, CloudSyncMode.fromWire("Bidirectional"))
    }

    @Test
    fun `default mode is MOBILE_TO_WEB and directions gate push pull`() {
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, CloudSyncMode.DEFAULT)
        // 仅手机 -> 网页：只允许推送，禁止拉取覆盖本地
        assertTrue(CloudSyncMode.MOBILE_TO_WEB.allowsLocalPush)
        assertFalse(CloudSyncMode.MOBILE_TO_WEB.allowsRemotePull)
        // 仅网页 -> 手机：只允许拉取，禁止推送覆盖网页
        assertFalse(CloudSyncMode.WEB_TO_MOBILE.allowsLocalPush)
        assertTrue(CloudSyncMode.WEB_TO_MOBILE.allowsRemotePull)
        // 双向：两者皆允许
        assertTrue(CloudSyncMode.BIDIRECTIONAL.allowsLocalPush)
        assertTrue(CloudSyncMode.BIDIRECTIONAL.allowsRemotePull)
    }

    @Test
    fun `wire value and labels stay stable`() {
        assertEquals("MOBILE_TO_WEB", CloudSyncMode.MOBILE_TO_WEB.wireValue)
        assertEquals("WEB_TO_MOBILE", CloudSyncMode.WEB_TO_MOBILE.wireValue)
        assertEquals("BIDIRECTIONAL", CloudSyncMode.BIDIRECTIONAL.wireValue)
        assertEquals("仅手机 → 网页", CloudSyncMode.MOBILE_TO_WEB.displayLabel)
        assertEquals("仅网页 → 手机", CloudSyncMode.WEB_TO_MOBILE.displayLabel)
        assertEquals("手机 ⇄ 网页双向同步", CloudSyncMode.BIDIRECTIONAL.displayLabel)
    }

    // ==================== 2. 本地持久化 ====================

    @Test
    fun `CloudAccountStore defaults to MOBILE_TO_WEB and persists saveSyncMode`() {
        // 无 Context 构造入口：宿主机内存副本，与 SharedPreferences 读写语义一致
        val store = CloudAccountStore()
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, store.getConfig().syncMode)

        store.saveSyncMode(CloudSyncMode.WEB_TO_MOBILE)
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, store.getConfig().syncMode)
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, store.configFlow.value.syncMode)

        store.saveSyncMode(CloudSyncMode.BIDIRECTIONAL)
        assertEquals(CloudSyncMode.BIDIRECTIONAL, store.getConfig().syncMode)
        assertEquals(CloudSyncMode.BIDIRECTIONAL, store.configFlow.value.syncMode)

        store.saveSyncMode(CloudSyncMode.MOBILE_TO_WEB)
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, store.getConfig().syncMode)
    }

    @Test
    fun `saving sync mode does not disturb other account config fields`() {
        val store = CloudAccountStore()
        store.saveServerOrigin("https://kb.fjayson.com")
        store.saveSyncMode(CloudSyncMode.WEB_TO_MOBILE)

        val cfg = store.getConfig()
        assertEquals("https://kb.fjayson.com", cfg.serverOrigin)
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, cfg.syncMode)
        assertFalse(cfg.isLoggedIn)
    }

    // ==================== 3. 客户端解析与上报 ====================

    @Test
    fun `fetchSyncMeta via getSyncMeta parses syncMode and defaults to MOBILE_TO_WEB when field missing`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "revision": 7,
                      "updatedAt": 1733560000000,
                      "updatedBy": "web",
                      "contentHash": "hash-web-to-mobile",
                      "semesterCount": 1,
                      "totalCourses": 5,
                      "syncMode": "WEB_TO_MOBILE"
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "revision": 8,
                      "updatedAt": 1733560001000,
                      "updatedBy": "android",
                      "contentHash": "hash-legacy",
                      "semesterCount": 2,
                      "totalCourses": 11
                    }
                    """.trimIndent(),
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val explicit = client.getSyncMeta(origin, "tok_abcdefghijklmnopqrstuvwxyz123456")
        assertTrue(explicit.isSuccess)
        assertEquals(CloudSyncMode.WEB_TO_MOBILE, explicit.getOrThrow().syncMode)
        assertEquals(7L, explicit.getOrThrow().revision)

        val legacy = client.getSyncMeta(origin, "tok_abcdefghijklmnopqrstuvwxyz123456")
        assertTrue(legacy.isSuccess)
        assertEquals(CloudSyncMode.MOBILE_TO_WEB, legacy.getOrThrow().syncMode)
        assertEquals(8L, legacy.getOrThrow().revision)

        val metaRequest = server.takeRequest()
        assertEquals("/api/v1/sync/meta", metaRequest.path)
        assertEquals("GET", metaRequest.method)
    }

    @Test
    fun `updateSyncMode sends PUT sync settings with bearer token and parses returned meta`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "revision": 9,
                      "updatedAt": 1733560002000,
                      "updatedBy": "android",
                      "contentHash": "hash-bidirectional",
                      "semesterCount": 1,
                      "totalCourses": 3,
                      "syncMode": "BIDIRECTIONAL"
                    }
                    """.trimIndent(),
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val token = "tok_abcdefghijklmnopqrstuvwxyz123456"
        val res = client.updateSyncMode(origin, token, CloudSyncMode.BIDIRECTIONAL)
        assertTrue(res.isSuccess)
        val meta = res.getOrThrow()
        assertEquals(CloudSyncMode.BIDIRECTIONAL, meta.syncMode)
        assertEquals(9L, meta.revision)
        assertEquals(1, meta.semesterCount)
        assertEquals(3, meta.totalCourses)

        val recorded = server.takeRequest()
        assertEquals("PUT", recorded.method)
        assertEquals("/api/v1/sync/settings", recorded.path)
        assertEquals("Bearer $token", recorded.getHeader("Authorization"))
        val body = recorded.body.readUtf8()
        assertTrue(body.contains("syncMode"))
        assertTrue(body.contains("BIDIRECTIONAL"))
    }

    @Test
    fun `updateSyncMode surfaces auth failure as CloudAuthUnauthorizedException`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":"登录已过期"}"""),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val res = client.updateSyncMode(origin, "tok_expired_123456789012345678901234", CloudSyncMode.WEB_TO_MOBILE)
        assertTrue(res.isFailure)
        assertTrue(res.exceptionOrNull() is CloudAuthUnauthorizedException)
    }
}
