package com.example.mobileschedule.data.importer

import com.example.mobileschedule.data.model.CompletenessEvidence
import com.example.mobileschedule.data.model.CompletenessStatus
import com.example.mobileschedule.data.model.ImportIssueStage
import java.net.URI
import java.time.LocalDate
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

data class ZhengfangSourceTerm(val yearStart: Int, val term: Int) {
    val sourceLabel: String get() = "$yearStart 学年起始年 · 第 $term 学期"

    /** 正方教务用 xqm=3 表示第一学期、xqm=12 表示第二学期，不做算术推导。 */
    val xqm: Int get() = when (term) {
        1 -> 3
        2 -> 12
        else -> throw IllegalArgumentException("学期只能是 1 或 2：$term")
    }

    companion object {
        /** 把正方页面的 xqm 取值还原成学期序号；无法识别时返回 null。 */
        fun termFromXqm(xqm: Int?): Int? = when (xqm) {
            3 -> 1
            12 -> 2
            else -> null
        }
    }
}

/** The only school-specific request shape observed in the user's successful local API adapter. */
object ZhengfangOnlineRead {
    const val LOGIN_URL = "https://jwglxt.fjnu.edu.cn/jwglxt/xtgl/login_slogin.html"
    const val SCHEDULE_URL = "https://jwglxt.fjnu.edu.cn/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N2151"

    /**
     * 按校历粗推当前（或即将开始）的学期：秋季学期 9 月至次年 1 月，春季学期 2 月至 7 月，
     * 8 月为暑期，默认指向即将开始的新学年第一学期。
     *
     * 推断结果只是默认值：页面能读到教务系统实际选中的学年/学期时以页面为准（见 [parsePageTerm]），
     * 用户在界面上也可以随时改。
     */
    fun currentTerm(today: LocalDate = LocalDate.now()): ZhengfangSourceTerm = when (today.monthValue) {
        1 -> ZhengfangSourceTerm(today.year - 1, 1)
        in 2..7 -> ZhengfangSourceTerm(today.year - 1, 2)
        else -> ZhengfangSourceTerm(today.year, 1)
    }

    /** 在教务系统页面上读取学年/学期下拉框的当前选中值。 */
    const val READ_PAGE_TERM_SCRIPT: String =
        "(function(){var y=document.querySelector('#xnm');var q=document.querySelector('#xqm');" +
            "if(!y||!q)return null;return JSON.stringify({xnm:y.value,xqm:q.value});})()"

    /** 解析 [READ_PAGE_TERM_SCRIPT] 的结果；页面没有下拉框或取值不可识别时返回 null。 */
    fun parsePageTerm(raw: String?): ZhengfangSourceTerm? {
        val text = decodeWebViewText(raw ?: return null) ?: return null
        val root = runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null
        val year = root.text("xnm")?.toIntOrNull() ?: return null
        val term = ZhengfangSourceTerm.termFromXqm(root.text("xqm")?.toIntOrNull()) ?: return null
        return selectTerm(year.toString(), term)
    }

    /** The enabled preference accepts this response as a snapshot; it does not attest full coverage. */
    fun withQuickImportAcceptance(parsed: ParsedZhengfangSchedule): ParsedZhengfangSchedule? {
        val request = parsed.request
        val count = request.sourceObservedCount ?: return null
        val term = request.sourceTermId ?: return null
        if (request.schoolId != "fjnu" || request.sourceId != "fjnu-zhengfang-web" || count <= 0 ||
            request.completeness.status == CompletenessStatus.PARTIAL ||
            request.completeness.selectedSourceTermId != term || parsed.parsedRowCount != count ||
            parsed.diagnostics.isNotEmpty() || request.parseIssues.any { it.stage != ImportIssueStage.WARNING }) return null
        if (request.completeness.status == CompletenessStatus.VERIFIED_FULL) return parsed
        return parsed.copy(request = request.copy(completeness = request.completeness.copy(
            status = CompletenessStatus.QUICK_IMPORT_SNAPSHOT,
            pageIndicesRead = listOf(0),
            basis = "user-enabled quick import accepts the selected school timetable response snapshot; " +
                "full-semester coverage is not independently verified",
        )))
    }

    fun selectTerm(yearText: String, term: Int): ZhengfangSourceTerm? {
        val year = yearText.trim().takeIf { it.matches(Regex("[0-9]{4}")) }?.toIntOrNull()
            ?: return null
        if (year !in 1900..2098 || term !in 1..2) return null
        return ZhengfangSourceTerm(year, term)
    }

    fun postBody(term: ZhengfangSourceTerm): String = "xnm=${term.yearStart}&xqm=${term.xqm}"

    fun isScheduleEndpoint(url: String): Boolean = try {
        val uri = URI(url)
        uri.scheme.equals("https", ignoreCase = true) &&
            uri.host.equals("jwglxt.fjnu.edu.cn", ignoreCase = true) &&
            uri.path == "/jwglxt/kbcx/xskbcx_cxXsKb.html"
    } catch (_: IllegalArgumentException) {
        false
    }

    /** WebView.evaluateJavascript returns a JSON-quoted JavaScript string, not the body itself. */
    fun decodeWebViewText(result: String): String? = try {
        (Json.parseToJsonElement(result) as? JsonPrimitive)?.contentOrNull
            ?.takeIf { it.isNotBlank() }
    } catch (_: IllegalArgumentException) {
        null
    }

    fun parse(rawBody: String, targetSemesterId: Long, selectedTerm: ZhengfangSourceTerm): ParsedZhengfangSchedule {
        val root = runCatching { Json.parseToJsonElement(rawBody) as? JsonObject }.getOrNull()
        val schoolTerm = root?.get("xsxx") as? JsonObject
        val echoedYear = schoolTerm?.text("XNM")
        val echoedTerm = schoolTerm?.text("XQM")
        if (echoedYear != null && echoedYear != selectedTerm.yearStart.toString() ||
            echoedTerm != null && echoedTerm != selectedTerm.xqm.toString()) {
            throw sourceTermMismatch()
        }
        (root?.get("kbList") as? JsonArray)?.forEach { item ->
            val row = item as? JsonObject ?: return@forEach
            if (row.text("xnm")?.let { it != selectedTerm.yearStart.toString() } == true ||
                row.text("xqm")?.let { it != selectedTerm.xqm.toString() } == true) {
                throw sourceTermMismatch()
            }
        }
        val sourceTermId = if (echoedYear != null && echoedTerm != null)
            "xnm=$echoedYear;xqm=$echoedTerm" else null
        val schoolLabel = if (sourceTermId != null) {
            val academicYear = schoolTerm?.text("XNMC")
            val termName = schoolTerm?.text("XQMMC")
            if (academicYear != null && termName != null) "$academicYear 学年第${termName}学期"
            else selectedTerm.sourceLabel
        } else selectedTerm.sourceLabel
        return ZhengfangScheduleParser.parseApiResponse(rawBody, ZhengfangParseContext(
            targetSemesterId = targetSemesterId,
            sourceId = "fjnu-zhengfang-web",
            sourceTermId = sourceTermId,
            sourceTermLabel = schoolLabel,
            completeness = CompletenessEvidence(
                CompletenessStatus.UNKNOWN, sourceTermId, emptyList(), null, null,
                "School term echoed in response when present; pagination and full coverage not verified",
            ),
        ))
    }

    /** A fresh, explicit comparison with an official full-term schedule applies to this read only. */
    fun withUserConfirmedFullCoverage(
        parsed: ParsedZhengfangSchedule,
        matchedCount: Int,
    ): ParsedZhengfangSchedule? {
        val request = parsed.request
        val sourceTermId = request.sourceTermId ?: return null
        val readCount = request.sourceObservedCount ?: return null
        if (request.completeness.status != CompletenessStatus.UNKNOWN ||
            request.completeness.selectedSourceTermId != sourceTermId ||
            matchedCount <= 0 || matchedCount != readCount || parsed.parsedRowCount != readCount ||
            parsed.diagnostics.isNotEmpty() ||
            request.parseIssues.any { it.stage != ImportIssueStage.WARNING }
        ) return null
        return parsed.copy(request = request.copy(completeness = request.completeness.copy(
            status = CompletenessStatus.VERIFIED_FULL,
            pageIndicesRead = listOf(0),
            expectedPageCount = null,
            reportedSourceTotalCount = null,
            basis = "user-confirmed comparison with official full-semester schedule for " +
                "$sourceTermId; matched $matchedCount arrangements in this read; " +
                "school did not report total or page count",
        )))
    }

    private fun JsonObject.text(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }

    private fun sourceTermMismatch() = ZhengfangParseException(
        ZhengfangParseDiagnostic(ZhengfangParseErrorCode.SOURCE_TERM_MISMATCH))
}
