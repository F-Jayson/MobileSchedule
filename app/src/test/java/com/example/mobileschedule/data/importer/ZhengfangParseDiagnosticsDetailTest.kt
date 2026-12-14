package com.example.mobileschedule.data.importer

import com.example.mobileschedule.data.model.CompletenessEvidence
import com.example.mobileschedule.data.model.CompletenessStatus
import com.example.mobileschedule.data.model.ImportIssue
import com.example.mobileschedule.data.model.ImportIssueCode
import com.example.mobileschedule.data.model.ImportIssueStage
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P2-6 / P2-7 的回归测试：
 * - 丢失的解析诊断细节（错误码 + 字段名）要透传到 `ImportIssue.detail`，且绝不含原始响应值；
 * - `code` / `count` 既接受数字也接受字符串（`"1000"`）；
 * - 文本型字段允许数字 / 布尔字面量，只有 JsonObject / JsonArray 才算 INVALID_FIELD_TYPE。
 */
class ZhengfangParseDiagnosticsDetailTest {

    private val context = ZhengfangParseContext(targetSemesterId = 42, sourceId = "fjnu-zhengfang-api")
    private val verified = context.copy(
        sourceTermId = "synthetic-term",
        completeness = CompletenessEvidence(
            CompletenessStatus.VERIFIED_FULL, "synthetic-term", listOf(0), null, null,
            "Synthetic single-page fixture only",
        ),
    )

    @Test fun stringEncodedStatusAndCountAreAcceptedLikeNumbers() {
        val raw = """
            {"code":"1000","data":{"count":"1","courses":[
              {"title":"示例","weekday":2,"list_sessions":[3,4],"list_weeks":[1,3,5]}
            ],"extra_courses":[]}}
        """.trimIndent()
        val parsed = ZhengfangScheduleParser.parseNormalizedApiResult(raw, context)
        assertEquals(1, parsed.parsedRowCount)
        assertEquals(1, parsed.request.sourceObservedCount)
        assertTrue(parsed.diagnostics.isEmpty())
        assertEquals("示例", parsed.request.candidates.single().name)
    }

    @Test fun stringEncodedExpiredCodeStillReportsLoginRequired() {
        val error = assertThrows(ZhengfangParseException::class.java) {
            ZhengfangScheduleParser.parseNormalizedApiResult(
                """{"code":"1006","msg":"session expired"}""", context,
            )
        }
        assertEquals(ZhengfangParseErrorCode.LOGIN_REQUIRED, error.diagnostic.code)
        assertNull(error.diagnostic.sourceIndex)
    }

    @Test fun stringEncodedEmptyCodeStillReportsEmptySchedule() {
        val error = assertThrows(ZhengfangParseException::class.java) {
            ZhengfangScheduleParser.parseNormalizedApiResult("""{"code":"1005","msg":"empty"}""", context)
        }
        assertEquals(ZhengfangParseErrorCode.EMPTY_SCHEDULE, error.diagnostic.code)
    }

    @Test fun numericOptionalTextKeepsTheStrictContractOfExistingBoundaryTest() {
        // 契约保持：数字型文本字段仍报 INVALID_FIELD_TYPE（不是「教师缺失」告警），
        // 这是 ZhengfangScheduleBoundaryTest 明确要求的既有行为，不在本轮放宽范围内。
        val raw = """
            {"kbList":[{"kcmc":"示例","xm":7,"xqj":"1","jc":"1-2节","zcd":"1周"}]}
        """.trimIndent()
        val parsed = ZhengfangScheduleParser.parseApiResponse(raw, verified)
        assertEquals(ZhengfangParseErrorCode.INVALID_FIELD_TYPE, parsed.diagnostics.single().code)
        assertEquals("xm", parsed.diagnostics.single().field)
        assertEquals("INVALID_FIELD_TYPE:xm", parsed.request.parseIssues.single().detail)
    }

    @Test fun objectValuedTextFieldsStayTypeErrorsWithSafeDetail() {
        val raw = """
            {"kbList":[{"kcmc":"示例","xm":{"nested":1},"xqj":"1","jc":"1-2节","zcd":"1周"}]}
        """.trimIndent()
        val parsed = ZhengfangScheduleParser.parseApiResponse(raw, verified)
        assertEquals(ZhengfangParseErrorCode.INVALID_FIELD_TYPE, parsed.diagnostics.single().code)
        assertEquals("xm", parsed.diagnostics.single().field)
        assertEquals(0, parsed.parsedRowCount)
        assertEquals("INVALID_FIELD_TYPE:xm", parsed.request.parseIssues.single().detail)
        assertFalse(parsed.request.parseIssues.single().detail!!.contains("nested"))
    }

    @Test fun parseIssueCarriesDiagnosticCodeAndFieldWithoutRawResponseValues() {
        val raw = """
            {"kbList":[
              {"kcmc":"敏感课程名不应外泄","xqj":"1","jc":"1-2节","zcd":"1-4周"},
              {"xqj":"2","jc":"3-4节","zcd":"1-4周"}
            ]}
        """.trimIndent()
        val parsed = ZhengfangScheduleParser.parseApiResponse(raw, verified)
        val issue = parsed.request.parseIssues.single()
        assertEquals(ImportIssueStage.PARSE, issue.stage)
        assertEquals(ImportIssueCode.INVALID_ARRANGEMENT, issue.code)
        assertEquals(1, issue.sourceIndex)
        assertEquals("MISSING_REQUIRED_FIELD:kcmc", issue.detail)
        // 隐私约定：detail 不得包含任何原始响应文本值。
        assertFalse(issue.detail!!.contains("敏感课程名不应外泄"))
        assertFalse(issue.detail!!.contains("1-4周"))
        // 解析器自己的诊断对象也提供同一份安全细节。
        assertEquals("MISSING_REQUIRED_FIELD:kcmc", parsed.diagnostics.single().detailText())
    }

    @Test fun diagnosticWithoutFieldStillProducesCodeOnlyDetail() {
        val diagnostic = ZhengfangParseDiagnostic(ZhengfangParseErrorCode.MALFORMED_ROW, sourceIndex = 0)
        assertNull(diagnostic.field)
        assertEquals("MALFORMED_ROW", diagnostic.detailText())
        assertEquals("INVALID_WEEK_FORMAT:zcd",
            ZhengfangParseDiagnostic(ZhengfangParseErrorCode.INVALID_WEEK_FORMAT, 0, "zcd").detailText())
    }

    @Test fun importIssueDetailDefaultsToNullSoExistingCallersStayCompatible() {
        val twoArg = ImportIssue(ImportIssueStage.VALIDATION, ImportIssueCode.CONFIG_REQUIRED)
        assertNull(twoArg.detail)
        val threeArg = ImportIssue(ImportIssueStage.WARNING, ImportIssueCode.LOCATION_MISSING, 3)
        assertNull(threeArg.detail)
        assertTrue(threeArg.ruleIssues.isEmpty())
        val fiveArg = ImportIssue(
            ImportIssueStage.PARSE, ImportIssueCode.INVALID_ARRANGEMENT, 7, emptyList(), "MALFORMED_ROW",
        )
        assertEquals("MALFORMED_ROW", fiveArg.detail)
    }
}
