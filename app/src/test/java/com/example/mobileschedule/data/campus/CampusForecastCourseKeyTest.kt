package com.example.mobileschedule.data.campus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class CampusForecastCourseKeyTest {
    private fun course(
        name: String,
        dayOfWeek: Int,
        startSection: Int,
        endSection: Int,
        weeks: List<Int>,
    ) = CampusForecastCourse(
        arrangement = CampusForecastArrangement(
            name = name,
            dayOfWeek = dayOfWeek,
            startSection = startSection,
            endSection = endSection,
            weeks = weeks,
        ),
    )

    @Test
    fun sameNameAndStartWithDifferentWeeksKeepsDistinctKeys() {
        val first = course("英语", 1, 1, 2, (1..8).toList())
        val second = course("英语", 1, 1, 2, (10..16).toList())

        assertNotEquals(first.listKey, second.listKey)
    }

    @Test
    fun sameNameAndStartWithDifferentEndSectionKeepsDistinctKeys() {
        val first = course("高等数学", 2, 3, 4, (1..16).toList())
        val second = course("高等数学", 2, 3, 6, (1..16).toList())

        assertNotEquals(first.listKey, second.listKey)
    }

    @Test
    fun identicalArrangementProducesStableKey() {
        val first = course("大学物理", 3, 5, 6, listOf(1, 2, 3))
        val second = course("大学物理", 3, 5, 6, listOf(1, 2, 3))

        assertEquals(first.listKey, second.listKey)
    }

    @Test
    fun duplicateArrangementsAreDisambiguatedByIndex() {
        val duplicate = course("英语", 1, 1, 2, (1..8).toList())
        val keys = listOf(duplicate, duplicate).mapIndexed { index, item -> "${item.listKey}#$index" }

        assertEquals(keys.size, keys.distinct().size)
    }
}
