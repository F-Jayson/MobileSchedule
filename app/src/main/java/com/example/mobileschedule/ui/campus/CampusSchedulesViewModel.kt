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

    private var classSearchJob: Job? = null
    private var roomSearchJob: Job? = null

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

    fun refresh() {
        val termKey = _state.value.selectedTermKey
        loadTerms()
        loadForecastTargets()
        if (termKey.isNotBlank()) {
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
        _state.update {
            it.copy(
                selectedTermKey = termKey,
                selectedClass = null,
                classSchedule = null,
                classScheduleError = null,
                selectedWeek = null,
                selectedRoom = null,
                roomDetail = null,
                roomDetailError = null,
                roomWeek = null,
                forecastResult = null,
                forecastComputed = false,
            )
        }
        val term = _state.value.terms.firstOrNull { it.termKey == termKey }
        _state.update {
            it.copy(
                colleges = term?.colleges.orEmpty(),
                grades = term?.grades.orEmpty(),
                selectedCollege = "",
                selectedGradeFilter = "",
                classes = emptyList(),
                roomOverview = null,
                rooms = emptyList(),
                selectedCampus = "",
                selectedBuilding = "",
            )
        }
        when (_state.value.tab) {
            CampusSchedulesTab.SCHOOL -> searchClasses()
            CampusSchedulesTab.ROOM -> {
                loadRoomOverview()
                searchRooms()
            }
            CampusSchedulesTab.FORECAST -> loadForecastOptions()
        }
    }

    private fun loadTerms() {
        viewModelScope.launch {
            _state.update { it.copy(termsLoading = true, termsError = null) }
            try {
                val catalog: CampusTermCatalog = client.fetchTerms()
                val previous = _state.value.selectedTermKey
                val nextTermKey = catalog.terms
                    .firstOrNull { it.termKey == previous }
                    ?.termKey
                    ?: catalog.defaultTermKey
                    .orEmpty()
                val term = catalog.terms.firstOrNull { it.termKey == nextTermKey }
                _state.update {
                    it.copy(
                        terms = catalog.terms,
                        selectedTermKey = nextTermKey,
                        termsLoading = false,
                        termsError = null,
                        notPublished = catalog.terms.isEmpty(),
                        colleges = term?.colleges.orEmpty(),
                        grades = term?.grades.orEmpty(),
                    )
                }
                if (catalog.terms.isNotEmpty() && previous.isBlank()) {
                    searchClasses()
                }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "loadTerms 执行失败", err)
                _state.update {
                    it.copy(
                        termsLoading = false,
                        termsError = err.toUserMessage(),
                        notPublished = it.terms.isEmpty(),
                    )
                }
            }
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
        classSearchJob?.cancel()
        classSearchJob = viewModelScope.launch {
            delay(KEYWORD_DEBOUNCE_MS)
            searchClasses()
        }
    }

    fun searchClasses() {
        val current = _state.value
        if (current.selectedTermKey.isBlank()) return
        viewModelScope.launch {
            _state.update { it.copy(classesLoading = true, classesError = null) }
            try {
                val items = client.searchClasses(
                    termKey = current.selectedTermKey,
                    college = current.selectedCollege.takeIf { it.isNotBlank() },
                    grade = current.selectedGradeFilter.takeIf { it.isNotBlank() },
                    keyword = current.classKeyword.takeIf { it.isNotBlank() },
                    onlyWithCourses = true,
                    limit = CLASS_SEARCH_LIMIT,
                )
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
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "searchClasses 执行失败", err)
                _state.update {
                    it.copy(classesLoading = false, classesError = err.toUserMessage(), classes = emptyList())
                }
            }
        }
    }

    fun openClass(item: CampusClassArchiveItem) {
        _state.update {
            it.copy(
                selectedClass = item,
                classSchedule = null,
                classScheduleError = null,
                classScheduleLoading = true,
                selectedWeek = null,
            )
        }
        viewModelScope.launch {
            try {
                val schedule = client.fetchSchoolSchedule(
                    classKey = item.key.ifBlank { item.classId },
                    termKey = _state.value.selectedTermKey.takeIf { it.isNotBlank() },
                )
                _state.update { it.copy(classSchedule = schedule, classScheduleLoading = false) }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "openClass 执行失败", err)
                _state.update {
                    it.copy(classScheduleLoading = false, classScheduleError = err.toUserMessage())
                }
            }
        }
    }

    fun closeClass() {
        _state.update {
            it.copy(selectedClass = null, classSchedule = null, classScheduleError = null, selectedWeek = null)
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
        roomSearchJob?.cancel()
        roomSearchJob = viewModelScope.launch {
            delay(KEYWORD_DEBOUNCE_MS)
            searchRooms()
        }
    }

    fun searchRooms() {
        val current = _state.value
        viewModelScope.launch {
            _state.update { it.copy(roomsLoading = true, roomsError = null) }
            try {
                val rooms = client.searchRooms(
                    termKey = current.selectedTermKey.takeIf { it.isNotBlank() },
                    campus = current.selectedCampus.takeIf { it.isNotBlank() },
                    building = current.selectedBuilding.takeIf { it.isNotBlank() },
                    keyword = current.roomKeyword.takeIf { it.isNotBlank() },
                    limit = ROOM_SEARCH_LIMIT,
                )
                _state.update { it.copy(rooms = rooms, roomsLoading = false, roomsError = null) }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "searchRooms 执行失败", err)
                _state.update {
                    it.copy(roomsLoading = false, roomsError = err.toUserMessage(), rooms = emptyList())
                }
            }
        }
    }

    fun loadRoomOverview() {
        viewModelScope.launch {
            try {
                val overview = client.fetchRoomOverview(
                    termKey = _state.value.selectedTermKey.takeIf { it.isNotBlank() },
                )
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
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "loadRoomOverview 执行失败", err)
                _state.update { it.copy(roomOverview = null, roomsError = err.toUserMessage()) }
            }
        }
    }

    fun openRoom(room: CampusRoomSummary) {
        _state.update {
            it.copy(
                selectedRoom = room,
                roomDetail = null,
                roomDetailError = null,
                roomDetailLoading = true,
                roomWeek = null,
            )
        }
        viewModelScope.launch {
            try {
                val detail = client.fetchRoomDetail(
                    roomName = room.roomName,
                    termKey = _state.value.selectedTermKey.takeIf { it.isNotBlank() },
                )
                _state.update { it.copy(roomDetail = detail, roomDetailLoading = false) }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "openRoom 执行失败", err)
                _state.update { it.copy(roomDetailLoading = false, roomDetailError = err.toUserMessage()) }
            }
        }
    }

    fun closeRoom() {
        _state.update { it.copy(selectedRoom = null, roomDetail = null, roomDetailError = null, roomWeek = null) }
    }

    fun selectRoomWeek(week: Int?) {
        _state.update { it.copy(roomWeek = week) }
    }

    // ---------------------------------------------------------------- 前瞻课表

    private fun loadForecastTargets() {
        viewModelScope.launch {
            try {
                val targets = client.fetchForecastTargets()
                val previous = _state.value.selectedTargetKey
                val next = targets.firstOrNull { it.targetTermKey == previous } ?: targets.firstOrNull()
                _state.update {
                    it.copy(
                        forecastTargets = targets,
                        selectedTargetKey = next?.targetTermKey.orEmpty(),
                        forecastError = null,
                    )
                }
                if (next != null && _state.value.tab == CampusSchedulesTab.FORECAST) {
                    loadForecastOptions()
                }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "loadForecastTargets 执行失败", err)
                _state.update { it.copy(forecastTargets = emptyList(), forecastError = err.toUserMessage()) }
            }
        }
    }

    fun selectForecastTarget(targetTermKey: String) {
        if (targetTermKey == _state.value.selectedTargetKey) return
        _state.update {
            it.copy(
                selectedTargetKey = targetTermKey,
                forecastResult = null,
                forecastComputed = false,
                forecastError = null,
                forecastOptions = emptyList(),
            )
        }
        loadForecastOptions()
    }

    fun loadForecastOptions() {
        val targetKey = _state.value.selectedTargetKey
        if (targetKey.isBlank()) return
        viewModelScope.launch {
            try {
                val options = client.fetchForecastOptions(targetKey)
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
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "loadForecastOptions 执行失败", err)
                _state.update { it.copy(forecastOptions = emptyList(), forecastError = err.toUserMessage()) }
            }
        }
    }

    fun selectForecastCollege(college: String) {
        _state.update { it.copy(selectedCollegeName = college, selectedMajorName = "", forecastResult = null) }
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
            )
        }
    }

    fun selectForecastGrade(grade: Int) {
        _state.update { it.copy(selectedGrade = grade, forecastResult = null, forecastComputed = false) }
    }

    fun computeForecast() {
        val current = _state.value
        if (current.selectedMajorName.isBlank()) {
            _state.update { it.copy(forecastError = "请先选择专业") }
            return
        }
        if (current.selectedGrade <= 0) {
            _state.update { it.copy(forecastError = "请先选择自己的年级") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(forecastLoading = true, forecastError = null) }
            try {
                val result = client.computeForecast(
                    majorName = current.selectedMajorName,
                    targetGrade = current.selectedGrade,
                    collegeName = current.selectedCollegeName.takeIf { it.isNotBlank() },
                    gradeDelta = current.selectedTarget?.defaultGradeDelta,
                    targetTermKey = current.selectedTargetKey.takeIf { it.isNotBlank() },
                    referenceTermKey = current.selectedTarget?.defaultReferenceTermKey?.takeIf { it.isNotBlank() },
                )
                _state.update {
                    it.copy(forecastResult = result, forecastLoading = false, forecastComputed = true)
                }
            } catch (err: Exception) {
                AppLog.warn("CampusSchedulesViewModel", "computeForecast 执行失败", err)
                _state.update {
                    it.copy(forecastLoading = false, forecastError = err.toUserMessage(), forecastResult = null)
                }
            }
        }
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
