package com.example.mobileschedule.data.importer

import com.example.mobileschedule.data.model.CompletenessEvidence
import com.example.mobileschedule.data.model.CompletenessStatus
import com.example.mobileschedule.data.model.ImportPreview
import com.example.mobileschedule.data.model.ImportRequest
import com.example.mobileschedule.data.model.PreviewArrangement
import com.example.mobileschedule.data.model.SourceScope
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ZhengfangImportPreviewSummaryTest {

    private val request = ImportRequest(
        targetSemesterId = 7L,
        schoolId = "fjnu",
        sourceId = "zhengfang",
        sourceTermId = "2026-1",
        sourceTermLabel = "2026-2027 学年第 1 学期",
        sourceObservedCount = 3,
        reportedSourceTotalCount = 3,
        candidates = emptyList(),
        parseIssues = emptyList(),
        completeness = CompletenessEvidence(
            status = CompletenessStatus.VERIFIED_FULL,
            selectedSourceTermId = "2026-1",
            pageIndicesRead = listOf(0),
            expectedPageCount = 1,
            reportedSourceTotalCount = 3,
            basis = "kbList 数量与分页信息一致",
        ),
    )

    private val parsed = ParsedZhengfangSchedule(request = request, parsedRowCount = 3)

    private fun arrangement(index: Int, name: String) = PreviewArrangement(
        sourceIndex = index,
        sourceEntryId = "entry-$index",
        name = name,
        teacher = "张老师",
        location = "知明楼 1-101",
        dayOfWeek = 1,
        startSection = 1,
        endSection = 2,
        weeks = setOf(1, 2, 3),
    )

    private fun preview(
        targetSemesterId: Long = 7L,
        scope: SourceScope? = SourceScope("fjnu", "zhengfang", "2026-1"),
        sourceObservedCount: Int? = 3,
        validCount: Int = 2,
        duplicateCount: Int = 1,
        errorCount: Int = 0,
        arrangements: List<PreviewArrangement> = listOf(arrangement(0, "操作系统"), arrangement(1, "数据结构")),
    ) = ImportPreview(
        previewId = "preview-1",
        targetSemesterId = targetSemesterId,
        scope = scope,
        sourceObservedCount = sourceObservedCount,
        validCount = validCount,
        duplicateCount = duplicateCount,
        errorCount = errorCount,
        replaceCount = 0,
        normalizedArrangements = arrangements,
        issues = emptyList(),
        canCommit = true,
    )

    @Test
    fun summaryAccountsValidDuplicateAndErrorRows() {
        val summary = parsed.toPreviewSummary(preview())

        assertEquals("preview-1", summary.previewId)
        assertEquals(7L, summary.targetSemesterId)
        assertEquals("2026-1", summary.sourceTermId)
        assertEquals("2026-2027 学年第 1 学期", summary.sourceTermLabel)
        assertEquals(3, summary.parsedCount)
        assertEquals(2, summary.validCount)
        assertEquals(2, summary.pendingSaveCount)
        assertEquals(3, summary.accountedCount)
        assertEquals(true, summary.countMatchesRead)
        assertEquals(0, summary.replaceCount)
        assertTrue(summary.canCommit)
    }

    @Test
    fun countMatchesReadIsNullWhenSourceCountUnknown() {
        // 解析请求里没有原始条目数时，预览侧同样为 null；构造完成后把读取数清空以覆盖「未知」分支。
        val summary = parsed.toPreviewSummary(preview()).copy(readCount = null)
        assertNull(summary.readCount)
        assertNull(summary.countMatchesRead)
    }

    @Test
    fun countMatchesReadDetectsMismatch() {
        val summary = parsed.toPreviewSummary(preview())
        assertEquals(false, summary.copy(readCount = 5).countMatchesRead)
        assertEquals(false, summary.copy(validCount = 1).countMatchesRead)
    }

    @Test
    fun rejectsPreviewForAnotherSemester() {
        val error = assertThrows(IllegalArgumentException::class.java) {
            parsed.toPreviewSummary(preview(targetSemesterId = 9L))
        }
        assertEquals("Preview semester does not match parsed request", error.message)
    }

    @Test
    fun rejectsPreviewWithDifferentObservedCount() {
        val error = assertThrows(IllegalArgumentException::class.java) {
            parsed.toPreviewSummary(preview(sourceObservedCount = 4))
        }
        assertEquals("Preview raw count does not match parsed request", error.message)
    }

    @Test
    fun rejectsPreviewWhoseValidCountDisagreesWithRows() {
        val error = assertThrows(IllegalArgumentException::class.java) {
            parsed.toPreviewSummary(preview(validCount = 5))
        }
        assertEquals("Preview valid count does not match rows", error.message)
    }

    @Test
    fun rejectsPreviewScopeFromAnotherSource() {
        val error = assertThrows(IllegalArgumentException::class.java) {
            parsed.toPreviewSummary(preview(scope = SourceScope("fjnu", "other", "2026-1")))
        }
        assertEquals("Preview scope does not match parsed request", error.message)
    }
}
