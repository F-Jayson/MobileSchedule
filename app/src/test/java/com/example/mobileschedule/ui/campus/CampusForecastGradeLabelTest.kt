package com.example.mobileschedule.ui.campus

import org.junit.Assert.assertEquals
import org.junit.Test

/** P2-8：前瞻年级下拉文案回归测试。 */
class CampusForecastGradeLabelTest {

    @Test fun yearGradesAreRenderedAsTheYearLabelOnly() {
        // 旧实现把 2024 渲染成「大2024 / 2024 年级」，与摘要行的「目标2024级」不一致。
        assertEquals("2024 级", forecastGradeLabel(2024))
        assertEquals("2025 级", forecastGradeLabel(2025))
        assertEquals("2021 级", forecastGradeLabel(2021))
    }

    @Test fun smallOrdinalGradesKeepTheDaNTemplate() {
        assertEquals("大1 / 1 年级", forecastGradeLabel(1))
        assertEquals("大3 / 3 年级", forecastGradeLabel(3))
        assertEquals("大6 / 6 年级", forecastGradeLabel(6))
    }

    @Test fun outOfRangeOrdinalsFallBackToTheYearLabel() {
        assertEquals("0 级", forecastGradeLabel(0))
        assertEquals("7 级", forecastGradeLabel(7))
        assertEquals("2029 级", forecastGradeLabel(2029))
    }
}
