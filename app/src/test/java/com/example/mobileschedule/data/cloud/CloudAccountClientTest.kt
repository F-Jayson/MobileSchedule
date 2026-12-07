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
            "https://schedule.fjayson.com/",
            "abc_123-XYZ",
        )
        assertEquals(
            "https://schedule.fjayson.com/api/auth/oidc/start?mode=mobile&code_challenge=abc_123-XYZ",
            url,
        )
    }

    @Test(expected = IllegalArgumentException::class)
    fun `validateServerOrigin rejects non-local plain HTTP URLs`() {
        client.validateServerOrigin("http://schedule.fjayson.com")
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
}
