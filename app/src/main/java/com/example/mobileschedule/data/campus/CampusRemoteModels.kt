package com.example.mobileschedule.data.campus

/**
 * 管理员后台统一发布的全校课表 / 教室课表 / 前瞻课表公开只读接口的数据模型。
 *
 * 这些接口全部免登录（不需要 Authorization），手机端只是“查看者”：
 * 数据全部由管理员在后台发布，本模块不提供任何本地上传 / 导入入口。
 *
 * 对应接口：
 * - `GET /api/v1/campus/terms`
 * - `GET /api/v1/campus/class-archive/search`
 * - `GET /api/v1/campus/school-schedule/{classKey}`
 * - `GET /api/v1/campus/rooms/overview`
 * - `GET /api/v1/campus/rooms`
 * - `GET /api/v1/campus/rooms/detail`
 * - `GET /api/v1/campus/forecast/targets`
 * - `GET /api/v1/campus/forecast/options`
 * - `POST /api/v1/campus/forecast/compute`
 */

/** `GET /api/v1/campus/terms` 的响应：管理员已发布的多学期清单。 */
data class CampusTermCatalog(
    val activeTermKey: String? = null,
    val terms: List<CampusTermInfo> = emptyList(),
) {
    val isEmpty: Boolean get() = terms.isEmpty()

    /** 默认展示的学期：优先管理员标记的活动学期，其次最新发布的学期。 */
    val defaultTermKey: String?
        get() = terms.firstOrNull { it.isActive }?.termKey
            ?: terms.firstOrNull()?.termKey
            ?: activeTermKey
}

/** 单个已发布学期的概览信息。 */
data class CampusTermInfo(
    val termKey: String = "",
    val yearStart: Int = 0,
    val term: Int = 0,
    val termLabel: String = "",
    val sourceName: String = "",
    val totalClasses: Int = 0,
    val classesWithCourses: Int = 0,
    val colleges: List<String> = emptyList(),
    val grades: List<String> = emptyList(),
    val totalRooms: Int = 0,
    val totalBuildings: Int = 0,
    val savedAt: String? = null,
    val isActive: Boolean = false,
) {
    /** 下拉选择器展示文本：优先管理员给的学期名，缺失时用学年 + 学期兜底。 */
    val displayLabel: String
        get() = termLabel.ifBlank {
            if (yearStart > 0 && term > 0) "$yearStart-${yearStart + 1} 学年第 $term 学期" else termKey
        }
}

/** `GET /api/v1/campus/class-archive/search` 单条班级检索结果。 */
data class CampusClassArchiveItem(
    val key: String = "",
    val classId: String = "",
    val className: String = "",
    val gradeId: String = "",
    val collegeName: String = "",
    val majorName: String = "",
    val campus: String = "",
    val courseCount: Int = 0,
) {
    val displayName: String get() = className.ifBlank { classId.ifBlank { key } }

    val subtitle: String
        get() = listOf(collegeName, majorName, gradeId, campus)
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(" · ")

    /**
     * 列表项的业务唯一键：优先服务端班级主键，缺失时按「班级号 + 班级名」兜底。
     *
     * 注意：服务端档案里同一班级可能被重复登记（线上实测出现过 key 完全相同的两条），
     * 因此该键**不保证在列表内唯一**，渲染时必须配合下标使用，详见 [CampusListKeys]。
     */
    val stableKey: String get() = key.ifBlank { classId + className }
}

/**
 * Compose 列表（`LazyColumn` / `LazyRow`）安全键构造工具。
 *
 * Compose 要求同一次组合中的 key 全局唯一，否则直接抛
 * `IllegalArgumentException: Key "xxx" was already used`。服务端数据无法保证业务键唯一
 * （历史档案重复登记、同名教室跨校区等），因此所有由远端数据驱动的列表都必须在这里
 * 生成带下标的 key。
 */
object CampusListKeys {

    /** 给业务键追加列表下标，保证同一次组合中的 key 唯一且顺序稳定。 */
    fun unique(businessKey: String, index: Int): String = "$businessKey#$index"

    /**
     * 按业务键稳定去重：保留首次出现的位置，同键重复时保留 [prefer] 更大的那条。
     */
    fun <T> dedupeBy(
        items: List<T>,
        keyOf: (T) -> String,
        prefer: (T) -> Int = { 0 },
    ): List<T> {
        if (items.size <= 1) return items
        val positions = HashMap<String, Int>(items.size)
        val result = ArrayList<T>(items.size)
        for (item in items) {
            val key = keyOf(item)
            val existingIndex = positions[key]
            if (existingIndex == null) {
                positions[key] = result.size
                result.add(item)
            } else if (prefer(item) > prefer(result[existingIndex])) {
                result[existingIndex] = item
            }
        }
        return result
    }
}

/** `GET /api/v1/campus/school-schedule/{classKey}` 单个班级的全校课表。 */
data class CampusSchoolSchedule(
    val summary: String = "",
    val courses: List<CampusScheduleCourse> = emptyList(),
    val diagnosticsCount: Int = 0,
    val maxWeek: Int = 0,
) {
    /** 课程实际覆盖到的最大周次；后端 maxWeek 缺失时按课程周次兜底。 */
    val effectiveMaxWeek: Int
        get() = maxWeek.coerceAtLeast(courses.flatMap { it.weeks }.maxOrNull() ?: 0)
}

/** 班级课表里的一条课程安排。 */
data class CampusScheduleCourse(
    val id: String = "",
    val name: String = "",
    val teacher: String? = null,
    val location: String? = null,
    val dayOfWeek: Int = 0,
    val startSection: Int = 0,
    val endSection: Int = 0,
    val weeks: List<Int> = emptyList(),
) {
    val sectionLabel: String
        get() = when {
            startSection <= 0 -> "节次未知"
            endSection <= startSection -> "第 $startSection 节"
            else -> "第 $startSection–$endSection 节"
        }

    val weekLabel: String get() = CampusWeekFormatter.format(weeks)

    fun activeInWeek(week: Int?): Boolean = week == null || weeks.isEmpty() || weeks.contains(week)
}

/** `GET /api/v1/campus/rooms/overview` 教室总览。 */
data class CampusRoomOverview(
    val loaded: Boolean = false,
    val sourceName: String = "",
    val totalRooms: Int = 0,
    val campuses: List<String> = emptyList(),
    val buildings: List<String> = emptyList(),
    val totalSlots: Int = 0,
)

/** `GET /api/v1/campus/rooms` 单间教室的概览命中。 */
data class CampusRoomSummary(
    val roomName: String = "",
    val campus: String = "",
    val building: String = "",
    val slotCount: Int = 0,
    val courseCount: Int = 0,
    val classCount: Int = 0,
) {
    val subtitle: String
        get() = listOf(campus, building).filter { it.isNotBlank() }.joinToString(" · ")

    /**
     * 教室的业务唯一键：校区 + 教学楼 + 教室名。
     *
     * 不同校区可能存在同名教室，仅用教室名会冲突；该键同样不保证在列表内唯一，
     * 渲染时必须配合下标使用，详见 [CampusListKeys]。
     */
    val stableKey: String get() = "$campus|$building|$roomName"
}

/** `GET /api/v1/campus/rooms/detail` 单间教室的完整排课占用。 */
data class CampusRoomDetail(
    val roomName: String = "",
    val campus: String = "",
    val building: String = "",
    val maxWeek: Int = 0,
    val slots: List<CampusRoomSlot> = emptyList(),
) {
    val effectiveMaxWeek: Int
        get() = maxWeek.coerceAtLeast(slots.flatMap { it.weeks }.maxOrNull() ?: 0)
}

/** 教室排课占用中的一条记录（含完整合班名单）。 */
data class CampusRoomSlot(
    val id: String = "",
    val courseName: String = "",
    val teacher: String? = null,
    val dayOfWeek: Int = 0,
    val startSection: Int = 0,
    val endSection: Int = 0,
    val weeks: List<Int> = emptyList(),
    val classNames: List<String> = emptyList(),
) {
    val sectionLabel: String
        get() = when {
            startSection <= 0 -> "节次未知"
            endSection <= startSection -> "第 $startSection 节"
            else -> "第 $startSection–$endSection 节"
        }

    val weekLabel: String get() = CampusWeekFormatter.format(weeks)

    fun activeInWeek(week: Int?): Boolean = week == null || weeks.isEmpty() || weeks.contains(week)
}

/** `GET /api/v1/campus/forecast/targets` 前瞻课表的预测目标学期。 */
data class CampusForecastTarget(
    val targetTermKey: String = "",
    val targetYearStart: Int = 0,
    val targetTerm: Int = 0,
    val targetTermLabel: String = "",
    val offsetSemesters: Int = 0,
    val defaultReferenceTermKey: String = "",
    val defaultReferenceTermLabel: String = "",
    val defaultGradeDelta: Int = 0,
    val availableReferenceTerms: List<CampusForecastReferenceTerm> = emptyList(),
) {
    val displayLabel: String
        get() = targetTermLabel.ifBlank {
            if (targetYearStart > 0 && targetTerm > 0) "$targetYearStart-${targetYearStart + 1} 学年第 $targetTerm 学期" else targetTermKey
        }

    /** 面向用户说明：该学期会复用哪个同季节历史全校课表推算。 */
    val reuseNote: String
        get() {
            val reference = defaultReferenceTermLabel.ifBlank { defaultReferenceTermKey }
            if (reference.isBlank()) return "自动复用同季节历史全校课表"
            return "自动复用「$reference」历史全校课表"
        }
}

/** 前瞻课表可选的历史参考学期（含年级差）。 */
data class CampusForecastReferenceTerm(
    val termKey: String = "",
    val termLabel: String = "",
    val gradeDelta: Int = 0,
)

/** `GET /api/v1/campus/forecast/options` 可选学院 / 专业 / 年级。 */
data class CampusForecastOption(
    val collegeName: String = "",
    val majorName: String = "",
    val availableGrades: List<Int> = emptyList(),
)

/** `POST /api/v1/campus/forecast/compute` 的推算结果。 */
data class CampusForecastResult(
    val targetGrade: Int = 0,
    val referenceGrade: Int = 0,
    val collegeName: String = "",
    val majorName: String = "",
    val matchMode: String = "",
    val referenceClasses: Int = 0,
    val courses: List<CampusForecastCourse> = emptyList(),
    val notice: String = "",
) {
    val matchModeLabel: String
        get() = when (matchMode.trim().uppercase()) {
            "MAJOR" -> "按专业匹配"
            "CLASS" -> "按班级匹配"
            "COLLEGE" -> "按学院兜底匹配"
            "" -> "匹配方式未知"
            else -> "匹配方式 $matchMode"
        }
}

/** 前瞻结果中的一条课程（区分多班共修与选修 / 分方向）。 */
data class CampusForecastCourse(
    val arrangement: CampusForecastArrangement = CampusForecastArrangement(),
    val sourceClassNames: List<String> = emptyList(),
    val matchedClassCount: Int = 0,
    val totalSiblingClasses: Int = 0,
    val isCommonRequired: Boolean = false,
) {
    /** 多班共修占比 0f..1f；同届班级数缺失时返回 0f。 */
    val coverageRatio: Float
        get() = if (totalSiblingClasses <= 0) 0f
        else (matchedClassCount.toFloat() / totalSiblingClasses.toFloat()).coerceIn(0f, 1f)

    val badgeLabel: String get() = if (isCommonRequired) "多班共修" else "选修 / 分方向"

    /**
     * 列表内容键。同一门课可能按不同结束节次或周次拆成多条安排，
     * 仅用「课程名 + 星期 + 起始节」会重复；该键用于区分这些安排，
     * 渲染时仍需与列表下标组合，以兼容服务端返回完全相同的多条记录。
     */
    val listKey: String
        get() = buildString {
            append(arrangement.name).append('_')
            append(arrangement.dayOfWeek).append('_')
            append(arrangement.startSection).append('_')
            append(arrangement.endSection).append('_')
            append(arrangement.weeks.joinToString(","))
        }

    val coverageLabel: String
        get() = if (totalSiblingClasses <= 0) {
            "共修班级 ${matchedClassCount} 个"
        } else {
            "共修 ${matchedClassCount}/${totalSiblingClasses} 个同届班级（${(coverageRatio * 100).toInt()}%）"
        }
}

/** 前瞻结果中的课程节次安排。 */
data class CampusForecastArrangement(
    val name: String = "",
    val teacher: String? = null,
    val location: String? = null,
    val dayOfWeek: Int = 0,
    val startSection: Int = 0,
    val endSection: Int = 0,
    val weeks: List<Int> = emptyList(),
) {
    val sectionLabel: String
        get() = when {
            startSection <= 0 -> "节次未知"
            endSection <= startSection -> "第 $startSection 节"
            else -> "第 $startSection–$endSection 节"
        }

    val weekLabel: String get() = CampusWeekFormatter.format(weeks)
}

/** 星期 / 周次展示的公共格式化工具（纯只读展示，不做任何推断）。 */
object CampusWeekFormatter {

    private val dayLabels = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")

    fun dayLabel(dayOfWeek: Int): String = dayLabels.getOrNull(dayOfWeek - 1) ?: "未知星期"

    /** 把周次集合压缩成「1-8、10、12-16 周」这样的可读文本。 */
    fun format(weeks: List<Int>): String {
        val sorted = weeks.filter { it > 0 }.distinct().sorted()
        if (sorted.isEmpty()) return "周次未标注"
        val builder = StringBuilder()
        var index = 0
        while (index < sorted.size) {
            val start = sorted[index]
            var end = start
            while (index + 1 < sorted.size && sorted[index + 1] == end + 1) {
                index++
                end = sorted[index]
            }
            if (builder.isNotEmpty()) builder.append('、')
            if (end == start) builder.append(start) else builder.append("$start-$end")
            index++
        }
        return "$builder 周"
    }
}
