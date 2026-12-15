package com.example.mobileschedule.ui.campus

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.MainDispatcherRule
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusRemoteClient
import com.example.mobileschedule.data.campus.CampusRoomSummary
import com.example.mobileschedule.data.cloud.CloudAccountStore
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * 校园课表 ViewModel 的并发 / 切学期回归测试（P1-5 / P1-6 / P2-9）。
 *
 * 用 MockWebServer 驱动真实的 [CampusRemoteClient]，通过 [awaitUntil] 等待真实
 * `Dispatchers.IO` 往返落回 `Main` 调度器，并在 `@After` 中统一取消所有
 * `viewModelScope` 防止残留协程跨用例泄漏。
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CampusSchedulesViewModelRaceTest {

    @get:Rule val mainDispatcherRule = MainDispatcherRule()

    private lateinit var server: MockWebServer
    private lateinit var client: CampusRemoteClient
    private val createdViewModels = mutableListOf<CampusSchedulesViewModel>()

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val store = CloudAccountStore()
        store.saveServerOrigin(origin())
        client = CampusRemoteClient(store)
    }

    @After
    fun tearDown() {
        createdViewModels.forEach { vm -> runCatching { vm.viewModelScope.cancel() } }
        val deadline = System.currentTimeMillis() + 3_000
        while (System.currentTimeMillis() < deadline) {
            mainDispatcherRule.dispatcher.scheduler.runCurrent()
            val allDone = createdViewModels.all { vm ->
                val job = vm.viewModelScope.coroutineContext[Job]
                job == null || job.isCompleted
            }
            if (allDone) break
            Thread.sleep(5)
        }
        mainDispatcherRule.dispatcher.scheduler.runCurrent()
        createdViewModels.clear()
        runCatching { server.shutdown() }
    }

    private fun origin(): String = server.url("/").toString().trimEnd('/')

    private fun viewModel(tab: String = "school"): CampusSchedulesViewModel =
        CampusSchedulesViewModel(client, SavedStateHandle(mapOf("tab" to tab))).also {
            createdViewModels += it
        }

    private fun TestScope.awaitUntil(timeoutMs: Long = 5_000, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            runCurrent()
            if (predicate()) return
            Thread.sleep(10)
        }
        runCurrent()
    }

    private fun json(body: String): MockResponse =
        MockResponse()
            .setResponseCode(200)
            .setHeader("Content-Type", "application/json; charset=utf-8")
            .setBody(body)

    private fun termsBody(vararg keys: String): String {
        val entries = keys.joinToString(",") { key ->
            """{"termKey":"$key","yearStart":2025,"term":2,"termLabel":"学期 $key",""" +
                """"sourceName":"正方教务","totalClasses":1,"classesWithCourses":1,""" +
                """"colleges":["计算机学院"],"grades":["2024"],"totalRooms":1,"totalBuildings":1,""" +
                """"isActive":true}"""
        }
        return """{"activeTermKey":"${keys.first()}","terms":[$entries]}"""
    }

    private fun classesBody(className: String): String =
        """[{"key":"k1","classId":"c1","className":"$className","gradeId":"2024",""" +
            """"collegeName":"计算机学院","majorName":"软件工程","campus":"旗山","courseCount":3}]"""

    private fun scheduleBody(summary: String): String =
        """{"summary":"$summary","courses":[],"diagnosticsCount":0,"maxWeek":8}"""

    private fun roomOverviewBody(): String =
        """{"loaded":true,"sourceName":"正方教务","totalRooms":2,"campuses":["旗山"],""" +
            """"buildings":["教学楼"],"totalSlots":1}"""

    private fun roomsBody(roomName: String): String =
        """[{"roomName":"$roomName","campus":"旗山","building":"教学楼",""" +
            """"slotCount":1,"courseCount":1,"classCount":1}]"""

    private fun roomDetailBody(roomName: String): String =
        """{"roomName":"$roomName","campus":"旗山","building":"教学楼","maxWeek":8,"slots":[]}"""

    private fun targetsBody(vararg keys: String): String =
        keys.joinToString(",", "[", "]") { key ->
            """{"targetTermKey":"$key","targetYearStart":2026,"targetTerm":1,""" +
                """"targetTermLabel":"目标 $key","offsetSemesters":1,""" +
                """"defaultReferenceTermKey":"2025-2","defaultReferenceTermLabel":"参考 2025-2",""" +
                """"defaultGradeDelta":1,"availableReferenceTerms":[]}"""
        }

    private fun optionsBody(college: String, major: String, grade: Int = 2024): String =
        """[{"collegeName":"$college","majorName":"$major","availableGrades":[$grade]}]"""

    private fun forecastBody(targetGrade: Int = 2025): String =
        """{"targetGrade":$targetGrade,"referenceGrade":2024,"collegeName":"计算机学院",""" +
            """"majorName":"软件工程","matchMode":"MAJOR","referenceClasses":2,"courses":[],""" +
            """"notice":"示例"}"""

    // ------------------------------------------------------------ P1-6：学期切换同步

    @Test fun switchingToANewDefaultTermClearsTermScopedStateAndReloadsCurrentTab() = runTest {
        val publishedTerms = java.util.concurrent.atomic.AtomicReference(termsBody("2024-1"))
        val classes = java.util.concurrent.atomic.AtomicReference(classesBody("旧学期班级"))
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when {
                request.path!!.startsWith("/api/v1/campus/terms") -> json(publishedTerms.get())
                request.path!!.startsWith("/api/v1/campus/class-archive/search") -> json(classes.get())
                request.path!!.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                else -> json("{}")
            }
        }
        val vm = viewModel("school")
        awaitUntil { vm.state.value.selectedTermKey == "2024-1" && vm.state.value.classes.isNotEmpty() && !vm.state.value.classesLoading }
        assertEquals("2024-1", vm.state.value.selectedTermKey)
        assertEquals(listOf("旧学期班级"), vm.state.value.classes.map { it.className })

        // 旧学期 2024-1 下线，服务端只发布 2025-2。
        publishedTerms.set(termsBody("2025-2"))
        classes.set(classesBody("新学期班级"))
        vm.selectCollege("计算机学院")
        awaitUntil { !vm.state.value.classesLoading }
        assertEquals("计算机学院", vm.state.value.selectedCollege)

        vm.refresh()
        awaitUntil {
            vm.state.value.selectedTermKey == "2025-2" &&
                !vm.state.value.termsLoading &&
                !vm.state.value.classesLoading &&
                vm.state.value.classes.map { it.className } == listOf("新学期班级")
        }

        val state = vm.state.value
        assertEquals("2025-2", state.selectedTermKey)
        assertEquals("", state.selectedCollege)
        assertEquals("", state.selectedGradeFilter)
        assertNull(state.selectedClass)
        assertNull(state.classSchedule)
        assertNull(state.selectedRoom)
        assertNull(state.roomDetail)
        assertNull(state.roomOverview)
        assertNull(state.forecastResult)
        assertFalse(state.forecastComputed)
        assertFalse(state.classesLoading)
        assertNull(state.classesError)
        assertEquals(listOf("新学期班级"), state.classes.map { it.className })
        assertEquals("共 1 个班级", state.classTotalHint)
    }

    @Test fun refreshKeepsUserSelectionWhenTheTermIsStillPublished() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when {
                request.path!!.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                request.path!!.startsWith("/api/v1/campus/class-archive/search") ->
                    json(classesBody("保留班级"))
                request.path!!.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                else -> json("{}")
            }
        }
        val vm = viewModel("school")
        awaitUntil { vm.state.value.selectedTermKey == "2025-2" && vm.state.value.classes.isNotEmpty() && !vm.state.value.classesLoading }

        vm.selectCollege("计算机学院")
        awaitUntil { vm.state.value.selectedCollege == "计算机学院" && !vm.state.value.classesLoading }
        assertEquals("计算机学院", vm.state.value.selectedCollege)

        vm.refresh()
        awaitUntil { !vm.state.value.termsLoading && !vm.state.value.classesLoading && vm.state.value.classes.isNotEmpty() }
        assertEquals("2025-2", vm.state.value.selectedTermKey)
        assertEquals("计算机学院", vm.state.value.selectedCollege)
        assertEquals(listOf("保留班级"), vm.state.value.classes.map { it.className })
    }

    @Test fun refreshIsSerialSoClassSearchUsesTheFreshlyLoadedTermKey() = runTest {
        val requestedTermKeys = java.util.Collections.synchronizedList(mutableListOf<String>())
        val termsPublished = java.util.concurrent.atomic.AtomicBoolean(false)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") ->
                        json(if (termsPublished.get()) termsBody("2025-2") else "{}")
                    path.startsWith("/api/v1/campus/class-archive/search") -> {
                        requestedTermKeys += request.requestUrl?.queryParameter("termKey").orEmpty()
                        json(classesBody("班级"))
                    }
                    path.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("school")
        awaitUntil { !vm.state.value.termsLoading }
        assertTrue(requestedTermKeys.isEmpty())

        termsPublished.set(true)
        vm.refresh()
        awaitUntil { vm.state.value.selectedTermKey == "2025-2" && !vm.state.value.classesLoading && requestedTermKeys.isNotEmpty() }

        // 班级检索必须发生在学期落定之后，且带的是最新 termKey。
        assertEquals(listOf("2025-2"), requestedTermKeys.toList())
        assertEquals("2025-2", vm.state.value.selectedTermKey)
    }

    // ------------------------------------------------------------ P1-5：取消与归属校验

    @Test fun staleClassSearchResponseCannotOverwriteNewerQuery() = runTest {
        val servedQuery = java.util.concurrent.atomic.AtomicInteger(0)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/class-archive/search") -> {
                        val n = servedQuery.incrementAndGet()
                        json(classesBody("查询结果 $n"))
                    }
                    path.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("school")
        awaitUntil { vm.state.value.selectedTermKey == "2025-2" && !vm.state.value.classesLoading && vm.state.value.classes.isNotEmpty() }

        vm.selectGrade("2024")
        awaitUntil { vm.state.value.selectedGradeFilter == "2024" && !vm.state.value.classesLoading }
        assertEquals(1, vm.state.value.classes.size)

        val beforeSecond = servedQuery.get()
        vm.selectGrade("2023")
        awaitUntil { vm.state.value.selectedGradeFilter == "2023" && !vm.state.value.classesLoading && servedQuery.get() > beforeSecond }

        val afterSecondQuery = vm.state.value.classes.map { it.className }
        assertEquals(1, afterSecondQuery.size)
        assertEquals("查询结果 ${servedQuery.get()}", afterSecondQuery.single())
        assertEquals("2023", vm.state.value.selectedGradeFilter)
        assertNull(vm.state.value.classesError)
        assertFalse(vm.state.value.classesLoading)
    }

    @Test fun staleClassDetailCannotOverwriteNewlySelectedClass() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/class-archive/search") -> json(classesBody("班级"))
                    path.startsWith("/api/v1/campus/school-schedule/k2") ->
                        json(scheduleBody("乙班课表"))
                    path.startsWith("/api/v1/campus/school-schedule/k1") ->
                        json(scheduleBody("甲班课表"))
                    path.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("school")
        awaitUntil { vm.state.value.selectedTermKey == "2025-2" && !vm.state.value.classesLoading }

        val first = CampusClassArchiveItem(key = "k1", classId = "c1", className = "甲班")
        val second = CampusClassArchiveItem(key = "k2", classId = "c2", className = "乙班")
        vm.openClass(first)
        vm.openClass(second) // 连续点开，前者应被取消
        awaitUntil { vm.state.value.classSchedule?.summary == "乙班课表" && !vm.state.value.classScheduleLoading }

        assertEquals(second, vm.state.value.selectedClass)
        assertEquals("乙班课表", vm.state.value.classSchedule?.summary)
        assertFalse(vm.state.value.classScheduleLoading)
        assertNull(vm.state.value.classScheduleError)
    }

    @Test fun staleRoomDetailCannotOverwriteNewlySelectedRoom() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/rooms/overview") -> json(roomOverviewBody())
                    path.startsWith("/api/v1/campus/rooms/detail") -> {
                        val name = request.requestUrl?.queryParameter("roomName").orEmpty()
                        json(roomDetailBody(name))
                    }
                    path.startsWith("/api/v1/campus/rooms") -> json(roomsBody("甲教室"))
                    path.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("room")
        awaitUntil { vm.state.value.selectedTermKey == "2025-2" && !vm.state.value.roomsLoading }

        val first = CampusRoomSummary(roomName = "甲教室", campus = "旗山", building = "教学楼")
        val second = CampusRoomSummary(roomName = "乙教室", campus = "旗山", building = "教学楼")
        vm.openRoom(first)
        vm.openRoom(second)
        awaitUntil { vm.state.value.roomDetail?.roomName == "乙教室" && !vm.state.value.roomDetailLoading }

        assertEquals(second, vm.state.value.selectedRoom)
        assertEquals("乙教室", vm.state.value.roomDetail?.roomName)
        assertFalse(vm.state.value.roomDetailLoading)
        assertNull(vm.state.value.roomDetailError)
    }

    @Test fun staleForecastOptionsCannotOverwriteNewlySelectedTarget() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/forecast/targets") ->
                        json(targetsBody("2026-1", "2026-2"))
                    path.startsWith("/api/v1/campus/forecast/options") -> {
                        val key = request.requestUrl?.queryParameter("termKey").orEmpty()
                        if (key == "2026-1") {
                            json(optionsBody("计算机学院", "软件工程"))
                        } else {
                            json(optionsBody("教育学院", "小学教育"))
                        }
                    }
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { vm.state.value.selectedTargetKey == "2026-1" && vm.state.value.majorChoices == listOf("软件工程") }
        assertEquals("2026-1", vm.state.value.selectedTargetKey)
        assertEquals(listOf("软件工程"), vm.state.value.majorChoices)

        vm.loadForecastOptions()
        vm.selectForecastTarget("2026-2") // 前者应被取消，目标切换到新值
        awaitUntil { vm.state.value.selectedTargetKey == "2026-2" && vm.state.value.majorChoices == listOf("小学教育") }

        assertEquals("2026-2", vm.state.value.selectedTargetKey)
        assertEquals("教育学院", vm.state.value.selectedCollegeName)
        assertEquals(listOf("小学教育"), vm.state.value.majorChoices)
        assertNull(vm.state.value.forecastError)
    }

    @Test fun staleForecastComputeCannotOverwriteNewSelectionOrBecomeAnError() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/forecast/targets") -> json(targetsBody("2026-1"))
                    path.startsWith("/api/v1/campus/forecast/options") ->
                        json(optionsBody("计算机学院", "软件工程", 2024))
                    path.startsWith("/api/v1/campus/forecast/compute") -> json(forecastBody(2025))
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { vm.state.value.selectedMajorName == "软件工程" && vm.state.value.selectedGrade == 2024 }
        assertEquals("软件工程", vm.state.value.selectedMajorName)
        assertEquals(2024, vm.state.value.selectedGrade)

        vm.computeForecast()
        vm.selectForecastGrade(2023) // 在推算返回前改变选择，旧请求应被取消
        awaitUntil { !vm.state.value.forecastLoading }

        assertNull(vm.state.value.forecastResult)
        assertFalse(vm.state.value.forecastComputed)
        assertFalse(vm.state.value.forecastLoading)
        assertNull(vm.state.value.forecastError)
        assertEquals(2023, vm.state.value.selectedGrade)
    }

    @Test fun computeForecastStillFillsResultWhenSelectionIsUnchanged() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/forecast/targets") -> json(targetsBody("2026-1"))
                    path.startsWith("/api/v1/campus/forecast/options") ->
                        json(optionsBody("计算机学院", "软件工程", 2024))
                    path.startsWith("/api/v1/campus/forecast/compute") -> json(forecastBody(2025))
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { vm.state.value.selectedMajorName == "软件工程" && vm.state.value.selectedGrade == 2024 }

        vm.computeForecast()
        awaitUntil { vm.state.value.forecastResult?.targetGrade == 2025 && !vm.state.value.forecastLoading }

        assertEquals(2025, vm.state.value.forecastResult?.targetGrade)
        assertTrue(vm.state.value.forecastComputed)
        assertFalse(vm.state.value.forecastLoading)
        assertNull(vm.state.value.forecastError)
    }

    // ------------------------------------------------------------ P2-9：前瞻缺失死胡同

    @Test fun forecastTargetFailureIsExposedInsteadOfLeavingASilentDeadEnd() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when {
                request.path!!.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                request.path!!.startsWith("/api/v1/campus/forecast/targets") ->
                    MockResponse().setResponseCode(404).setBody("""{"error":"尚未发布前瞻目标"}""")
                else -> json("{}")
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { !vm.state.value.termsLoading && vm.state.value.forecastError != null }

        assertEquals("", vm.state.value.selectedTargetKey)
        assertNotNull(vm.state.value.forecastError)
        assertTrue(vm.state.value.forecastError!!.isNotBlank())
    }

    @Test fun emptyForecastTargetListWritesPublishHint() = runTest {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when {
                request.path!!.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                request.path!!.startsWith("/api/v1/campus/forecast/targets") -> json("[]")
                else -> json("{}")
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { !vm.state.value.termsLoading && vm.state.value.forecastError == CampusSchedulesViewModel.PUBLISH_HINT }

        assertEquals(CampusSchedulesViewModel.PUBLISH_HINT, vm.state.value.forecastError)
    }

    @Test
    fun loadForecastOptionsFallsBackToLoadingTargetsWhenTargetKeyIsBlank() = runTest {
        val targetCalls = java.util.concurrent.atomic.AtomicInteger(0)
        val targetsPublished = java.util.concurrent.atomic.AtomicBoolean(false)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path!!
                return when {
                    path.startsWith("/api/v1/campus/terms") -> json(termsBody("2025-2"))
                    path.startsWith("/api/v1/campus/forecast/targets") -> {
                        targetCalls.incrementAndGet()
                        if (!targetsPublished.get()) json("[]") else json(targetsBody("2026-1"))
                    }
                    path.startsWith("/api/v1/campus/forecast/options") ->
                        json(optionsBody("计算机学院", "软件工程"))
                    else -> json("{}")
                }
            }
        }
        val vm = viewModel("forecast")
        awaitUntil { !vm.state.value.termsLoading && vm.state.value.forecastError == CampusSchedulesViewModel.PUBLISH_HINT }
        assertEquals("", vm.state.value.selectedTargetKey)
        assertEquals(CampusSchedulesViewModel.PUBLISH_HINT, vm.state.value.forecastError)
        assertEquals(1, targetCalls.get())

        // 服务端随后发布前瞻目标；目标键为空时再次请求选项，应回退去重新拉目标清单而不是静默空转。
        targetsPublished.set(true)
        vm.loadForecastOptions()
        awaitUntil { vm.state.value.selectedTargetKey == "2026-1" && vm.state.value.forecastOptions.isNotEmpty() }

        assertEquals(2, targetCalls.get())
        assertEquals("2026-1", vm.state.value.selectedTargetKey)
        assertEquals(listOf("计算机学院"), vm.state.value.forecastOptions.map { it.collegeName })
        assertNull(vm.state.value.forecastError)
    }
}
