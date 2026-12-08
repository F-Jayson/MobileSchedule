package com.example.mobileschedule.ui.importentry

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.cloud.CloudAccountClient
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import com.example.mobileschedule.data.cloud.RedeemedScheduleShareCourse
import com.example.mobileschedule.data.cloud.RedeemedScheduleShareResult
import com.example.mobileschedule.data.cloud.RedeemedSectionTime
import com.example.mobileschedule.data.model.ArrangementBackupItem
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.model.SectionTime
import com.example.mobileschedule.data.model.SemesterImportPreview
import com.example.mobileschedule.data.repository.ScheduleManagementService
import com.example.mobileschedule.data.repository.ScheduleRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeParseException
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** 课表分享码导入方式。 */
enum class ShareCodeImportMode {
    /** 用分享的课表替换当前学期（同名学期覆盖，否则新建学期）。 */
    REPLACE,

    /** 保留当前学期课程，把分享课程追加进去。 */
    APPEND,
}

sealed interface ShareCodeImportState {
    data object Idle : ShareCodeImportState
    data object Loading : ShareCodeImportState
    data class Preview(val share: RedeemedScheduleShareResult) : ShareCodeImportState
    data class Importing(val share: RedeemedScheduleShareResult) : ShareCodeImportState
    data class Done(
        val share: RedeemedScheduleShareResult,
        val semesterName: String,
        val insertedCount: Int,
        val skippedCount: Int,
        val createdSemester: Boolean,
    ) : ShareCodeImportState
    data class Error(val message: String) : ShareCodeImportState
}

/**
 * 课表分享码导入 ViewModel。
 *
 * 兑换（预览）完全免登录：只要本机可访问云端节点，未登录用户也能导入同学分享的课表。
 * 若本地尚无活跃学期，会自动按分享快照的学期元数据创建并激活新学期再写入课程。
 */
@HiltViewModel
class ShareCodeImportViewModel @Inject constructor(
    private val repository: ScheduleRepository,
    private val management: ScheduleManagementService,
    private val cloudAccountClient: CloudAccountClient,
    private val cloudAccountStore: CloudAccountStore,
) : ViewModel() {

    private val mutableState = MutableStateFlow<ShareCodeImportState>(ShareCodeImportState.Idle)
    val state: StateFlow<ShareCodeImportState> = mutableState.asStateFlow()

    private val mutableMode = MutableStateFlow(ShareCodeImportMode.REPLACE)
    val mode: StateFlow<ShareCodeImportMode> = mutableMode.asStateFlow()

    fun setMode(value: ShareCodeImportMode) {
        mutableMode.value = value
    }

    fun reset() {
        mutableState.value = ShareCodeImportState.Idle
    }

    /** 归一化用户输入：容忍小写、空格与缺失的连字符。 */
    fun normalizeCode(raw: String): String {
        val body = codeBody(raw) ?: return raw.trim()
        return "SC-${body.substring(0, 4)}-${body.substring(4, 8)}-${body.substring(8, 12)}"
    }

    fun isCodeShapeValid(raw: String): Boolean = codeBody(raw) != null

    private fun codeBody(raw: String): String? {
        val cleaned = raw.trim().uppercase().filter { it.isLetterOrDigit() }
        val body = if (cleaned.startsWith("SC")) cleaned.removePrefix("SC") else cleaned
        if (body.length != 12) return null
        if (!body.all { it in '2'..'9' || it in 'A'..'Z' }) return null
        return body
    }

    /** 兑换分享码并展示课表预览（无需登录）。 */
    fun fetchPreview(rawCode: String) {
        if (mutableState.value is ShareCodeImportState.Loading) return
        if (!isCodeShapeValid(rawCode)) {
            mutableState.value = ShareCodeImportState.Error("分享码格式为 SC-XXXX-XXXX-XXXX，请检查后重试。")
            return
        }
        val code = normalizeCode(rawCode)
        mutableState.value = ShareCodeImportState.Loading
        viewModelScope.launch {
            val origin = cloudAccountStore.getConfig().normalizedOrigin
                .ifBlank { CloudAccountConfig.DEFAULT_SERVER_ORIGIN }
            runCatching { cloudAccountClient.redeemScheduleShareCode(origin, code) }
                .onSuccess { share -> mutableState.value = ShareCodeImportState.Preview(share) }
                .onFailure { error ->
                    mutableState.value = ShareCodeImportState.Error(
                        error.message ?: "无法获取该分享码对应的课表，请稍后重试。",
                    )
                }
        }
    }

    /** 把预览到的分享课表写入本地（替换导入 / 追加到当前学期）。 */
    fun importShare(share: RedeemedScheduleShareResult, importMode: ShareCodeImportMode) {
        if (mutableState.value is ShareCodeImportState.Importing) return
        mutableState.value = ShareCodeImportState.Importing(share)
        viewModelScope.launch {
            val preview = runCatching { share.toImportPreview(management) }.getOrElse { error ->
                mutableState.value = ShareCodeImportState.Error(
                    error.message ?: "分享课表数据不完整，无法导入。",
                )
                return@launch
            }
            when (importMode) {
                ShareCodeImportMode.REPLACE -> applyReplace(share, preview)
                ShareCodeImportMode.APPEND -> applyAppend(share, preview)
            }
        }
    }

    private suspend fun applyReplace(share: RedeemedScheduleShareResult, preview: SemesterImportPreview) {
        val overwrite = preview.existingSemesterId != null
        management.commitImport(preview, overwriteExisting = overwrite)
            .onSuccess { semesterId ->
                runCatching { repository.setActiveSemester(semesterId) }
                mutableState.value = ShareCodeImportState.Done(
                    share = share,
                    semesterName = preview.displayName,
                    insertedCount = preview.arrangementCount,
                    skippedCount = 0,
                    createdSemester = !overwrite,
                )
            }
            .onFailure { error ->
                mutableState.value = ShareCodeImportState.Error(
                    error.message ?: "写入分享课表失败，请重试。",
                )
            }
    }

    private suspend fun applyAppend(share: RedeemedScheduleShareResult, preview: SemesterImportPreview) {
        management.appendSharedSchedule(preview)
            .onSuccess { appended ->
                val semesterName = if (appended.createdSemester) {
                    preview.displayName
                } else {
                    currentActiveSemesterName() ?: preview.displayName
                }
                mutableState.value = ShareCodeImportState.Done(
                    share = share,
                    semesterName = semesterName,
                    insertedCount = appended.insertedCount,
                    skippedCount = appended.skippedCount,
                    createdSemester = appended.createdSemester,
                )
            }
            .onFailure { error ->
                mutableState.value = ShareCodeImportState.Error(
                    error.message ?: "追加分享课表失败，请重试。",
                )
            }
    }

    private suspend fun currentActiveSemesterName(): String? = runCatching {
        val result = repository.observeActiveSemester().first()
        (result as? RepoResult.Ok)?.value?.displayName
    }.getOrNull()

    /** 便于 UI 复用的课程摘要文案。 */
    fun courseSummaryText(course: RedeemedScheduleShareCourse): String {
        val sectionText = if (course.startSection == course.endSection) {
            "第${course.startSection}节"
        } else {
            "第${course.startSection}-${course.endSection}节"
        }
        val dayText = when (course.dayOfWeek) {
            1 -> "周一"
            2 -> "周二"
            3 -> "周三"
            4 -> "周四"
            5 -> "周五"
            6 -> "周六"
            else -> "周日"
        }
        val place = course.location?.takeIf { it.isNotBlank() }
        return listOfNotNull(dayText, sectionText, place).joinToString(" · ")
    }
}

/**
 * 把云端分享快照转换为可本地导入的 [SemesterImportPreview]。
 * 节次时间缺失时按固定步长兜底生成，保证学期配置合法。
 */
internal suspend fun RedeemedScheduleShareResult.toImportPreview(
    management: ScheduleManagementService,
): SemesterImportPreview {
    val monday = try {
        LocalDate.parse(firstWeekMonday)
    } catch (_: DateTimeParseException) {
        throw IllegalArgumentException("分享课表的开学日期无效，无法导入。")
    }
    val safeTotalWeeks = totalWeeks.coerceIn(1, 60)
    val safeTotalSections = totalSections.coerceIn(1, 20)
    val times = buildShareSectionTimes(sectionTimes, safeTotalSections)
    val arrangements = courses.map { course ->
        ArrangementBackupItem(
            name = course.name,
            teacher = course.teacher,
            location = course.location,
            dayOfWeek = course.dayOfWeek,
            startSection = course.startSection.coerceIn(1, safeTotalSections),
            endSection = course.endSection.coerceIn(course.startSection.coerceIn(1, safeTotalSections), safeTotalSections),
            weeks = course.weeks.filter { it in 1..safeTotalWeeks }.toSet(),
        )
    }.filter { it.weeks.isNotEmpty() && it.endSection >= it.startSection }
    if (arrangements.isEmpty()) {
        throw IllegalArgumentException("分享课表中的课程不在有效周次范围内，无法导入。")
    }
    val displayName = semesterName.ifBlank { "分享课表" }
    val existingId = management.findSemesterIdByDisplayName(displayName)
    return SemesterImportPreview(
        displayName = displayName,
        firstWeekMonday = monday,
        totalWeeks = safeTotalWeeks,
        totalSections = safeTotalSections,
        sectionTimes = times,
        arrangementCount = arrangements.size,
        existingSemesterId = existingId,
        existingSemesterName = if (existingId != null) displayName else null,
        arrangements = arrangements,
    )
}

/** 分享快照节次时间可能不全，缺失时按 50 分钟间隔兜底补齐。 */
internal fun buildShareSectionTimes(raw: List<RedeemedSectionTime>, totalSections: Int): List<SectionTime> {
    val bySection = raw
        .filter { it.section in 1..totalSections }
        .mapNotNull { slot ->
            val start = parseHm(slot.start) ?: return@mapNotNull null
            val end = parseHm(slot.end) ?: return@mapNotNull null
            if (!start.isBefore(end)) return@mapNotNull null
            slot.section to SectionTime(slot.section, start, end)
        }
        .toMap()
    return (1..totalSections).map { section ->
        bySection[section] ?: run {
            val baseStart = LocalTime.of(8, 0).plusMinutes(((section - 1) * 50).toLong())
            SectionTime(section, baseStart, baseStart.plusMinutes(45))
        }
    }
}

private fun parseHm(raw: String): LocalTime? {
    val parts = raw.trim().split(":")
    if (parts.size != 2) return null
    val hour = parts[0].toIntOrNull()?.takeIf { it in 0..23 } ?: return null
    val minute = parts[1].toIntOrNull()?.takeIf { it in 0..59 } ?: return null
    return LocalTime.of(hour, minute)
}
