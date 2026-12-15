package com.example.mobileschedule.ui.campus

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.campus.CampusClassArchiveItem
import com.example.mobileschedule.data.campus.CampusForecastOption
import com.example.mobileschedule.data.campus.CampusForecastResult
import com.example.mobileschedule.data.campus.CampusForecastTarget
import com.example.mobileschedule.data.campus.CampusRemoteClient
import com.example.mobileschedule.data.campus.CampusRemoteException
import com.example.mobileschedule.data.campus.CampusRoomDetail
import com.example.mobileschedule.data.campus.CampusRoomOverview
import com.example.mobileschedule.data.campus.CampusRoomSummary
import com.example.mobileschedule.data.campus.CampusSchoolSchedule
import com.example.mobileschedule.data.campus.CampusTermCatalog
import com.example.mobileschedule.data.campus.CampusTermInfo
import com.example.mobileschedule.data.diagnostics.AppLog
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** 三个只读标签页：全校课表 / 教室课表 / 前瞻课表。 */
enum class CampusSchedulesTab(val routeValue: String, val label: String) {
    SCHOOL("school", "全校课表"),
    ROOM("room", "教室课表"),
    FORECAST("forecast", "前瞻课表"),
    ;

    companion object {
        fun fromRoute(value: String?): CampusSchedulesTab =
            entries.firstOrNull { it.routeValue.equals(value?.trim(), ignoreCase = true) } ?: SCHOOL
    }
}

/**
 * 校园课表只读页面的 UI 状态。
 *
 * 页面数据全部来自管理员后台发布，客户端只做展示与筛选，不提供任何导入 / 上传入口。
 */
data class CampusSchedulesUiState(
    val tab: CampusSchedulesTab = CampusSchedulesTab.SCHOOL,

    // 多学期
    val terms: List<CampusTermInfo> = emptyList(),
    val selectedTermKey: String = "",
    val termsLoading: Boolean = true,
    val termsError: String? = null,
    val notPublished: Boolean = false,

    // 全校课表
    val colleges: List<String> = emptyList(),
    val grades: List<String> = emptyList(),
    val selectedCollege: String = "",
    val selectedGradeFilter: String = "",
    val classKeyword: String = "",
    val classes: List<CampusClassArchiveItem> = emptyList(),
    val classesLoading: Boolean = false,
    val classesError: String? = null,
    val classTotalHint: String = "",
    val selectedClass: CampusClassArchiveItem? = null,
    val classSchedule: CampusSchoolSchedule? = null,
    val classScheduleLoading: Boolean = false,
    val classScheduleError: String? = null,
    val selectedWeek: Int? = null,

    // 教室课表
    val roomOverview: CampusRoomOverview? = null,
    val rooms: List<CampusRoomSummary> = emptyList(),
    val selectedCampus: String = "",
    val selectedBuilding: String = "",
    val roomKeyword: String = "",
    val roomsLoading: Boolean = false,
    val roomsError: String? = null,
    val selectedRoom: CampusRoomSummary? = null,
    val roomDetail: CampusRoomDetail? = null,
    val roomDetailLoading: Boolean = false,
    val roomDetailError: String? = null,
    val roomWeek: Int? = null,

    // 前瞻课表
    val forecastTargets: List<CampusForecastTarget> = emptyList(),
    val selectedTargetKey: String = "",
    val forecastOptions: List<CampusForecastOption> = emptyList(),
    val selectedCollegeName: String = "",
    val selectedMajorName: String = "",
    val selectedGrade: Int = 0,
    val forecastLoading: Boolean = false,
    val forecastError: String? = null,
    val forecastResult: CampusForecastResult? = null,
    val forecastComputed: Boolean = false,
) {
    /** 当前选中的已发布学期。 */
    val selectedTerm: CampusTermInfo?
        get() = terms.firstOrNull { it.termKey == selectedTermKey } ?: terms.firstOrNull()

    val termLabel: String
        get() = selectedTerm?.displayLabel ?: selectedTermKey.ifBlank { "全部学期" }

    val selectedTarget: CampusForecastTarget?
        get() = forecastTargets.firstOrNull { it.targetTermKey == selectedTargetKey } ?: forecastTargets.firstOrNull()

    /** 当前学院下可选专业。 */
    val majorChoices: List<String>
        get() = forecastOptions
            .filter { selectedCollegeName.isBlank() || it.collegeName == selectedCollegeName }
            .map { it.majorName }
            .filter { it.isNotBlank() }
            .distinct()

    /** 当前学院 + 专业下可选年级。 */
    val gradeChoices: List<Int>
        get() = forecastOptions
            .filter { selectedCollegeName.isBlank() || it.collegeName == selectedCollegeName }
            .filter { selectedMajorName.isBlank() || it.majorName == selectedMajorName }
            .flatMap { it.availableGrades }
            .distinct()
            .sorted()

    val canComputeForecast: Boolean
        get() = selectedMajorName.isNotBlank() && selectedGrade > 0 && !forecastLoading

    /** 班级课表在周次筛选后的课程（用于界面展示）。 */
    val visibleSchoolCourses
        get() = classSchedule?.courses.orEmpty().filter { it.activeInWeek(selectedWeek) }

    val visibleRoomSlots
        get() = roomDetail?.slots.orEmpty().filter { it.activeInWeek(roomWeek) }
}

/**
 * 校园课表（全校 / 教室 / 前瞻）只读页面 ViewModel。
 *
 * 所有数据来自 [CampusRemoteClient]（免登录公开只读接口），本地不做任何持久化与导入。
 *
 * 并发约定：
 * - 每个远端请求各自持有独立的 `Job`，再次发起前先取消上一次请求，避免旧请求回写；
 * - 请求返回后先校验发起时的关键上下文（学期 / 班级 / 教室 / 前瞻目标）是否仍然匹配，
 *   不匹配时直接丢弃结果，避免旧响应覆盖用户的新选择；
 * - 协程取消统一重新抛出 [CancellationException]，绝不当成业务错误写入 `xxxError`。
 */
@HiltViewModel
class CampusSchedulesViewModel @Inject constructor(
    private val client: CampusRemoteClient,
    savedStateHandle: SavedStateHandle,
) : ViewModel() {

    private val _state = MutableStateFlow(
        CampusSchedulesUiState(tab = CampusSchedulesTab.fromRoute(savedStateHandle.get<String>("tab"))),
    )
    val state: StateFlow<CampusSchedulesUiState> = _state.asStateFlow()

    // 每个远端请求独立持有 Job，便于精确取消而互不干扰。
    private var termsJob: Job? = null
    private var refreshJob: Job? = null
    private var classKeywordJob: Job? = null
    private var roomKeywordJob: Job? = null
    private var classSearchJob: Job? = null
    private var classDetailJob: Job? = null
    private var roomSearchJob: Job? = null
    private var roomOverviewJob: Job? = null
    private var roomDetailJob: Job? = null
    private var forecastTargetsJob: Job? = null
    private var forecastOptionsJob: Job? = null
    private var forecastComputeJob: Job? = null

    init {
        loadTerms()
        loadForecastTargets()
    }

    // ---------------------------------------------------------------- 标签页与学期

    fun selectTab(tab: CampusSchedulesTab) {
        if (_state.value.tab == tab) return
        _state.update { it.copy(tab = tab) }
        // 首次进入某个标签时按需加载该标签的数据，避免无谓的远端请求。
        when (tab) {
            CampusSchedulesTab.SCHOOL -> if (_state.value.classes.isEmpty()) searchClasses()
            CampusSchedulesTab.ROOM -> if (_state.value.roomOverview == null) loadRoomOverview()
            CampusSchedulesTab.FORECAST -> if (_state.value.forecastOptions.isEmpty()) loadForecastOptions()
        }
    }

    /**
     * 下拉刷新：在**同一个协程**里串行执行「学期清单 → 前瞻目标 → 当前标签页数据」，
     * 等学期清单落定后再用最新的 [CampusSchedulesUiState.selectedTermKey] 拉列表，
     * 消除「学期还在加载就用旧 termKey 发请求」的并发竞态。
     */
    fun refresh() {
        // 取消可能仍在飞行中的学期 / 目标请求，保证本次刷新的结果是唯一权威来源。
        termsJob?.cancel()
        termsJob = null
        forecastTargetsJob?.cancel()
        forecastTargetsJob = null
        roomKeywordJob?.cancel()
        classKeywordJob?.cancel()
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            loadTermsInternal()
            loadForecastTargetsInternal()
            if (_state.value.selectedTermKey.isBlank()) return@launch
            // 学期清单落定后再用最新的 selectedTermKey 刷新当前标签页，
            // 首次进入与旧学期下线被切到新默认学期都走同一条路径。
            when (_state.value.tab) {
                CampusSchedulesTab.SCHOOL -> searchClasses()
                CampusSchedulesTab.ROOM -> {
                    loadRoomOverview()
                    searchRooms()
                }
                CampusSchedulesTab.FORECAST -> loadForecastOptions()
            }
        }
    }

    fun selectTerm(termKey: String) {
        if (termKey == _state.value.selectedTermKey) return
        cancelTermScopedRequests()
        val term = _state.value.terms.firstOrNull { it.termKey == termKey }
        _state.update {
            it.copy(
                selectedTermKey = termKey,
                colleges = term?.colleges.orEmpty(),
                grades = term?.grades.orEmpty(),
                selectedCollege = "",
                selectedGradeFilter = "",
                classes = emptyList(),
                classesLoading = false,
                classesError = null,
                classTotalHint = "",
                selectedClass = null,
                classSchedule = null,
                classScheduleLoading = false,
                classScheduleError = null,
                selectedWeek = null,
                roomOverview = null,
                rooms = emptyList(),
                roomsLoading = false,
                roomsError = null,
                selectedCampus = "",
                selectedBuilding = "",
                selectedRoom = null,
                roomDetail = null,
                roomDetailLoading = false,
                roomDetailError = null,
                roomWeek = null,
                forecastResult = null,
                forecastComputed = false,
            )
        }
        loadTabData(_state.value.tab)
    }

    /** 按标签页加载该标签页的数据（学期切换 / 首次进入时共用）。 */
    private fun loadTabData(tab: CampusSchedulesTab) {
        when (tab) {
            CampusSchedulesTab.SCHOOL -> searchClasses()
            CampusSchedulesTab.ROOM -> {
                loadRoomOverview()
                searchRooms()
            }
            CampusSchedulesTab.FORECAST -> loadForecastOptions()
        }
    }

    /** 学期切换后取消所有依赖学期上下文的在途请求，避免旧学期结果回写。 */
    private fun cancelTermScopedRequests() {
        classSearchJob?.cancel()
        classSearchJob = null
        classDetailJob?.cancel()
        classDetailJob = null
        roomSearchJob?.cancel()
        roomSearchJob = null
        roomOverviewJob?.cancel()
        roomOverviewJob = null
        roomDetailJob?.cancel()
        roomDetailJob = null
    }

    fun loadTerms() {
        termsJob?.cancel()
        termsJob = viewModelScope.launch {
            val hadTerm = _state.value.selectedTermKey.isNotBlank()
            val termSwitched = loadTermsInternal()
            // 首次进入（原来没有学期）或旧学期下线被切到新默认学期：按当前标签页重新加载数据。
            // 前瞻课表由 init 并行启动的 loadForecastTargets() 驱动，首次 loadTerms 不再重复触发，
            // 避免打断或二次请求 /forecast/targets。
            val currentTab = _state.value.tab
            if (_state.value.selectedTermKey.isNotBlank() &&
                ((!hadTerm && currentTab != CampusSchedulesTab.FORECAST) || termSwitched)
            ) {
                loadTabData(currentTab)
            }
        }
    }

    /**
     * 拉取学期清单并同步状态。
     *
     * @return 旧学期下线导致默认学期被切换时为 true；此时所有依赖学期的选择与结果都已清空。
     */
    private suspend fun loadTermsInternal(): Boolean {
        _state.update { it.copy(termsLoading = true, termsError = null) }
        try {
            val catalog: CampusTermCatalog = client.fetchTerms()
            val previous = _state.value.selectedTermKey
            val nextTermKey = catalog.terms
                .firstOrNull { it.termKey == previous }
                ?.termKey
                ?: catalog.defaultTermKey.orEmpty()
            val term = catalog.terms.firstOrNull { it.termKey == nextTermKey }
            val termSwitched = previous.isNotBlank() && nextTermKey != previous
            if (termSwitched) cancelTermScopedRequests()
            _state.update { state ->
                if (termSwitched) {
                    // 旧学期下线：同步清空上一学期的筛选条件与已加载结果，
                    // 避免界面继续展示已经不属于当前学期的数据。
                    state.copy(
                        terms = catalog.terms,
                        selectedTermKey = nextTermKey,
                        termsLoading = false,
                        termsError = null,
                        notPublished = catalog.terms.isEmpty(),
                        colleges = term?.colleges.orEmpty(),
                        grades = term?.grades.orEmpty(),
                        selectedCollege = "",
                        selectedGradeFilter = "",
                        classes = emptyList(),
                        classesLoading = false,
                        classesError = null,
                        classTotalHint = "",
                        selectedClass = null,
                        classSchedule = null,
                        classScheduleLoading = false,
                        classScheduleError = null,
                        selectedWeek = null,
                        roomOverview = null,
                        rooms = emptyList(),
                        roomsLoading = false,
                        roomsError = null,
                        selectedCampus = "",
                        selectedBuilding = "",
                        selectedRoom = null,
                        roomDetail = null,
                        roomDetailLoading = false,
                        roomDetailError = null,
                        roomWeek = null,
                        forecastResult = null,
                        forecastComputed = false,
                    )
                } else {
                    state.copy(
                        terms = catalog.terms,
                        selectedTermKey = nextTermKey,
                        termsLoading = false,
                        termsError = null,
                        notPublished = catalog.terms.isEmpty(),
                        colleges = term?.colleges.orEmpty(),
                        grades = term?.grades.orEmpty(),
                    )
                }
            }
            return termSwitched
        } catch (e: CancellationException) {
            throw e
        } catch (err: Exception) {
            AppLog.warn("CampusSchedulesViewModel", "loadTerms 执行失败", err)
            _state.update {
                it.copy(
                    termsLoading = false,
                    termsError = err.toUserMessage(),
                    notPublished = it.terms.isEmpty(),
                )
            }
            return false
        }
    }

    // ---------------------------------------------------------------- 全校课表

    fun selectCollege(college: String) {
        _state.update { it.copy(selectedCollege = college, selectedClass = null, classSchedule = null) }
        searchClasses()
    }

    fun selectGrade(grade: String) {
        _state.update { it.copy(selectedGradeFilter = grade, selectedClass = null, classSchedule = null) }
        searchClasses()
    }

    fun updateClassKeyword(keyword: String) {
        _state.update { it.copy(classKeyword = keyword) }
        classKeywordJob?.cancel()
        classKeywordJob = viewModelScope.launch {
            delay(KEYWORD_DEBOUNCE_MS)
            searchClasses()
        }
    }

    fun searchClasses() {
        classSearchJob?.cancel()
        val current = _state.value
        val termKey = current.selectedTermKey
        if (termKey.isBlank()) {
            _state.update { it.copy(classesLoading = false) }
            return
        }
        val college = current.selectedCollege.takeIf { it.isNotBlank() }
        val grade = current.selectedGradeFilter.takeIf { it.isNotBlank() }
        val keyword = current.classKeyword.takeIf { it.isNotBlank() }
        classSearchJob = viewModelScope.launch {
            _state.update { it.copy(classesLoading = true, classesError = null) }
            try {
                val items = client.searchClasses(
                    termKey = termKey,
                    college = college,
                    grade = grade,
                    keyword = keyword,
                    onlyWithCourses = true,
                    limit = CLASS_SEARCH_LIMIT,
                )
                // 响应归属校验：学期 / 学院 / 年级 / 关键词已变化时丢弃旧响应。
                if (!isCurrentClassQuery(termKey, college, grade, keyword)) return@launch
                _state.update {
                    it.copy(
                        classes = items,
                        classesLoading = false,
                        classesError = null,
                        classTotalHint = if (items.isEmpty()) {
                            "该学期没有符合条件的班级课表"
                        } else {
                            "共 ${items.size} 个班级"
                        },
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (!isCurrentClassQuery(termKey, college, grade, keyword)) return@launch
                AppLog.warn("CampusSchedulesViewModel", "searchClasses 执行失败", err)
                _state.update {
                    it.copy(classesLoading = false, classesError = err.toUserMessage(), classes = emptyList())
                }
            }
        }
    }

    private fun isCurrentClassQuery(
        termKey: String,
        college: String?,
        grade: String?,
        keyword: String?,
    ): Boolean {
        val state = _state.value
        return state.selectedTermKey == termKey &&
            state.selectedCollege.takeIf { it.isNotBlank() } == college &&
            state.selectedGradeFilter.takeIf { it.isNotBlank() } == grade &&
            state.classKeyword.takeIf { it.isNotBlank() } == keyword
    }

    fun openClass(item: CampusClassArchiveItem) {
        classDetailJob?.cancel()
        val termKey = _state.value.selectedTermKey
        _state.update {
            it.copy(
                selectedClass = item,
                classSchedule = null,
                classScheduleError = null,
                classScheduleLoading = true,
                selectedWeek = null,
            )
        }
        classDetailJob = viewModelScope.launch {
            try {
                val schedule = client.fetchSchoolSchedule(
                    classKey = item.key.ifBlank { item.classId },
                    termKey = termKey.takeIf { it.isNotBlank() },
                )
                if (!isCurrentClassDetail(item, termKey)) return@launch
                _state.update { it.copy(classSchedule = schedule, classScheduleLoading = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (!isCurrentClassDetail(item, termKey)) return@launch
                AppLog.warn("CampusSchedulesViewModel", "openClass 执行失败", err)
                _state.update {
                    it.copy(classScheduleLoading = false, classScheduleError = err.toUserMessage())
                }
            }
        }
    }

    private fun isCurrentClassDetail(item: CampusClassArchiveItem, termKey: String): Boolean {
        val state = _state.value
        return state.selectedClass == item && state.selectedTermKey == termKey
    }

    fun closeClass() {
        classDetailJob?.cancel()
        classDetailJob = null
        _state.update {
            it.copy(
                selectedClass = null,
                classSchedule = null,
                classScheduleError = null,
                classScheduleLoading = false,
                selectedWeek = null,
            )
        }
    }

    fun selectWeek(week: Int?) {
        _state.update { it.copy(selectedWeek = week) }
    }

    // ---------------------------------------------------------------- 教室课表

    fun selectCampus(campus: String) {
        _state.update {
            it.copy(selectedCampus = campus, selectedBuilding = "", selectedRoom = null, roomDetail = null)
        }
        searchRooms()
    }

    fun selectBuilding(building: String) {
        _state.update { it.copy(selectedBuilding = building, selectedRoom = null, roomDetail = null) }
        searchRooms()
    }

    fun updateRoomKeyword(keyword: String) {
        _state.update { it.copy(roomKeyword = keyword) }
        roomKeywordJob?.cancel()
        roomKeywordJob = viewModelScope.launch {
            delay(KEYWORD_DEBOUNCE_MS)
            searchRooms()
        }
    }

    fun searchRooms() {
        roomSearchJob?.cancel()
        val current = _state.value
        val termKey = current.selectedTermKey
        val campus = current.selectedCampus.takeIf { it.isNotBlank() }
        val building = current.selectedBuilding.takeIf { it.isNotBlank() }
        val keyword = current.roomKeyword.takeIf { it.isNotBlank() }
        roomSearchJob = viewModelScope.launch {
            _state.update { it.copy(roomsLoading = true, roomsError = null) }
            try {
                val rooms = client.searchRooms(
                    termKey = termKey.takeIf { it.isNotBlank() },
                    campus = campus,
                    building = building,
                    keyword = keyword,
                    limit = ROOM_SEARCH_LIMIT,
                )
                if (!isCurrentRoomQuery(termKey, campus, building, keyword)) return@launch
                _state.update { it.copy(rooms = rooms, roomsLoading = false, roomsError = null) }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (!isCurrentRoomQuery(termKey, campus, building, keyword)) return@launch
                AppLog.warn("CampusSchedulesViewModel", "searchRooms 执行失败", err)
                _state.update {
                    it.copy(roomsLoading = false, roomsError = err.toUserMessage(), rooms = emptyList())
                }
            }
        }
    }

    private fun isCurrentRoomQuery(
        termKey: String,
        campus: String?,
        building: String?,
        keyword: String?,
    ): Boolean {
        val state = _state.value
        return state.selectedTermKey == termKey &&
            state.selectedCampus.takeIf { it.isNotBlank() } == campus &&
            state.selectedBuilding.takeIf { it.isNotBlank() } == building &&
            state.roomKeyword.takeIf { it.isNotBlank() } == keyword
    }

    fun loadRoomOverview() {
        roomOverviewJob?.cancel()
        val termKey = _state.value.selectedTermKey
        roomOverviewJob = viewModelScope.launch {
            try {
                val overview = client.fetchRoomOverview(termKey = termKey.takeIf { it.isNotBlank() })
                if (_state.value.selectedTermKey != termKey) return@launch
                _state.update { state ->
                    state.copy(
                        roomOverview = overview,
                        roomsError = if (!overview.loaded && state.roomsError == null) {
                            PUBLISH_HINT
                        } else {
                            state.roomsError
                        },
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (_state.value.selectedTermKey != termKey) return@launch
                AppLog.warn("CampusSchedulesViewModel", "loadRoomOverview 执行失败", err)
                _state.update { it.copy(roomOverview = null, roomsError = err.toUserMessage()) }
            }
        }
    }

    fun openRoom(room: CampusRoomSummary) {
        roomDetailJob?.cancel()
        val termKey = _state.value.selectedTermKey
        _state.update {
            it.copy(
                selectedRoom = room,
                roomDetail = null,
                roomDetailError = null,
                roomDetailLoading = true,
                roomWeek = null,
            )
        }
        roomDetailJob = viewModelScope.launch {
            try {
                val detail = client.fetchRoomDetail(
                    roomName = room.roomName,
                    termKey = termKey.takeIf { it.isNotBlank() },
                )
                if (!isCurrentRoomDetail(room, termKey)) return@launch
                _state.update { it.copy(roomDetail = detail, roomDetailLoading = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (!isCurrentRoomDetail(room, termKey)) return@launch
                AppLog.warn("CampusSchedulesViewModel", "openRoom 执行失败", err)
                _state.update { it.copy(roomDetailLoading = false, roomDetailError = err.toUserMessage()) }
            }
        }
    }

    private fun isCurrentRoomDetail(room: CampusRoomSummary, termKey: String): Boolean {
        val state = _state.value
        return state.selectedRoom == room && state.selectedTermKey == termKey
    }

    fun closeRoom() {
        roomDetailJob?.cancel()
        roomDetailJob = null
        _state.update {
            it.copy(
                selectedRoom = null,
                roomDetail = null,
                roomDetailError = null,
                roomDetailLoading = false,
                roomWeek = null,
            )
        }
    }

    fun selectRoomWeek(week: Int?) {
        _state.update { it.copy(roomWeek = week) }
    }

    // ---------------------------------------------------------------- 前瞻课表

    fun loadForecastTargets() {
        forecastTargetsJob?.cancel()
        forecastTargetsJob = viewModelScope.launch {
            val loaded = loadForecastTargetsInternal()
            if (loaded && _state.value.tab == CampusSchedulesTab.FORECAST &&
                _state.value.selectedTargetKey.isNotBlank()
            ) {
                loadForecastOptions()
            }
        }
    }

    /**
     * 拉取前瞻目标学期清单。
     *
     * 失败或返回空时显式写入 [CampusSchedulesUiState.forecastError]，不再静默留空，
     * 避免用户在「前瞻课表」标签页里陷入无提示的死胡同。
     *
     * @return 目标清单可用（至少一个目标）时为 true。
     */
    private suspend fun loadForecastTargetsInternal(): Boolean {
        try {
            val targets = client.fetchForecastTargets()
            if (targets.isEmpty()) {
                _state.update {
                    it.copy(
                        forecastTargets = emptyList(),
                        selectedTargetKey = "",
                        forecastOptions = emptyList(),
                        forecastError = PUBLISH_HINT,
                    )
                }
                return false
            }
            // 目标清单返回后再读取当前选择，避免覆盖加载期间用户手动选中的目标学期。
            val previous = _state.value.selectedTargetKey
            val next = targets.firstOrNull { it.targetTermKey == previous } ?: targets.firstOrNull()
            _state.update {
                it.copy(
                    forecastTargets = targets,
                    selectedTargetKey = next?.targetTermKey.orEmpty(),
                    forecastError = if (next == null) PUBLISH_HINT else null,
                )
            }
            return next != null
        } catch (e: CancellationException) {
            throw e
        } catch (err: Exception) {
            AppLog.warn("CampusSchedulesViewModel", "loadForecastTargets 执行失败", err)
            _state.update {
                it.copy(
                    forecastTargets = emptyList(),
                    selectedTargetKey = "",
                    forecastOptions = emptyList(),
                    forecastError = err.toUserMessage(),
                )
            }
            return false
        }
    }

    fun selectForecastTarget(targetTermKey: String) {
        if (targetTermKey == _state.value.selectedTargetKey) return
        cancelForecastCompute()
        _state.update {
            it.copy(
                selectedTargetKey = targetTermKey,
                forecastResult = null,
                forecastComputed = false,
                forecastLoading = false,
                forecastError = null,
                forecastOptions = emptyList(),
            )
        }
        loadForecastOptions()
    }

    fun loadForecastOptions() {
        forecastOptionsJob?.cancel()
        val targetKey = _state.value.selectedTargetKey
        if (targetKey.isBlank()) {
            // 目标学期尚未就绪（首次进入或目标清单加载失败）：回退触发目标加载，
            // 避免「没有任何目标可选，也没有任何提示」的静默空转。
            forecastOptionsJob = null
            loadForecastTargets()
            return
        }
        forecastOptionsJob = viewModelScope.launch {
            try {
                val options = client.fetchForecastOptions(targetKey)
                // 响应归属校验：用户已切换目标学期时丢弃旧响应。
                if (_state.value.selectedTargetKey != targetKey) return@launch
                val college = _state.value.selectedCollegeName
                    .takeIf { name -> options.any { it.collegeName == name } }
                    ?: options.firstOrNull { it.collegeName.isNotBlank() }?.collegeName
                    .orEmpty()
                val major = _state.value.selectedMajorName
                    .takeIf { name -> options.any { it.collegeName == college && it.majorName == name } }
                    ?: options.firstOrNull { it.collegeName == college && it.majorName.isNotBlank() }?.majorName
                    .orEmpty()
                val gradeChoices = options
                    .filter { it.collegeName == college }
                    .filter { it.majorName == major }
                    .flatMap { it.availableGrades }
                    .distinct()
                    .sorted()
                val grade = _state.value.selectedGrade.takeIf { it in gradeChoices } ?: gradeChoices.firstOrNull() ?: 0
                _state.update {
                    it.copy(
                        forecastOptions = options,
                        selectedCollegeName = college,
                        selectedMajorName = major,
                        selectedGrade = grade,
                        forecastError = if (options.isEmpty()) PUBLISH_HINT else null,
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (_state.value.selectedTargetKey != targetKey) return@launch
                AppLog.warn("CampusSchedulesViewModel", "loadForecastOptions 执行失败", err)
                _state.update { it.copy(forecastOptions = emptyList(), forecastError = err.toUserMessage()) }
            }
        }
    }

    fun selectForecastCollege(college: String) {
        cancelForecastCompute()
        _state.update {
            it.copy(
                selectedCollegeName = college,
                selectedMajorName = "",
                forecastResult = null,
                forecastComputed = false,
                forecastLoading = false,
            )
        }
        val options = _state.value.forecastOptions
        val major = options.firstOrNull { it.collegeName == college && it.majorName.isNotBlank() }?.majorName.orEmpty()
        val grades = options
            .filter { it.collegeName == college && it.majorName == major }
            .flatMap { it.availableGrades }
            .distinct()
            .sorted()
        _state.update {
            it.copy(
                selectedMajorName = major,
                selectedGrade = grades.firstOrNull() ?: 0,
                forecastComputed = false,
            )
        }
    }

    fun selectForecastMajor(major: String) {
        cancelForecastCompute()
        val grades = _state.value.forecastOptions
            .filter { major.isBlank() || it.majorName == major }
            .filter { _state.value.selectedCollegeName.isBlank() || it.collegeName == _state.value.selectedCollegeName }
            .flatMap { it.availableGrades }
            .distinct()
            .sorted()
        _state.update {
            it.copy(
                selectedMajorName = major,
                selectedGrade = grades.firstOrNull() ?: 0,
                forecastResult = null,
                forecastComputed = false,
                forecastLoading = false,
            )
        }
    }

    fun selectForecastGrade(grade: Int) {
        cancelForecastCompute()
        _state.update {
            it.copy(
                selectedGrade = grade,
                forecastResult = null,
                forecastComputed = false,
                forecastLoading = false,
            )
        }
    }

    fun computeForecast() {
        forecastComputeJob?.cancel()
        val current = _state.value
        if (current.selectedMajorName.isBlank()) {
            _state.update { it.copy(forecastError = "请先选择专业") }
            return
        }
        if (current.selectedGrade <= 0) {
            _state.update { it.copy(forecastError = "请先选择自己的年级") }
            return
        }
        val targetKey = current.selectedTargetKey
        val college = current.selectedCollegeName.takeIf { it.isNotBlank() }
        val major = current.selectedMajorName
        val grade = current.selectedGrade
        forecastComputeJob = viewModelScope.launch {
            _state.update { it.copy(forecastLoading = true, forecastError = null) }
            try {
                val result = client.computeForecast(
                    majorName = major,
                    targetGrade = grade,
                    collegeName = college,
                    gradeDelta = current.selectedTarget?.defaultGradeDelta,
                    targetTermKey = targetKey.takeIf { it.isNotBlank() },
                    referenceTermKey = current.selectedTarget?.defaultReferenceTermKey?.takeIf { it.isNotBlank() },
                )
                if (!isCurrentForecastSelection(targetKey, college, major, grade)) return@launch
                _state.update {
                    it.copy(forecastResult = result, forecastLoading = false, forecastComputed = true)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Exception) {
                if (!isCurrentForecastSelection(targetKey, college, major, grade)) return@launch
                AppLog.warn("CampusSchedulesViewModel", "computeForecast 执行失败", err)
                _state.update {
                    it.copy(forecastLoading = false, forecastError = err.toUserMessage(), forecastResult = null)
                }
            }
        }
    }

    private fun isCurrentForecastSelection(
        targetKey: String,
        college: String?,
        major: String,
        grade: Int,
    ): Boolean {
        val state = _state.value
        return state.selectedTargetKey == targetKey &&
            state.selectedCollegeName.takeIf { it.isNotBlank() } == college &&
            state.selectedMajorName == major &&
            state.selectedGrade == grade
    }

    private fun cancelForecastCompute() {
        forecastComputeJob?.cancel()
        forecastComputeJob = null
    }

    override fun onCleared() {
        cancelTermScopedRequests()
        classKeywordJob?.cancel()
        roomKeywordJob?.cancel()
        termsJob?.cancel()
        refreshJob?.cancel()
        forecastTargetsJob?.cancel()
        forecastOptionsJob?.cancel()
        forecastComputeJob?.cancel()
        super.onCleared()
    }

    private fun Exception.toUserMessage(): String = when (this) {
        is CampusRemoteException -> message ?: DEFAULT_ERROR
        else -> message?.takeIf { it.isNotBlank() } ?: DEFAULT_ERROR
    }

    companion object {
        private const val KEYWORD_DEBOUNCE_MS = 350L
        private const val CLASS_SEARCH_LIMIT = 100
        private const val ROOM_SEARCH_LIMIT = 100
        private const val DEFAULT_ERROR = "校园课表数据加载失败，请稍后重试"

        /** 管理员未发布数据时的统一友好提示。 */
        const val PUBLISH_HINT = "校园课表数据由管理员在后台统一发布，当前暂未发布，请稍后刷新查看"
    }
}
