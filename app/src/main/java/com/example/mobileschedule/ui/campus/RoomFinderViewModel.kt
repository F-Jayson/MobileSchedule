package com.example.mobileschedule.ui.campus

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.campus.CampusCloudSyncResult
import com.example.mobileschedule.data.campus.CampusDiagnostics
import com.example.mobileschedule.data.campus.CampusQueryOutcome
import com.example.mobileschedule.data.campus.CampusQueryResult
import com.example.mobileschedule.data.campus.CampusRoomQuery
import com.example.mobileschedule.data.campus.CampusRoomQueryRules
import com.example.mobileschedule.data.campus.CampusSnapshot
import com.example.mobileschedule.data.campus.CampusSnapshotLoad
import com.example.mobileschedule.data.campus.CampusSnapshotStore
import com.example.mobileschedule.data.campus.CampusSnapshotSyncManager
import com.example.mobileschedule.data.campus.PersonalStudyGapRules
import com.example.mobileschedule.data.campus.RoomFinderOpening
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.SectionTime
import com.example.mobileschedule.data.model.TodaySchedule
import com.example.mobileschedule.data.repository.ScheduleRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import java.time.LocalTime
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

enum class RoomFinderStatus { Loading, Empty, Damaged, Ready }

data class RoomFinderUiState(
    val status: RoomFinderStatus = RoomFinderStatus.Loading,
    val snapshotLabel: String? = null,
    val digestPrefix: String? = null,
    val importedAt: String? = null,
    val prompt: String? = null,
    val scopeNote: String? = null,
    val syncMessage: String? = null,
    val syncing: Boolean = false,
    val campuses: List<String> = emptyList(),
    val buildings: List<String> = emptyList(),
    val categoryChoices: List<String> = emptyList(),
    val selectedCampus: String = "",
    val selectedBuilding: String = "",
    val selectedCategories: Set<String> = emptySet(),
    val week: String = "",
    val dayOfWeek: Int = 1,
    val sectionStart: String = "",
    val sectionEnd: String = "",
    val verifiedWeekLabel: String = "",
    val diagnostics: CampusDiagnostics? = null,
    val result: CampusQueryResult? = null,
    val sectionTimes: List<SectionTime> = emptyList(),
    val timesConfirmed: Boolean = false,
    val showDiagnostics: Boolean = false,
    val showOccupied: Boolean = false,
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class RoomFinderViewModel @Inject constructor(
    private val store: CampusSnapshotStore,
    private val syncManager: CampusSnapshotSyncManager,
    private val repository: ScheduleRepository,
    savedStateHandle: SavedStateHandle,
) : ViewModel() {
    private val requestedWeek = savedStateHandle.get<String>("week").orEmpty()
    private val requestedDay = savedStateHandle.get<String>("day")?.toIntOrNull()
    private val requestedSections = savedStateHandle.get<String>("sections").orEmpty()
        .split(',')
        .mapNotNull { it.toIntOrNull() }
        .distinct()
        .sorted()
    private val autoQuery = savedStateHandle.get<String>("auto") == "1"

    private var load: CampusSnapshotLoad = CampusSnapshotLoad.Empty
    private var schedule: TodaySchedule = TodaySchedule.NoActiveSemester
    private var overrides: List<ScheduleOverride> = emptyList()
    private var filters = Filters(
        week = requestedWeek,
        dayOfWeek = requestedDay ?: 1,
        sectionStart = requestedSections.minOrNull()?.toString().orEmpty(),
        sectionEnd = requestedSections.maxOrNull()?.toString().orEmpty(),
    )
    private var prompt: String? = null
    private var scopeNote: String? = null
    private var syncMessage: String? = null
    private var syncing = false
    private var result: CampusQueryResult? = null
    private var showDiagnostics = false
    private var showOccupied = false
    private var prefillApplied = false
    private var pendingAuto = false
    private var categoriesTouched = false
    private var campusTouched = false

    private val _state = MutableStateFlow(RoomFinderUiState())
    val state: StateFlow<RoomFinderUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            val today = LocalDate.now()
            val personal = repository.observeTodaySchedule(today, LocalTime.MIN).flatMapLatest { todayResult ->
                val current = (todayResult as? RepoResult.Ok)?.value ?: TodaySchedule.NoActiveSemester
                val semesterId = semesterId(current)
                val overrideFlow = if (semesterId == null) {
                    flowOf(emptyList())
                } else {
                    repository.observeOverridesForSemester(semesterId).map { overrideResult ->
                        (overrideResult as? RepoResult.Ok)?.value.orEmpty()
                    }
                }
                overrideFlow.map { current to it }
            }
            store.active.combineWith(personal) { snapshotLoad, personalState ->
                load = snapshotLoad
                schedule = personalState.first
                overrides = personalState.second
                if (!prefillApplied) applyPrefill(today)
                publish()
            }
        }
        // 进入页面即静默同步一次：联网且服务端有更新时自动拉取并刷新界面；
        // 离线且本地已有缓存则保持原样，不打断用户的离线查询体验。
        viewModelScope.launch {
            val hadSnapshot = store.active.value is CampusSnapshotLoad.Ready
            syncing = true
            publish()
            val syncResult = runCatching { syncManager.syncFromCloud(force = false) }
                .getOrElse { CampusCloudSyncResult.Failed(it.message ?: "校园数据同步失败") }
            syncing = false
            applySyncResult(syncResult, manual = false, hadSnapshot = hadSnapshot)
            publish()
        }
    }

    /** 手动触发云端同步；服务端未发布或网络异常时保留本地离线缓存。 */
    fun syncFromCloud(manual: Boolean = true) {
        viewModelScope.launch {
            val hadSnapshot = load is CampusSnapshotLoad.Ready
            syncing = true
            publish()
            val syncResult = runCatching { syncManager.syncFromCloud(force = manual) }
                .getOrElse { CampusCloudSyncResult.Failed(it.message ?: "校园数据同步失败") }
            syncing = false
            applySyncResult(syncResult, manual, hadSnapshot)
            publish()
        }
    }

    private fun applySyncResult(
        syncResult: CampusCloudSyncResult,
        manual: Boolean,
        hadSnapshot: Boolean,
    ) {
        val hasSnapshot = store.active.value is CampusSnapshotLoad.Ready
        when (syncResult) {
            is CampusCloudSyncResult.Updated -> {
                val base = if (syncResult.reused) {
                    "已是最新校园数据（${syncResult.snapshot.label}）"
                } else {
                    "已同步最新校园数据：${syncResult.snapshot.label}"
                }
                syncMessage = if (syncResult.digestRepaired) {
                    "$base；快照摘要已按内容重新校验"
                } else {
                    base
                }
                if (!hadSnapshot) {
                    load = store.active.value
                    prefillApplied = false
                    applyPrefill(LocalDate.now())
                }
                categoriesTouched = false
                campusTouched = false
                result = null
            }
            is CampusCloudSyncResult.AlreadyUpToDate -> {
                syncMessage = if (manual) "已是最新校园数据：${syncResult.label}" else null
            }
            CampusCloudSyncResult.NotPublished -> {
                syncMessage = when {
                    hasSnapshot && manual -> "管理员还没有发布新的校园数据，继续使用本地缓存"
                    hasSnapshot -> null
                    else -> "管理员还没有发布空教室数据，联网后点「同步校园数据」再试"
                }
            }
            is CampusCloudSyncResult.Failed -> {
                syncMessage = when {
                    hasSnapshot && manual -> "${syncResult.reason}，已继续使用本地离线缓存"
                    hasSnapshot -> null
                    else -> "暂时连不上校园数据服务，联网后点「同步校园数据」重试"
                }
            }
        }
    }

    fun selectCampus(campus: String) {
        campusTouched = true
        filters = filters.copy(campus = campus, building = "")
        result = null
        publish()
    }

    fun selectBuilding(building: String) {
        filters = filters.copy(building = building)
        result = null
        publish()
    }

    fun toggleCategory(category: String) {
        categoriesTouched = true
        val next = filters.categories.toMutableSet()
        if (!next.add(category)) next.remove(category)
        filters = filters.copy(categories = next)
        result = null
        publish()
    }

    fun updateWeek(value: String) {
        filters = filters.copy(week = value.filter(Char::isDigit).take(2))
        scopeNote = null
        result = null
        publish()
    }

    fun updateDay(day: Int) {
        filters = filters.copy(dayOfWeek = day)
        scopeNote = null
        result = null
        publish()
    }

    fun updateSectionStart(value: String) {
        filters = filters.copy(sectionStart = value.filter(Char::isDigit).take(2))
        scopeNote = null
        result = null
        publish()
    }

    fun updateSectionEnd(value: String) {
        filters = filters.copy(sectionEnd = value.filter(Char::isDigit).take(2))
        scopeNote = null
        result = null
        publish()
    }

    fun toggleDiagnostics() {
        showDiagnostics = !showDiagnostics
        publish()
    }

    fun toggleOccupied() {
        showOccupied = !showOccupied
        publish()
    }

    fun query() {
        val snapshot = (load as? CampusSnapshotLoad.Ready)?.snapshot
        if (snapshot == null) {
            prompt = if (load is CampusSnapshotLoad.Damaged) {
                "本地缓存已损坏，请点「同步校园数据」重新获取"
            } else {
                "还没有校园数据，请点「同步校园数据」获取"
            }
            result = null
            publish()
            return
        }
        applyQuery(snapshot)
        publish()
    }

    private fun applyPrefill(today: LocalDate) {
        prefillApplied = true
        val snapshot = (load as? CampusSnapshotLoad.Ready)?.snapshot
        val opening = PersonalStudyGapRules.opening(schedule, snapshot, today, requestedSections, overrides)
        when (opening) {
            is RoomFinderOpening.Manual -> {
                prompt = opening.reason
                scopeNote = opening.scopeNote
                val week = requestedWeek.ifBlank { opening.week?.toString().orEmpty() }
                val sections = opening.sections.ifEmpty { requestedSections }
                filters = filters.copy(
                    week = week.ifBlank { filters.week },
                    dayOfWeek = requestedDay ?: opening.dayOfWeek ?: filters.dayOfWeek,
                    sectionStart = sections.minOrNull()?.toString() ?: filters.sectionStart,
                    sectionEnd = sections.maxOrNull()?.toString() ?: filters.sectionEnd,
                )
            }
            is RoomFinderOpening.Auto -> {
                scopeNote = opening.scopeNote
                filters = filters.copy(
                    week = requestedWeek.ifBlank { opening.week.toString() },
                    dayOfWeek = requestedDay ?: opening.dayOfWeek,
                    sectionStart = opening.sections.min().toString(),
                    sectionEnd = opening.sections.max().toString(),
                )
                prompt = if (autoQuery) null else "条件已填好，确认后即可查询"
                pendingAuto = autoQuery
            }
        }
    }

    private fun applyQuery(snapshot: CampusSnapshot) {
        val week = filters.week.toIntOrNull()
        val start = filters.sectionStart.toIntOrNull()
        val end = filters.sectionEnd.toIntOrNull()
        if (week == null || start == null || end == null || end < start) {
            prompt = "请填写教学周和连续节次"
            result = null
            return
        }
        val outcome = CampusRoomQueryRules.query(
            snapshot,
            CampusRoomQuery(
                campus = filters.campus,
                building = filters.building.takeIf { it.isNotBlank() },
                categories = filters.categories,
                week = week,
                dayOfWeek = filters.dayOfWeek,
                sections = (start..end).toList(),
            ),
            scopeNote,
        )
        when (outcome) {
            is CampusQueryOutcome.Invalid -> {
                prompt = outcome.message
                result = null
            }
            is CampusQueryOutcome.Ready -> {
                prompt = null
                result = outcome.result
                if (filters.campus.isNotBlank()) store.rememberCampus(filters.campus)
            }
        }
    }

    private fun publish() {
        val snapshot = (load as? CampusSnapshotLoad.Ready)?.snapshot
        ensureDefaults(snapshot)
        if (pendingAuto) {
            pendingAuto = false
            if (filters.campus.isBlank()) prompt = "请选择校区"
            else if (snapshot != null) applyQuery(snapshot)
        }
        val config = (schedule as? TodaySchedule.Ready)?.semester?.config
        val timesConfirmed = config != null && config.sectionTimes.size == config.totalSections && config.sectionTimes.isNotEmpty()
        val campuses = snapshot?.rooms?.map { it.campus }?.filter { it.isNotBlank() }?.distinct()?.sorted().orEmpty()
        val buildings = snapshot?.rooms?.asSequence()
            ?.filter { filters.campus.isBlank() || it.campus == filters.campus }
            ?.map { it.building }
            ?.filter { it.isNotBlank() }
            ?.distinct()
            ?.sorted()
            ?.toList()
            .orEmpty()
        val categories = snapshot?.rooms?.map { it.category }?.filter { it.isNotBlank() }?.distinct()?.sorted().orEmpty()
        _state.value = RoomFinderUiState(
            status = when (load) {
                CampusSnapshotLoad.Empty -> RoomFinderStatus.Empty
                is CampusSnapshotLoad.Damaged -> RoomFinderStatus.Damaged
                is CampusSnapshotLoad.Ready -> RoomFinderStatus.Ready
            },
            snapshotLabel = snapshot?.label,
            digestPrefix = snapshot?.digestPrefix,
            importedAt = (load as? CampusSnapshotLoad.Ready)?.importedAt,
            prompt = prompt,
            scopeNote = scopeNote,
            syncMessage = syncMessage,
            syncing = syncing,
            campuses = campuses,
            buildings = buildings,
            categoryChoices = categories,
            selectedCampus = filters.campus,
            selectedBuilding = filters.building,
            selectedCategories = filters.categories,
            week = filters.week,
            dayOfWeek = filters.dayOfWeek,
            sectionStart = filters.sectionStart,
            sectionEnd = filters.sectionEnd,
            verifiedWeekLabel = snapshot?.verifiedWeeks?.sorted()?.let(::formatWeeks).orEmpty(),
            diagnostics = snapshot?.diagnostics,
            result = result,
            sectionTimes = if (timesConfirmed) config.sectionTimes else emptyList(),
            timesConfirmed = timesConfirmed,
            showDiagnostics = showDiagnostics,
            showOccupied = showOccupied,
        )
    }

    private fun ensureDefaults(snapshot: CampusSnapshot?) {
        if (snapshot == null) return
        if (!campusTouched && filters.campus.isBlank()) {
            val campuses = snapshot.rooms.map { it.campus }.filter { it.isNotBlank() }.distinct()
            val remembered = store.lastCampus()?.takeIf { it in campuses }
            filters = filters.copy(campus = remembered ?: campuses.singleOrNull().orEmpty())
        }
        if (!categoriesTouched && filters.categories.isEmpty()) {
            val available = snapshot.rooms.map { it.category }.filter { it.isNotBlank() }.toSet()
            val defaults = CampusRoomQueryRules.DEFAULT_CATEGORIES.filter { it in available }.toSet()
            filters = filters.copy(categories = defaults.ifEmpty { available })
        }
    }

    private fun semesterId(schedule: TodaySchedule): Long? = when (schedule) {
        is TodaySchedule.Ready -> schedule.semester.id
        is TodaySchedule.ConfigRequired -> schedule.semester.id
        is TodaySchedule.BeforeSemester -> schedule.semester.id
        is TodaySchedule.AfterSemester -> schedule.semester.id
        TodaySchedule.NoActiveSemester -> null
    }

    private fun formatWeeks(weeks: List<Int>): String {
        if (weeks.isEmpty()) return "已核定周次尚未确定"
        return "已核定周次第 ${weeks.first()}–${weeks.last()} 周"
    }

    private data class Filters(
        val campus: String = "",
        val building: String = "",
        val categories: Set<String> = emptySet(),
        val week: String = "",
        val dayOfWeek: Int = 1,
        val sectionStart: String = "",
        val sectionEnd: String = "",
    )
}

private suspend fun <A, B> kotlinx.coroutines.flow.Flow<A>.combineWith(
    other: kotlinx.coroutines.flow.Flow<B>,
    block: suspend (A, B) -> Unit,
) {
    kotlinx.coroutines.flow.combine(this, other) { a, b -> a to b }.collect { (a, b) -> block(a, b) }
}
