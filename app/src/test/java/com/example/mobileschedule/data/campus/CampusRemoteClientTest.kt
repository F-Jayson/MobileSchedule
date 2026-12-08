package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 覆盖管理员后台统一发布的校园课表公开只读接口：
 * 多学期清单、全校班级检索与班级课表、教室总览 / 列表 / 详情、前瞻目标与推算，
 * 以及主节点不可用时自动切换到备用节点。
 *
 * 全部接口免登录，因此这里同时校验请求不携带 Authorization 头。
 */
class CampusRemoteClientTest {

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

    private fun enqueueJson(body: String) {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json; charset=utf-8")
                .setBody(body),
        )
    }

    @Test
    fun `fetchTerms parses multi-term catalog with active term and filters`() = runTest {
        enqueueJson(
            """
            {
              "activeTermKey": "2025-2",
              "terms": [
                {
                  "termKey": "2025-2",
                  "yearStart": 2025,
                  "term": 2,
                  "termLabel": "2025-2026 学年第二学期",
                  "sourceName": "正方教务",
                  "totalClasses": 812,
                  "classesWithCourses": 790,
                  "colleges": ["计算机与网络空间安全学院", "教育学院"],
                  "grades": ["2022", "2023", "2024"],
                  "totalRooms": 96,
                  "totalBuildings": 12,
                  "savedAt": "2026-02-20T08:30:00.000Z",
                  "isActive": true
                },
                {
                  "termKey": "2025-1",
                  "yearStart": 2025,
                  "term": 1,
                  "termLabel": "2025-2026 学年第一学期",
                  "sourceName": "正方教务",
                  "totalClasses": 800,
                  "classesWithCourses": 780,
                  "colleges": ["计算机与网络空间安全学院"],
                  "grades": ["2022", "2023"],
                  "totalRooms": 90,
                  "totalBuildings": 11,
                  "savedAt": "2025-09-10T03:00:00.000Z",
                  "isActive": false
                }
              ]
            }
            """.trimIndent(),
        )

        val catalog = client.fetchTerms(originOverride = origin(server))

        assertEquals("2025-2", catalog.activeTermKey)
        assertEquals("2025-2", catalog.defaultTermKey)
        assertEquals(2, catalog.terms.size)
        val active = catalog.terms.first()
        assertEquals("2025-2026 学年第二学期", active.displayLabel)
        assertEquals(812, active.totalClasses)
        assertEquals(790, active.classesWithCourses)
        assertEquals(96, active.totalRooms)
        assertEquals(12, active.totalBuildings)
        assertEquals(listOf("2022", "2023", "2024"), active.grades)
        assertEquals(2, active.colleges.size)
        assertTrue(active.isActive)
        assertFalse(catalog.terms[1].isActive)
        assertEquals("2025-1", catalog.terms[1].termKey)

        val recorded = server.takeRequest()
        assertEquals("/api/v1/campus/terms", recorded.path)
        assertEquals("GET", recorded.method)
        assertNull(recorded.getHeader("Authorization"))
    }

    @Test
    fun `fetchTerms tolerates empty catalog when admin has not published`() = runTest {
        enqueueJson("""{"activeTermKey":null,"terms":[]}""")

        val catalog = client.fetchTerms(originOverride = origin(server))

        assertTrue(catalog.isEmpty)
        assertNull(catalog.defaultTermKey)
        assertTrue(catalog.terms.isEmpty())
    }

    @Test
    fun `searchClasses sends all filters and parses class archive hits`() = runTest {
        enqueueJson(
            """
            [
              {
                "key": "2025-2|CS|2023|软件工程1班",
                "classId": "CS2023-01",
                "className": "软件工程1班",
                "gradeId": "2023",
                "collegeName": "计算机与网络空间安全学院",
                "majorName": "软件工程",
                "campus": "旗山校区",
                "courseCount": 9
              }
            ]
            """.trimIndent(),
        )

        val items = client.searchClasses(
            termKey = "2025-2",
            college = "计算机与网络空间安全学院",
            grade = "2023",
            keyword = "软件工程",
            onlyWithCourses = true,
            limit = 50,
            originOverride = origin(server),
        )

        assertEquals(1, items.size)
        val item = items.first()
        assertEquals("软件工程1班", item.displayName)
        assertEquals("2023", item.gradeId)
        assertEquals("软件工程", item.majorName)
        assertEquals(9, item.courseCount)
        assertTrue(item.subtitle.contains("旗山校区"))

        val recorded = server.takeRequest()
        assertTrue(recorded.path.orEmpty().startsWith("/api/v1/campus/class-archive/search?"))
        val path = recorded.path.orEmpty()
        assertTrue(path.contains("termKey=2025-2"))
        assertTrue(path.contains("onlyWithCourses=true"))
        assertTrue(path.contains("limit=50"))
        assertNull(recorded.getHeader("Authorization"))
    }

    @Test
    fun `fetchSchoolSchedule parses courses weeks and effective max week`() = runTest {
        enqueueJson(
            """
            {
              "summary": "2025-2026 学年第二学期 · 软件工程1班共 9 门课程",
              "courses": [
                {
                  "id": "c1",
                  "name": "数据结构",
                  "teacher": "林老师",
                  "location": "旗山校区 立诚楼 305",
                  "dayOfWeek": 1,
                  "startSection": 1,
                  "endSection": 2,
                  "weeks": [1, 2, 3, 4, 5, 6, 7, 8]
                },
                {
                  "id": "c2",
                  "name": "大学体育",
                  "teacher": null,
                  "location": "东区田径场",
                  "dayOfWeek": 3,
                  "startSection": 5,
                  "endSection": 6,
                  "weeks": [1, 3, 5]
                }
              ],
              "diagnosticsCount": 0,
              "maxWeek": 16
            }
            """.trimIndent(),
        )

        val schedule = client.fetchSchoolSchedule(
            classKey = "2025-2|CS|2023|软件工程1班",
            termKey = "2025-2",
            originOverride = origin(server),
        )

        assertEquals(2, schedule.courses.size)
        assertEquals(16, schedule.effectiveMaxWeek)
        val first = schedule.courses.first()
        assertEquals("数据结构", first.name)
        assertEquals("林老师", first.teacher)
        assertEquals("第 1–2 节", first.sectionLabel)
        assertEquals("1-8 周", first.weekLabel)
        assertTrue(first.activeInWeek(4))
        assertFalse(first.activeInWeek(9))
        assertNull(schedule.courses[1].teacher)
        assertEquals("1、3、5 周", schedule.courses[1].weekLabel)

        val recorded = server.takeRequest()
        assertTrue(recorded.path.orEmpty().startsWith("/api/v1/campus/school-schedule/"))
        assertTrue(recorded.path.orEmpty().contains("termKey=2025-2"))
    }

    @Test
    fun `room overview list and detail parse classroom occupancy with merged class roster`() = runTest {
        // 1) 总览
        enqueueJson(
            """
            {
              "loaded": true,
              "sourceName": "正方教务 教室库",
              "totalRooms": 96,
              "campuses": ["旗山校区", "仓山校区"],
              "buildings": ["立诚楼", "文科楼"],
              "totalSlots": 1450
            }
            """.trimIndent(),
        )
        val overview = client.fetchRoomOverview(termKey = "2025-2", originOverride = origin(server))
        assertTrue(overview.loaded)
        assertEquals(96, overview.totalRooms)
        assertEquals(1450, overview.totalSlots)
        assertEquals(listOf("旗山校区", "仓山校区"), overview.campuses)
        assertEquals(listOf("立诚楼", "文科楼"), overview.buildings)
        assertEquals("正方教务 教室库", overview.sourceName)

        // 2) 教室列表
        enqueueJson(
            """
            [
              {
                "roomName": "立诚楼305",
                "campus": "旗山校区",
                "building": "立诚楼",
                "slotCount": 12,
                "courseCount": 6,
                "classCount": 9
              }
            ]
            """.trimIndent(),
        )
        val rooms = client.searchRooms(
            termKey = "2025-2",
            campus = "旗山校区",
            building = "立诚楼",
            keyword = "305",
            limit = 100,
            originOverride = origin(server),
        )
        assertEquals(1, rooms.size)
        assertEquals("立诚楼305", rooms.first().roomName)
        assertEquals("旗山校区 · 立诚楼", rooms.first().subtitle)
        assertEquals(12, rooms.first().slotCount)

        // 3) 教室详情（含完整合班名单）
        enqueueJson(
            """
            {
              "roomName": "立诚楼305",
              "campus": "旗山校区",
              "building": "立诚楼",
              "maxWeek": 16,
              "slots": [
                {
                  "id": "s1",
                  "courseName": "数据结构",
                  "teacher": "林老师",
                  "dayOfWeek": 2,
                  "startSection": 3,
                  "endSection": 4,
                  "weeks": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
                  "classNames": ["软件工程1班", "软件工程2班"]
                }
              ]
            }
            """.trimIndent(),
        )
        val detail = client.fetchRoomDetail(roomName = "立诚楼305", termKey = "2025-2", originOverride = origin(server))
        assertEquals("立诚楼305", detail.roomName)
        assertEquals(16, detail.effectiveMaxWeek)
        assertEquals(1, detail.slots.size)
        val slot = detail.slots.first()
        assertEquals("数据结构", slot.courseName)
        assertEquals("第 3–4 节", slot.sectionLabel)
        assertEquals(listOf("软件工程1班", "软件工程2班"), slot.classNames)
        assertEquals(2, slot.classNames.size)
        assertEquals("1-10 周", slot.weekLabel)

        // 三次请求分别打到总览 / 列表 / 详情
        val firstPath = server.takeRequest().path.orEmpty()
        val secondPath = server.takeRequest().path.orEmpty()
        val thirdPath = server.takeRequest().path.orEmpty()
        assertTrue(firstPath.startsWith("/api/v1/campus/rooms/overview"))
        assertTrue(firstPath.contains("termKey=2025-2"))
        assertTrue(secondPath.startsWith("/api/v1/campus/rooms?"))
        assertTrue(secondPath.contains("campus=") && secondPath.contains("building=") && secondPath.contains("keyword="))
        assertTrue(thirdPath.startsWith("/api/v1/campus/rooms/detail?"))
        assertTrue(thirdPath.contains("roomName="))
    }

    @Test
    fun `forecast targets options and compute parse sibling class statistics`() = runTest {
        // 1) 预测目标学期
        enqueueJson(
            """
            [
              {
                "targetTermKey": "2026-1",
                "targetYearStart": 2026,
                "targetTerm": 1,
                "targetTermLabel": "2026-2027 学年第一学期",
                "offsetSemesters": 1,
                "defaultReferenceTermKey": "2025-1",
                "defaultReferenceTermLabel": "2025-2026 学年第一学期",
                "defaultGradeDelta": 1,
                "availableReferenceTerms": [
                  { "termKey": "2025-1", "termLabel": "2025-2026 学年第一学期", "gradeDelta": 1 },
                  { "termKey": "2024-1", "termLabel": "2024-2025 学年第一学期", "gradeDelta": 2 }
                ]
              }
            ]
            """.trimIndent(),
        )
        val targets = client.fetchForecastTargets(originOverride = origin(server))
        assertEquals(1, targets.size)
        val target = targets.first()
        assertEquals("2026-1", target.targetTermKey)
        assertEquals("2026-2027 学年第一学期", target.displayLabel)
        assertEquals(1, target.defaultGradeDelta)
        assertEquals(2, target.availableReferenceTerms.size)
        assertEquals(2, target.availableReferenceTerms[1].gradeDelta)
        assertTrue(target.reuseNote.contains("2025-2026 学年第一学期"))

        // 2) 学院 / 专业 / 年级选项
        enqueueJson(
            """
            [
              {
                "collegeName": "计算机与网络空间安全学院",
                "majorName": "软件工程",
                "availableGrades": [1, 2, 3, 4]
              }
            ]
            """.trimIndent(),
        )
        val options = client.fetchForecastOptions(termKey = "2026-1", originOverride = origin(server))
        assertEquals(1, options.size)
        assertEquals("软件工程", options.first().majorName)
        assertEquals(listOf(1, 2, 3, 4), options.first().availableGrades)

        // 3) 推算结果：区分多班共修与选修 / 分方向
        enqueueJson(
            """
            {
              "targetGrade": 2,
              "referenceGrade": 3,
              "collegeName": "计算机与网络空间安全学院",
              "majorName": "软件工程",
              "matchMode": "MAJOR",
              "referenceClasses": 3,
              "courses": [
                {
                  "arrangement": {
                    "name": "数据结构",
                    "teacher": "林老师",
                    "location": "立诚楼305",
                    "dayOfWeek": 1,
                    "startSection": 1,
                    "endSection": 2,
                    "weeks": [1, 2, 3, 4, 5, 6, 7, 8]
                  },
                  "sourceClassNames": ["软件工程1班", "软件工程2班", "软件工程3班"],
                  "matchedClassCount": 3,
                  "totalSiblingClasses": 3,
                  "isCommonRequired": true
                },
                {
                  "arrangement": {
                    "name": "人工智能导论（方向课）",
                    "teacher": "陈老师",
                    "location": "文科楼102",
                    "dayOfWeek": 4,
                    "startSection": 7,
                    "endSection": 8,
                    "weeks": [9, 10, 11]
                  },
                  "sourceClassNames": ["软件工程1班"],
                  "matchedClassCount": 1,
                  "totalSiblingClasses": 3,
                  "isCommonRequired": false
                }
              ],
              "notice": "前瞻结果基于同季节历史全校课表推算，仅供参考"
            }
            """.trimIndent(),
        )
        val result = client.computeForecast(
            majorName = "软件工程",
            targetGrade = 2,
            collegeName = "计算机与网络空间安全学院",
            gradeDelta = 1,
            targetTermKey = "2026-1",
            referenceTermKey = "2025-1",
            originOverride = origin(server),
        )
        assertEquals(2, result.targetGrade)
        assertEquals(3, result.referenceGrade)
        assertEquals(3, result.referenceClasses)
        assertEquals("MAJOR", result.matchMode)
        assertEquals("按专业匹配", result.matchModeLabel)
        assertEquals(2, result.courses.size)
        assertTrue(result.notice.isNotBlank())

        val common = result.courses.first()
        assertTrue(common.isCommonRequired)
        assertEquals("多班共修", common.badgeLabel)
        assertEquals(1f, common.coverageRatio, 0.0001f)
        assertEquals("第 1–2 节", common.arrangement.sectionLabel)
        assertEquals("1-8 周", common.arrangement.weekLabel)
        assertEquals(3, common.sourceClassNames.size)

        val elective = result.courses[1]
        assertFalse(elective.isCommonRequired)
        assertEquals("选修 / 分方向", elective.badgeLabel)
        assertEquals(1f / 3f, elective.coverageRatio, 0.0001f)
        assertTrue(elective.coverageLabel.contains("1/3"))
        assertEquals("9-11 周", elective.arrangement.weekLabel)

        // compute 走 POST，且请求体包含必要字段
        val termsPath = server.takeRequest().path.orEmpty()
        val optionsPath = server.takeRequest().path.orEmpty()
        val computeRequest = server.takeRequest()
        assertEquals("/api/v1/campus/forecast/targets", termsPath)
        assertTrue(optionsPath.startsWith("/api/v1/campus/forecast/options"))
        assertEquals("/api/v1/campus/forecast/compute", computeRequest.path)
        assertEquals("POST", computeRequest.method)
        val body = computeRequest.body.readUtf8()
        assertTrue(body.contains("\"majorName\":\"软件工程\""))
        assertTrue(body.contains("\"targetGrade\":2"))
        assertTrue(body.contains("\"targetTermKey\":\"2026-1\""))
        assertTrue(body.contains("\"referenceTermKey\":\"2025-1\""))
        assertNull(computeRequest.getHeader("Authorization"))
    }

    @Test
    fun `falls back to mirror origin when primary node is unreachable`() = runTest {
        val deadServer = MockWebServer()
        deadServer.start()
        val deadOrigin = origin(deadServer)
        deadServer.shutdown() // 主节点不可达

        enqueueJson(
            """
            {
              "loaded": true,
              "sourceName": "镜像节点",
              "totalRooms": 12,
              "campuses": ["旗山校区"],
              "buildings": ["立诚楼"],
              "totalSlots": 30
            }
            """.trimIndent(),
        )

        val overview = client.fetchRoomOverview(
            termKey = "2025-2",
            originOverride = deadOrigin,
            extraFallbacks = listOf(origin(server)),
        )

        assertTrue(overview.loaded)
        assertEquals("镜像节点", overview.sourceName)
        assertEquals(12, overview.totalRooms)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `falls back to mirror origin when primary returns gateway error`() = runTest {
        val primary = MockWebServer()
        primary.start()
        primary.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"节点维护中"}"""))

        enqueueJson(
            """
            [
              {
                "roomName": "文科楼102",
                "campus": "仓山校区",
                "building": "文科楼",
                "slotCount": 4,
                "courseCount": 2,
                "classCount": 3
              }
            ]
            """.trimIndent(),
        )

        try {
            val rooms = client.searchRooms(
                termKey = "2025-2",
                originOverride = origin(primary),
                extraFallbacks = listOf(origin(server)),
            )
            assertEquals(1, rooms.size)
            assertEquals("文科楼102", rooms.first().roomName)
            assertEquals("仓山校区 · 文科楼", rooms.first().subtitle)
            assertEquals(1, primary.requestCount)
            assertEquals(1, server.requestCount)
        } finally {
            primary.shutdown()
        }
    }

    @Test
    fun `surfaces readable Chinese error when all candidate origins fail`() = runTest {
        val deadServer = MockWebServer()
        deadServer.start()
        val deadOrigin = origin(deadServer)
        deadServer.shutdown()

        val error = runCatching {
            client.fetchTerms(originOverride = deadOrigin)
        }.exceptionOrNull()

        assertTrue(error is CampusRemoteException)
        assertTrue((error?.message ?: "").contains("校园课表"))
    }

    @Test
    fun `surfaces server error message instead of raw status code`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(404)
                .setBody("""{"error":"尚未发布该学期的教室课表"}"""),
        )

        val error = runCatching {
            client.fetchRoomOverview(termKey = "2027-1", originOverride = origin(server))
        }.exceptionOrNull()

        assertTrue(error is CampusRemoteException)
        assertEquals("尚未发布该学期的教室课表", error?.message)
    }

    @Test
    fun `resolveCandidateOrigins prefers primary then official mirror`() {
        val candidates = client.resolveCandidateOrigins(CloudAccountConfig.DEFAULT_SERVER_ORIGIN)
        assertEquals(
            listOf(
                CloudAccountConfig.DEFAULT_SERVER_ORIGIN,
                CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN,
            ),
            candidates,
        )

        val mirroredFirst = client.resolveCandidateOrigins(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN)
        assertEquals(
            listOf(
                CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN,
                CloudAccountConfig.DEFAULT_SERVER_ORIGIN,
            ),
            mirroredFirst,
        )

        // 自定义 HTTPS 域名保留自身，并允许追加备用节点；末尾斜杠会被规范化
        val custom = client.resolveCandidateOrigins(
            "https://schedule.example.edu/",
            extraFallbacks = listOf(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN),
        )
        assertEquals(
            listOf("https://schedule.example.edu", CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN),
            custom,
        )

        // 测试 / 本地调试允许 http://127.0.0.1 与 localhost
        assertEquals(listOf("http://127.0.0.1:8080"), client.resolveCandidateOrigins("http://127.0.0.1:8080"))
        assertEquals(listOf("http://localhost:9090"), client.resolveCandidateOrigins("http://localhost:9090"))
    }

    @Test
    fun `resolveCandidateOrigins rejects plain HTTP for public domains`() {
        val error = runCatching { client.resolveCandidateOrigins("http://kb.fjayson.com") }.exceptionOrNull()
        assertTrue(error is CampusRemoteException)
        assertTrue((error?.message ?: "").contains("HTTPS"))
    }

    @Test
    fun `current origin follows the configured server domain`() {
        val store = CloudAccountStore()
        val customClient = CampusRemoteClient(store)
        assertEquals(CloudAccountConfig.DEFAULT_SERVER_ORIGIN, customClient.currentOrigin())

        store.saveServerOrigin("https://mirror.example.edu/")
        assertEquals("https://mirror.example.edu", customClient.currentOrigin())
    }
}
