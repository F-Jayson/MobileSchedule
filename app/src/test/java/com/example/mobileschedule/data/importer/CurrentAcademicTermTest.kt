package com.example.mobileschedule.data.importer

import java.time.LocalDate
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CurrentAcademicTermTest {
    @Test fun resolvesAcademicYearAcrossCalendarAndSemesterBoundaries() {
        listOf(
            Triple("2026-01-31", 2025, 1),
            Triple("2026-02-01", 2025, 2),
            // 8 月是暑假，新学年的第一学期还没开始，但导入要面向即将到来的学期。
            Triple("2026-08-31", 2026, 1),
            Triple("2026-09-01", 2026, 1),
            Triple("2026-10-13", 2026, 1),
            Triple("2026-07-31", 2025, 2),
        ).forEach { (date, year, term) ->
            val selected = ZhengfangOnlineRead.currentTerm(LocalDate.parse(date))
            assertEquals(year, selected.yearStart)
            assertEquals(term, selected.term)
        }
    }

    @Test fun mapsSemesterIndexToZhengfangXqmWithoutArithmetic() {
        assertEquals(3, ZhengfangSourceTerm(2026, 1).xqm)
        assertEquals(12, ZhengfangSourceTerm(2026, 2).xqm)
        assertEquals(1, ZhengfangSourceTerm.termFromXqm(3))
        assertEquals(2, ZhengfangSourceTerm.termFromXqm(12))
        assertNull(ZhengfangSourceTerm.termFromXqm(4))
        assertNull(ZhengfangSourceTerm.termFromXqm(1))
        assertNull(ZhengfangSourceTerm.termFromXqm(null))
    }

    @Test fun parsesTermFromPageScriptResult() {
        val pageTerm = ZhengfangOnlineRead.parsePageTerm(
            JsonPrimitive("""{"xnm":"2026","xqm":"3"}""").toString(),
        )
        assertEquals(2026, pageTerm?.yearStart)
        assertEquals(1, pageTerm?.term)

        val spring = ZhengfangOnlineRead.parsePageTerm(
            JsonPrimitive("""{"xnm":"2025","xqm":"12"}""").toString(),
        )
        assertEquals(2025, spring?.yearStart)
        assertEquals(2, spring?.term)
    }

    @Test fun rejectsUnrecognizedPageTerm() {
        // 页面没有下拉框时 evaluateJavascript 返回字符串 "null"。
        assertNull(ZhengfangOnlineRead.parsePageTerm(JsonPrimitive("null").toString()))
        // xqm 不在已知取值里，不做猜测。
        assertNull(ZhengfangOnlineRead.parsePageTerm(JsonPrimitive("""{"xnm":"2026","xqm":"9"}""").toString()))
        // 学年不合法（selectTerm 会拒绝）。
        assertNull(ZhengfangOnlineRead.parsePageTerm(JsonPrimitive("""{"xnm":"0202","xqm":"3"}""").toString()))
        assertNull(ZhengfangOnlineRead.parsePageTerm("not-json"))
        assertNull(ZhengfangOnlineRead.parsePageTerm(null))
    }
}
