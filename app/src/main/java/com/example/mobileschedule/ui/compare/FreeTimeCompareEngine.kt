package com.example.mobileschedule.ui.compare

import com.example.mobileschedule.data.model.CourseArrangement
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

data class PeerSchedule(
    val id: String,
    val ownerName: String,
    val arrangements: List<PeerSlot>,
)

data class PeerSlot(
    val courseName: String,
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
    val weeks: Set<Int>,
)

enum class SlotOccupancyStatus {
    ALL_FREE,
    PARTIAL_BUSY,
    ALL_BUSY,
}

data class CompareCellState(
    val dayOfWeek: Int,
    val section: Int,
    val busyOwners: List<String>,
    val totalParticipants: Int,
) {
    val status: SlotOccupancyStatus
        get() = when {
            busyOwners.isEmpty() -> SlotOccupancyStatus.ALL_FREE
            busyOwners.size >= totalParticipants -> SlotOccupancyStatus.ALL_BUSY
            else -> SlotOccupancyStatus.PARTIAL_BUSY
        }
}

data class CommonFreeWindow(
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
) {
    val span: Int get() = endSection - startSection + 1
}

object FreeTimeCompareEngine {

    fun fromSelfArrangements(
        ownerName: String,
        arrangements: List<CourseArrangement>,
    ): PeerSchedule = PeerSchedule(
        id = "self",
        ownerName = ownerName,
        arrangements = arrangements.map {
            PeerSlot(it.name, it.dayOfWeek, it.startSection, it.endSection, it.weeks)
        },
    )

    /** Parses a standard MobileSchedule semester JSON backup into a read-only PeerSchedule. */
    fun parseBackupJson(rawJson: String, fallbackOwnerName: String = "同学课表"): Result<PeerSchedule> = runCatching {
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val semesterObj = root["semester"]?.jsonObject
        val name = semesterObj?.get("displayName")?.jsonPrimitive?.content.orEmpty().ifBlank { fallbackOwnerName }
        val arr = root["arrangements"]?.jsonArray ?: error("备份文件缺少课程数据")
        val slots = buildList {
            for (elem in arr) {
                val obj = elem.jsonObject
                val courseName = obj["name"]?.jsonPrimitive?.content ?: "课程"
                val day = obj["dayOfWeek"]?.jsonPrimitive?.intOrNull ?: -1
                val start = obj["startSection"]?.jsonPrimitive?.intOrNull ?: -1
                val end = obj["endSection"]?.jsonPrimitive?.intOrNull ?: -1
                val weeks = obj["weeks"]?.jsonArray?.mapNotNull { it.jsonPrimitive.intOrNull }?.toSet().orEmpty()
                if (day in 1..7 && start >= 1 && end >= start && weeks.isNotEmpty()) {
                    add(PeerSlot(courseName, day, start, end, weeks))
                }
            }
        }
        PeerSchedule(
            id = "peer_${System.currentTimeMillis()}",
            ownerName = name,
            arrangements = slots,
        )
    }

    fun buildMatrix(
        participants: List<PeerSchedule>,
        week: Int,
        totalSections: Int,
        includeWeekend: Boolean = false,
    ): List<CompareCellState> {
        val days = if (includeWeekend) 1..7 else 1..5
        val total = participants.size.coerceAtLeast(1)
        return buildList {
            for (day in days) {
                for (section in 1..totalSections) {
                    val busy = participants.filter { peer ->
                        peer.arrangements.any { slot ->
                            week in slot.weeks &&
                                slot.dayOfWeek == day &&
                                section in slot.startSection..slot.endSection
                        }
                    }.map { it.ownerName }
                    add(CompareCellState(day, section, busy, total))
                }
            }
        }
    }

    /** Extracts contiguous common free windows (length >= minSpan sections) ordered by span desc. */
    fun findBestCommonFreeWindows(
        matrix: List<CompareCellState>,
        minSpan: Int = 2,
    ): List<CommonFreeWindow> {
        val byDay = matrix.groupBy { it.dayOfWeek }
        val windows = mutableListOf<CommonFreeWindow>()
        for ((day, cells) in byDay.toSortedMap()) {
            val sorted = cells.sortedBy { it.section }
            var runStart: Int? = null
            var prevSection = -1
            for (cell in sorted) {
                if (cell.status == SlotOccupancyStatus.ALL_FREE) {
                    if (runStart == null) {
                        runStart = cell.section
                    } else if (cell.section != prevSection + 1) {
                        if (prevSection - runStart + 1 >= minSpan) {
                            windows += CommonFreeWindow(day, runStart, prevSection)
                        }
                        runStart = cell.section
                    }
                    prevSection = cell.section
                } else {
                    if (runStart != null && prevSection - runStart + 1 >= minSpan) {
                        windows += CommonFreeWindow(day, runStart, prevSection)
                    }
                    runStart = null
                }
            }
            if (runStart != null && prevSection - runStart + 1 >= minSpan) {
                windows += CommonFreeWindow(day, runStart, prevSection)
            }
        }
        return windows.sortedWith(compareByDescending<CommonFreeWindow> { it.span }.thenBy { it.dayOfWeek }.thenBy { it.startSection })
    }
}
