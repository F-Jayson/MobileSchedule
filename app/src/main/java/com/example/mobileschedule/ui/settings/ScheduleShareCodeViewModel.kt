package com.example.mobileschedule.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.cloud.CloudAccountClient
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import com.example.mobileschedule.data.cloud.CreatedScheduleShareResult
import com.example.mobileschedule.data.cloud.ScheduleShareSummaryItem
import com.example.mobileschedule.data.local.AppDatabase
import com.example.mobileschedule.data.repository.ScheduleRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import java.time.LocalTime
import javax.inject.Inject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** 分享码有效期预设（分钟），与服务端 15..10080 校验区间一致。 */
enum class ShareCodeTtlOption(val minutes: Int, val title: String) {
    MIN15(15, "15 分钟"),
    HOUR1(60, "1 小时"),
    HOUR24(1440, "24 小时"),
    DAY7(10080, "7 天"),
}

/** 分享码使用次数上限预设。 */
enum class ShareCodeMaxUsesOption(val maxUses: Int?, val title: String) {
    UNLIMITED(null, "不限次数"),
    ONCE(1, "仅 1 次"),
    FIVE(5, "5 次"),
    TWENTY(20, "20 次"),
}

data class ScheduleShareCodeUiState(
    val isLoggedIn: Boolean = false,
    val loading: Boolean = false,
    val creating: Boolean = false,
    val error: String? = null,
    val created: CreatedScheduleShareResult? = null,
    val shares: List<ScheduleShareSummaryItem> = emptyList(),
    val semesterName: String? = null,
)

/**
 * 已登录用户生成 / 管理自己的课表分享码。
 *
 * 打包内容只包含分享课表所需的学期元数据与课程安排，不含待办、备注或账号令牌。
 * 课程直接取本地当前活跃学期的真实数据，随请求体上传（Android 通道）。
 */
@HiltViewModel
class ScheduleShareCodeViewModel @Inject constructor(
    private val database: AppDatabase,
    private val repository: ScheduleRepository,
    private val cloudAccountClient: CloudAccountClient,
    private val cloudAccountStore: CloudAccountStore,
) : ViewModel() {

    private val mutableState = MutableStateFlow(ScheduleShareCodeUiState())
    val state: StateFlow<ScheduleShareCodeUiState> = mutableState.asStateFlow()

    private val mutableTtl = MutableStateFlow(ShareCodeTtlOption.HOUR24)
    val ttl: StateFlow<ShareCodeTtlOption> = mutableTtl.asStateFlow()

    private val mutableMaxUses = MutableStateFlow(ShareCodeMaxUsesOption.FIVE)
    val maxUses: StateFlow<ShareCodeMaxUsesOption> = mutableMaxUses.asStateFlow()

    init {
        val config = cloudAccountStore.getConfig()
        mutableState.update { it.copy(isLoggedIn = config.isLoggedIn) }
    }

    fun setTtl(option: ShareCodeTtlOption) {
        mutableTtl.value = option
    }

    fun setMaxUses(option: ShareCodeMaxUsesOption) {
        mutableMaxUses.value = option
    }

    /** 刷新登录态、列表与本地活跃学期名。 */
    fun refresh() {
        val config = cloudAccountStore.getConfig()
        val loggedIn = config.isLoggedIn
        mutableState.update { it.copy(isLoggedIn = loggedIn) }
        viewModelScope.launch {
            // 本地活跃学期名仅用于提示，读取失败不影响主流程
            val localName = runCatching { localActiveSemesterName() }.getOrNull()
            if (localName != null) {
                mutableState.update { it.copy(semesterName = localName) }
            }
            if (!loggedIn) return@launch
            mutableState.update { it.copy(loading = true, error = null) }
            runCatching {
                cloudAccountClient.listScheduleShareCodes(config.normalizedOrigin, config.sessionToken)
            }.onSuccess { shares ->
                mutableState.update { it.copy(loading = false, shares = shares) }
            }.onFailure { error ->
                mutableState.update {
                    it.copy(
                        loading = false,
                        error = error.message ?: "读取分享码列表失败，请稍后重试。",
                    )
                }
            }
        }
    }

    /** 生成分享码：读取本地活跃学期真实课程并打包上传。 */
    fun createShare(label: String) {
        if (mutableState.value.creating) return
        val config = cloudAccountStore.getConfig()
        if (!config.isLoggedIn) {
            mutableState.update {
                it.copy(error = "生成分享码需要先登录统一账号（导入他人课表无需登录）。")
            }
            return
        }
        mutableState.update { it.copy(creating = true, error = null) }
        viewModelScope.launch {
            runCatching {
                val semesterName = localActiveSemesterName()
                val snapshot = buildLocalSnapshot()
                semesterName to cloudAccountClient.createScheduleShareCode(
                    rawOrigin = config.normalizedOrigin,
                    token = config.sessionToken,
                    label = label.trim().takeIf { it.isNotBlank() } ?: semesterName,
                    ttlMinutes = mutableTtl.value.minutes,
                    maxUses = mutableMaxUses.value.maxUses,
                    snapshotJson = snapshot,
                )
            }.onSuccess { (semesterName, created) ->
                mutableState.update {
                    it.copy(
                        creating = false,
                        created = created,
                        semesterName = semesterName,
                        error = null,
                    )
                }
                refresh()
            }.onFailure { error ->
                mutableState.update {
                    it.copy(
                        creating = false,
                        error = error.message ?: "生成分享码失败，请稍后重试。",
                    )
                }
            }
        }
    }

    fun revoke(shareId: Long) {
        val config = cloudAccountStore.getConfig()
        if (!config.isLoggedIn) return
        viewModelScope.launch {
            runCatching {
                cloudAccountClient.revokeScheduleShareCode(
                    config.normalizedOrigin,
                    config.sessionToken,
                    shareId,
                )
            }.onSuccess {
                mutableState.update { state ->
                    state.copy(
                        shares = state.shares.map { item ->
                            if (item.id == shareId) item.copy(revoked = true) else item
                        },
                        error = null,
                    )
                }
            }.onFailure { error ->
                mutableState.update {
                    it.copy(error = error.message ?: "作废分享码失败，请稍后重试。")
                }
            }
        }
    }

    fun dismissCreated() {
        mutableState.update { it.copy(created = null) }
    }

    private suspend fun localActiveSemesterName(): String = withContext(Dispatchers.IO) {
        val dao = database.semesterDao()
        val activeId = dao.getActiveSemesterId()
            ?: throw IllegalStateException("本地还没有活跃学期，请先导入或创建学期后再分享。")
        val semester = dao.getSemester(activeId)
            ?: throw IllegalStateException("本地活跃学期已失效，请重新选择学期。")
        semester.semester.displayName
    }

    /** 打包当前活跃学期快照：只含学期元数据与课程安排。 */
    private suspend fun buildLocalSnapshot(): JsonObject = withContext(Dispatchers.IO) {
        val semesterDao = database.semesterDao()
        val courseDao = database.courseDao()
        val activeId = semesterDao.getActiveSemesterId()
            ?: throw IllegalStateException("本地还没有活跃学期，请先导入或创建学期后再分享。")
        val semester = semesterDao.getSemester(activeId)
            ?: throw IllegalStateException("本地活跃学期已失效，请重新选择学期。")
        val config = semester.config
            ?: throw IllegalStateException("当前学期还没有周次与节次配置，无法生成分享码。")
        val courses = courseDao.getSemesterCourses(activeId)
        if (courses.isEmpty()) {
            throw IllegalStateException("当前学期暂无课程，无法生成分享码。")
        }
        buildJsonObject {
            put("semesterName", semester.semester.displayName)
            put("firstWeekMonday", LocalDate.ofEpochDay(config.firstWeekMonday).toString())
            put("totalWeeks", config.totalWeeks)
            put("totalSections", config.totalSections)
            putJsonArray("sectionTimes") {
                semester.sectionTimes.sortedBy { it.section }.forEach { slot ->
                    addJsonObject {
                        put("section", slot.section)
                        put("start", LocalTime.ofSecondOfDay(slot.startMinute * 60L).toHm())
                        put("end", LocalTime.ofSecondOfDay(slot.endMinute * 60L).toHm())
                    }
                }
            }
            putJsonArray("courses") {
                courses.forEach { cw ->
                    val course = cw.course
                    addJsonObject {
                        put("name", course.name)
                        put("teacher", course.teacher?.let(::JsonPrimitive) ?: JsonNull)
                        put("location", course.location?.let(::JsonPrimitive) ?: JsonNull)
                        put("dayOfWeek", course.dayOfWeek)
                        put("startSection", course.startSection)
                        put("endSection", course.endSection)
                        putJsonArray("weeks") {
                            cw.weeks.map { it.week }.distinct().sorted().forEach { add(it) }
                        }
                    }
                }
            }
        }
    }

    private fun LocalTime.toHm(): String = "%02d:%02d".format(hour, minute)

    companion object {
        /** 服务端常量别名，供 UI 提示使用。 */
        const val DEFAULT_TTL_MINUTES = 1440
        val DEFAULT_ORIGIN: String = CloudAccountConfig.DEFAULT_SERVER_ORIGIN
    }
}
