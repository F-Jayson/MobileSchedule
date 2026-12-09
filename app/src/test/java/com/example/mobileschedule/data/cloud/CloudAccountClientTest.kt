package com.example.mobileschedule.data.cloud

import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CloudAccountClientTest {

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

    @Test
    fun `buildMobileOidcStartUrl encodes PKCE code_challenge and preserves HTTPS origin`() {
        val url = client.buildMobileOidcStartUrl(
            "https://kb.fjayson.com/",
            "abc_123-XYZ",
        )
        assertEquals(
            "https://kb.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=abc_123-XYZ",
            url,
        )
    }

    @Test(expected = IllegalArgumentException::class)
    fun `validateServerOrigin rejects non-local plain HTTP URLs`() {
        client.validateServerOrigin("http://kb.fjayson.com")
    }

    @Test
    fun `exchangeMobileTicket parses token and user profile`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "ok": true,
                      "token": "tok_abcdefghijklmnopqrstuvwxyz123456",
                      "expiresAt": 1800000000000,
                      "user": {
                        "id": 7,
                        "issuer": "https://auth.fjayson.com/realms/jayson",
                        "subject": "sub-7",
                        "nickname": "师大同学",
                        "email": "student@fjayson.com",
                        "role": "user"
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val res = client.exchangeMobileTicket(origin, "ticket-123", "verifier-456")
        assertTrue(res.isSuccess)
        val login = res.getOrThrow()
        assertEquals("tok_abcdefghijklmnopqrstuvwxyz123456", login.token)
        assertEquals("师大同学", login.user.nickname)
        assertEquals("student@fjayson.com", login.user.email)
    }

    @Test
    fun `getSyncMeta sends Bearer authorization and surfaces 401 as CloudAuthUnauthorizedException`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "revision": 4,
                      "updatedAt": 1733560000000,
                      "updatedBy": "web",
                      "contentHash": "deadbeef",
                      "semesterCount": 1,
                      "totalCourses": 9
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":"登录已过期"}"""),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val okRes = client.getSyncMeta(origin, "tok_abcdefghijklmnopqrstuvwxyz123456")
        assertTrue(okRes.isSuccess)
        assertEquals(4L, okRes.getOrThrow().revision)
        assertEquals("web", okRes.getOrThrow().updatedBy)
        val recorded = server.takeRequest()
        assertEquals("Bearer tok_abcdefghijklmnopqrstuvwxyz123456", recorded.getHeader("Authorization"))

        val unauthRes = client.getSyncMeta(origin, "tok_expired_123456789012345678901234")
        assertTrue(unauthRes.isFailure)
        assertTrue(unauthRes.exceptionOrNull() is CloudAuthUnauthorizedException)
    }

    @Test
    fun `createShareKey and redeemShareKey parse privacy-safe peer slots`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "id": 9,
                      "key": "KB-ABCD-2345-EFGH",
                      "label": "小明",
                      "privacyMode": "BUSY_ONLY",
                      "expiresAt": 1800000000000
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
                      "ownerLabel": "小明",
                      "semesterName": "2026-2027 学年第 1 学期",
                      "privacyMode": "BUSY_ONLY",
                      "arrangements": [
                        {
                          "name": "已排课",
                          "dayOfWeek": 1,
                          "startSection": 1,
                          "endSection": 2,
                          "weeks": [1, 2, 3]
                        }
                      ]
                    }
                    """.trimIndent(),
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val created = client.createShareKey(origin, "tok_abcdefghijklmnopqrstuvwxyz123456", 60, "BUSY_ONLY", 5).getOrThrow()
        assertEquals("KB-ABCD-2345-EFGH", created.key)
        assertEquals("BUSY_ONLY", created.privacyMode)

        val redeemed = client.redeemShareKey(origin, "KB-ABCD-2345-EFGH").getOrThrow()
        assertEquals("小明", redeemed.ownerLabel)
        assertEquals(1, redeemed.slots.size)
        assertEquals("已排课", redeemed.slots[0].courseName)
        assertEquals(setOf(1, 2, 3), redeemed.slots[0].weeks)
    }

    @Test
    fun `resolveCandidateOrigins always prefers non-cdn primary before cdn fallback`() {
        assertEquals(
            listOf("https://kb.fjayson.com", "https://cdn-kb.fjayson.com"),
            client.resolveCandidateOrigins("https://kb.fjayson.com"),
        )
        assertEquals(
            listOf("https://kb.fjayson.com", "https://cdn-kb.fjayson.com"),
            client.resolveCandidateOrigins("https://cdn-kb.fjayson.com"),
        )
        assertEquals(
            "https://cdn-kb.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=xyz&auth=cdn",
            client.buildMobileOidcStartUrl("https://cdn-kb.fjayson.com", "xyz", "cdn"),
        )
    }

    @Test
    fun `getSyncMeta automatically fails over to fallback node when primary returns 502`() = runTest {
        val fallbackServer = MockWebServer()
        fallbackServer.start()
        try {
            server.enqueue(MockResponse().setResponseCode(502).setBody("Bad Gateway"))
            fallbackServer.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setBody(
                        """
                        {
                          "revision": 12,
                          "updatedAt": 1733560000000,
                          "updatedBy": "web",
                          "contentHash": "abc123",
                          "semesterCount": 1,
                          "totalCourses": 6
                        }
                        """.trimIndent(),
                    ),
            )

            val primaryOrigin = server.url("/").toString().trimEnd('/')
            val fallbackOrigin = fallbackServer.url("/").toString().trimEnd('/')
            val res = client.getSyncMeta(
                rawOrigin = primaryOrigin,
                token = "tok_abcdefghijklmnopqrstuvwxyz123456",
                extraFallbacks = listOf(fallbackOrigin),
            )
            assertTrue(res.isSuccess)
            assertEquals(12L, res.getOrThrow().revision)
            assertEquals(1, server.requestCount)
            assertEquals(1, fallbackServer.requestCount)
        } finally {
            fallbackServer.shutdown()
        }
    }
    @Test
    fun `pushSnapshot injects baseRevision into payload`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{"revision":5,"updatedAt":1,"updatedBy":"android","contentHash":"h","semesterCount":1,"totalCourses":1}""",
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val payload = """{"formatVersion":1,"updatedBy":"android","semesters":[]}"""
        val res = client.pushSnapshot(
            rawOrigin = origin,
            token = "tok_abcdefghijklmnopqrstuvwxyz123456",
            payloadJson = payload,
            baseRevision = 4L,
        )
        assertTrue(res.isSuccess)
        assertEquals(5L, res.getOrThrow().revision)

        val recorded = server.takeRequest()
        assertEquals("PUT", recorded.method)
        val body = recorded.body.readUtf8()
        assertTrue(body.contains("\"baseRevision\":4"))
        assertTrue(body.contains("\"semesters\":[]"))
    }

    @Test
    fun `pushSnapshot surfaces version conflict with remote revision`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(409)
                .setBody(
                    """{"error":"云端课表已在其它设备更新，本次上传已取消，请刷新后重试。","code":"SYNC_REVISION_CONFLICT","reason":"STALE_BASE_REVISION","meta":{"revision":9}}""",
                ),
        )

        val origin = server.url("/").toString().trimEnd('/')
        val res = client.pushSnapshot(
            rawOrigin = origin,
            token = "tok_abcdefghijklmnopqrstuvwxyz123456",
            payloadJson = "{}",
            baseRevision = 3L,
        )
        assertTrue(res.isFailure)
        val error = res.exceptionOrNull()
        assertTrue(error is CloudSyncConflictException)
        val conflict = error as CloudSyncConflictException
        assertEquals(9L, conflict.remoteRevision)
        assertEquals("SYNC_REVISION_CONFLICT", conflict.code)
        assertEquals("云端课表已在其它设备更新，本次上传已取消，请刷新后重试。", conflict.message)
    }

}
