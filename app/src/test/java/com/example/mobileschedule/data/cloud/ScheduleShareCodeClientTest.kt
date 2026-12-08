package com.example.mobileschedule.data.cloud

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 课表分享码（SC-XXXX-XXXX-XXXX）客户端测试。
 *
 * 覆盖：未登录兑换、已登录创建/列表/作废，以及免登录请求不携带 Authorization 头。
 */
class ScheduleShareCodeClientTest {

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

    private fun origin(): String = server.url("/").toString().trimEnd('/')

    private val redeemedBody = """
        {
          "ownerLabel": "分享人小李",
          "ownerNickname": "分享人小李",
          "label": "给室友的课表",
          "semesterName": "2026-2027 学年第 1 学期",
          "firstWeekMonday": "2026-09-07",
          "totalWeeks": 20,
          "totalSections": 12,
          "sectionTimes": [
            { "section": 1, "start": "08:00", "end": "08:45" },
            { "section": 2, "start": "08:55", "end": "09:40" }
          ],
          "courses": [
            {
              "name": "数据结构与算法",
              "teacher": "张教授",
              "location": "笃行1-201",
              "dayOfWeek": 1,
              "startSection": 1,
              "endSection": 2,
              "weeks": [1, 2, 3, 4, 5],
              "colorIndex": null
            },
            {
              "name": "大学英语",
              "teacher": null,
              "location": "知明1-202",
              "dayOfWeek": 4,
              "startSection": 3,
              "endSection": 4,
              "weeks": [3, 1, 2]
            }
          ],
          "createdAt": 1790000000000,
          "expiresAt": 1790086400000
        }
    """.trimIndent()

    @Test
    fun `redeemScheduleShareCode works without login and sends no Authorization header`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody(redeemedBody))

        val result = client.redeemScheduleShareCode(origin(), "sc-abcdef-ghjk-mnpq")

        val recorded = server.takeRequest()
        assertEquals("POST", recorded.method)
        assertEquals("/api/v1/schedule-shares/redeem", recorded.path)
        assertNull(recorded.getHeader("Authorization"))
        assertTrue(recorded.body.readUtf8().contains("sc-abcdef-ghjk-mnpq"))

        assertEquals("分享人小李", result.ownerLabel)
        assertEquals("给室友的课表", result.label)
        assertEquals("2026-2027 学年第 1 学期", result.semesterName)
        assertEquals("2026-09-07", result.firstWeekMonday)
        assertEquals(20, result.totalWeeks)
        assertEquals(12, result.totalSections)
        assertEquals(2, result.sectionTimes.size)
        assertEquals("08:00", result.sectionTimes[0].start)

        assertEquals(2, result.courses.size)
        val dsa = result.courses.first { it.name == "数据结构与算法" }
        assertEquals("张教授", dsa.teacher)
        assertEquals("笃行1-201", dsa.location)
        assertEquals(1, dsa.dayOfWeek)
        assertEquals(1, dsa.startSection)
        assertEquals(2, dsa.endSection)
        assertEquals(setOf(1, 2, 3, 4, 5), dsa.weeks)
        assertNull(dsa.colorIndex)

        val english = result.courses.first { it.name == "大学英语" }
        assertNull(english.teacher)
        assertEquals("知明1-202", english.location)
        assertEquals(setOf(1, 2, 3), english.weeks)
    }

    @Test
    fun `redeemScheduleShareCode surfaces server rejection for expired or revoked codes`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(404)
                .setBody("""{"error":"分享码无效、已过期、已达到使用次数上限或已被分享人作废"}"""),
        )

        val failure = runCatching { client.redeemScheduleShareCode(origin(), "SC-ABCD-EFGH-JKMN") }

        assertTrue(failure.isFailure)
        assertEquals(
            "分享码无效、已过期、已达到使用次数上限或已被分享人作废",
            failure.exceptionOrNull()?.message,
        )
    }

    @Test
    fun `createScheduleShareCode uploads validated snapshot with Bearer token`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "id": 21,
                      "code": "SC-ABCD-EFGH-JKMN",
                      "codePreview": "SC-ABCD-****-JKMN",
                      "label": "给室友的课表",
                      "semesterName": "2026-2027 学年第 1 学期",
                      "courseCount": 2,
                      "maxUses": 5,
                      "usedCount": 0,
                      "expiresAt": 1790086400000,
                      "revoked": false,
                      "createdAt": 1790000000000
                    }
                    """.trimIndent(),
                ),
        )

        val sectionTime = buildJsonObject {
            put("section", 1)
            put("start", "08:00")
            put("end", "08:45")
        }
        val course = buildJsonObject {
            put("name", "数据结构与算法")
            put("dayOfWeek", 1)
            put("startSection", 1)
            put("endSection", 2)
            putJsonArray("weeks") {
                add(1)
                add(2)
            }
        }
        val snapshot: JsonObject = buildJsonObject {
            put("semesterName", "2026-2027 学年第 1 学期")
            put("firstWeekMonday", "2026-09-07")
            put("totalWeeks", 20)
            put("totalSections", 12)
            putJsonArray("sectionTimes") { add(sectionTime) }
            putJsonArray("courses") { add(course) }
        }

        val created = client.createScheduleShareCode(
            rawOrigin = origin(),
            token = "tok_abcdefghijklmnopqrstuvwxyz123456",
            label = "给室友的课表",
            ttlMinutes = 1440,
            maxUses = 5,
            snapshotJson = snapshot,
        )

        val recorded = server.takeRequest()
        assertEquals("POST", recorded.method)
        assertEquals("/api/v1/schedule-shares", recorded.path)
        assertEquals(
            "Bearer tok_abcdefghijklmnopqrstuvwxyz123456",
            recorded.getHeader("Authorization"),
        )
        val sentBody = recorded.body.readUtf8()
        assertTrue(sentBody.contains("\"ttlMinutes\":1440"))
        assertTrue(sentBody.contains("\"maxUses\":5"))
        assertTrue(sentBody.contains("\"snapshot\""))
        assertTrue(sentBody.contains("数据结构与算法"))

        assertEquals(21L, created.id)
        assertEquals("SC-ABCD-EFGH-JKMN", created.code)
        assertEquals("SC-ABCD-****-JKMN", created.codePreview)
        assertEquals(2, created.courseCount)
        assertEquals(5, created.maxUses)
        assertEquals(0, created.usedCount)
    }

    @Test
    fun `listScheduleShareCodes parses masked previews without plaintext codes`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    [
                      {
                        "id": 21,
                        "codePreview": "SC-ABCD-****-JKMN",
                        "label": "给室友的课表",
                        "semesterName": "2026-2027 学年第 1 学期",
                        "courseCount": 2,
                        "maxUses": 5,
                        "usedCount": 2,
                        "expiresAt": 1790086400000,
                        "revoked": false,
                        "createdAt": 1790000000000
                      },
                      {
                        "id": 20,
                        "codePreview": "SC-PQRS-****-TUVW",
                        "label": "旧分享",
                        "semesterName": "2025-2026 学年第 2 学期",
                        "courseCount": 8,
                        "maxUses": null,
                        "usedCount": 9,
                        "expiresAt": 1780000000000,
                        "revoked": true,
                        "createdAt": 1789000000000
                      }
                    ]
                    """.trimIndent(),
                ),
        )

        val shares = client.listScheduleShareCodes(origin(), "tok_abcdefghijklmnopqrstuvwxyz123456")

        val recorded = server.takeRequest()
        assertEquals("GET", recorded.method)
        assertEquals("/api/v1/schedule-shares", recorded.path)
        assertEquals(
            "Bearer tok_abcdefghijklmnopqrstuvwxyz123456",
            recorded.getHeader("Authorization"),
        )

        assertEquals(2, shares.size)
        assertEquals(21L, shares[0].id)
        assertEquals("SC-ABCD-****-JKMN", shares[0].codePreview)
        assertEquals(2, shares[0].usedCount)
        assertEquals(5, shares[0].maxUses)
        assertEquals(false, shares[0].revoked)
        assertNull(shares[1].maxUses)
        assertEquals(true, shares[1].revoked)
        assertTrue(shares.none { it.codePreview.contains("EFGH") })
    }

    @Test
    fun `revokeScheduleShareCode issues DELETE to owner-scoped endpoint`() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))

        client.revokeScheduleShareCode(origin(), "tok_abcdefghijklmnopqrstuvwxyz123456", 21L)

        val recorded = server.takeRequest()
        assertEquals("DELETE", recorded.method)
        assertEquals("/api/v1/schedule-shares/21", recorded.path)
        assertEquals(
            "Bearer tok_abcdefghijklmnopqrstuvwxyz123456",
            recorded.getHeader("Authorization"),
        )
    }

    @Test
    fun `createScheduleShareCode fails fast without session token`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":"请先通过统一账号登录后再访问个人课表"}"""),
        )

        val failure = runCatching {
            client.createScheduleShareCode(
                rawOrigin = origin(),
                token = "expired-token-123456789012345678",
                label = null,
                ttlMinutes = 15,
                maxUses = null,
                snapshotJson = buildJsonObject { put("semesterName", "测试学期") },
            )
        }

        assertTrue(failure.isFailure)
        assertTrue(failure.exceptionOrNull() is CloudAuthUnauthorizedException)
    }

    @Test
    fun `redeem fails over to fallback node when primary is unavailable`() = runTest {
        val fallbackServer = MockWebServer()
        fallbackServer.start()
        try {
            server.enqueue(MockResponse().setResponseCode(502).setBody("Bad Gateway"))
            fallbackServer.enqueue(MockResponse().setResponseCode(200).setBody(redeemedBody))

            val result = client.redeemScheduleShareCode(
                rawOrigin = origin(),
                code = "SC-ABCD-EFGH-JKMN",
                extraFallbacks = listOf(fallbackServer.url("/").toString().trimEnd('/')),
            )

            assertEquals("分享人小李", result.ownerLabel)
            assertEquals(1, server.requestCount)
            assertEquals(1, fallbackServer.requestCount)
        } finally {
            fallbackServer.shutdown()
        }
    }
}
