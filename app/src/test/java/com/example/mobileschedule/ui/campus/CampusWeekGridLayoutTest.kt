package com.example.mobileschedule.ui.campus

import com.example.mobileschedule.data.campus.CampusForecastArrangement
import com.example.mobileschedule.data.campus.CampusForecastCourse
import com.example.mobileschedule.data.campus.CampusRoomSlot
import com.example.mobileschedule.data.campus.CampusScheduleCourse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 只读周课表网格的纯算法测试：
 * 重叠分列 / 分组、周次过滤、隐藏课程后的重排，以及三个标签页的数据映射。
 */
class CampusWeekGridLayoutTest {

    // ---------------------------------------------------------------- 分组与分列

    @Test
    fun `overlapping courses on the same day share one cluster`() {
        val clusters = buildCampusGridClusters(
            listOf(
                course("a", day = 2, start = 3, end = 4),
                course("b", day = 2, start = 4, end = 5),
            ),
        )

        assertEquals(1, clusters.size)
        val cluster = clusters.first()
        assertEquals(2, cluster.dayOfWeek)
        assertEquals(3, cluster.startSection)
        assertEquals(5, cluster.endSection)
        assertEquals(3, cluster.sectionSpan)
        assertEquals(2, cluster.overlapCount)
        assertTrue(cluster.isOverlap)
        assertEquals(listOf("a", "b"), cluster.items.map { it.id })
    }

    @Test
    fun `two overlapping courses split into side by side lanes`() {
        val cluster = buildCampusGridClusters(
            listOf(
                course("a", day = 1, start = 1, end = 2),
                course("b", day = 1, start = 2, end = 3),
            ),
        ).single()

        assertEquals(CampusGridClusterMode.SPLIT, campusGridClusterMode(cluster, allowSideBySide = true))
        // 列宽不足时退化为汇总卡片，避免胶囊被压到不可读。
        assertEquals(CampusGridClusterMode.SUMMARY, campusGridClusterMode(cluster, allowSideBySide = false))
    }

    @Test
    fun `three or more overlapping courses become a summary cluster`() {
        val cluster = buildCampusGridClusters(
            listOf(
                course("a", day = 3, start = 5, end = 6),
                course("b", day = 3, start = 5, end = 7),
                course("c", day = 3, start = 6, end = 8),
            ),
        ).single()

        assertEquals(3, cluster.overlapCount)
        assertEquals(5, cluster.startSection)
        assertEquals(8, cluster.endSection)
        assertEquals(CampusGridClusterMode.SUMMARY, campusGridClusterMode(cluster, allowSideBySide = true))
    }

    @Test
    fun `non overlapping courses and different days stay separate`() {
        val clusters = buildCampusGridClusters(
            listOf(
                course("a", day = 1, start = 1, end = 2),
                course("b", day = 1, start = 3, end = 4),
                course("c", day = 4, start = 1, end = 2),
            ),
        )

        assertEquals(3, clusters.size)
        assertEquals(listOf(1, 1, 4), clusters.map { it.dayOfWeek })
        assertTrue(clusters.none { it.isOverlap })
        clusters.forEach { cluster ->
            assertEquals(CampusGridClusterMode.SINGLE, campusGridClusterMode(cluster))
        }
    }

    @Test
    fun `single course cluster keeps its own section span`() {
        val clusters = buildCampusGridClusters(listOf(course("a", day = 5, start = 9, end = 11)))
        val cluster = clusters.single()
        assertEquals(9, cluster.startSection)
        assertEquals(11, cluster.endSection)
        assertEquals(3, cluster.sectionSpan)
        assertEquals(1, cluster.overlapCount)
        assertFalse(cluster.isOverlap)
    }

    @Test
    fun `invalid day and out of range sections are normalised`() {
        val clusters = buildCampusGridClusters(
            listOf(
                course("a", day = 0, start = 1, end = 2),
                course("b", day = 9, start = 1, end = 2),
                course("c", day = 6, start = 0, end = 0),
                course("d", day = 7, start = 11, end = 15),
            ),
        )

        assertEquals(listOf(6, 7), clusters.map { it.dayOfWeek })
        // start = 0 -> 1，end = 0 -> 1
        assertEquals(1, clusters[0].startSection)
        assertEquals(1, clusters[0].endSection)
        // end = 15 -> 12
        assertEquals(11, clusters[1].startSection)
        assertEquals(CAMPUS_GRID_SECTIONS, clusters[1].endSection)
    }

    // ---------------------------------------------------------------- 周次过滤

    @Test
    fun `week filter keeps only courses active in the selected week`() {
        val items = listOf(
            course("a", day = 1, start = 1, end = 2, weeks = listOf(1, 2, 3)),
            course("b", day = 2, start = 1, end = 2, weeks = listOf(5, 6)),
            course("c", day = 3, start = 1, end = 2, weeks = emptyList()),
        )

        assertEquals(listOf("a", "c"), buildCampusGridClusters(items, week = 2).map { it.items.first().id })
        assertEquals(listOf("c"), buildCampusGridClusters(items, week = 9).map { it.items.first().id })
        // 全部周（week = null）时不过滤。
        assertEquals(3, buildCampusGridClusters(items, week = null).size)
    }

    @Test
    fun `week filter only drops the course that is not scheduled`() {
        val items = listOf(
            course("a", day = 4, start = 1, end = 2, weeks = listOf(1)),
            course("b", day = 4, start = 2, end = 3, weeks = listOf(8)),
        )

        val weekOne = buildCampusGridClusters(items, week = 1).single()
        assertEquals(listOf("a"), weekOne.items.map { it.id })
        assertEquals(1, weekOne.startSection)
        assertEquals(2, weekOne.endSection)
        assertEquals(CampusGridClusterMode.SINGLE, campusGridClusterMode(weekOne))

        val weekEight = buildCampusGridClusters(items, week = 8).single()
        assertEquals(listOf("b"), weekEight.items.map { it.id })
        assertEquals(2, weekEight.startSection)
        assertEquals(3, weekEight.endSection)
    }

    @Test
    fun `activeInWeek treats empty weeks as always active`() {
        val item = course("a", day = 1, start = 1, end = 1, weeks = emptyList())
        assertTrue(item.activeInWeek(1))
        assertTrue(item.activeInWeek(20))
        assertTrue(item.activeInWeek(null))

        val scheduled = course("b", day = 1, start = 1, end = 1, weeks = listOf(3, 4))
        assertTrue(scheduled.activeInWeek(3))
        assertFalse(scheduled.activeInWeek(5))
        assertTrue(scheduled.activeInWeek(null))
    }

    // ---------------------------------------------------------------- 隐藏与重排

    @Test
    fun `hiding a course collapses the lane split back to a single card`() {
        val items = listOf(
            course("a", day = 2, start = 3, end = 4),
            course("b", day = 2, start = 4, end = 5),
        )
        val split = buildCampusGridClusters(items).single()
        assertEquals(CampusGridClusterMode.SPLIT, campusGridClusterMode(split))

        val collapsed = buildCampusGridClusters(items, hiddenIds = setOf("a")).single()
        assertEquals(listOf("b"), collapsed.items.map { it.id })
        assertEquals(4, collapsed.startSection)
        assertEquals(5, collapsed.endSection)
        assertEquals(CampusGridClusterMode.SINGLE, campusGridClusterMode(collapsed))
    }

    @Test
    fun `hiding enough courses turns a summary cluster back into a readable card`() {
        val items = listOf(
            course("a", day = 6, start = 1, end = 2),
            course("b", day = 6, start = 1, end = 2),
            course("c", day = 6, start = 1, end = 2),
        )
        assertEquals(CampusGridClusterMode.SUMMARY, campusGridClusterMode(buildCampusGridClusters(items).single()))

        val oneHidden = buildCampusGridClusters(items, hiddenIds = setOf("c")).single()
        assertEquals(2, oneHidden.overlapCount)
        assertEquals(CampusGridClusterMode.SPLIT, campusGridClusterMode(oneHidden))

        val twoHidden = buildCampusGridClusters(items, hiddenIds = setOf("b", "c")).single()
        assertEquals(listOf("a"), twoHidden.items.map { it.id })
        assertEquals(CampusGridClusterMode.SINGLE, campusGridClusterMode(twoHidden))
    }

    @Test
    fun `hiding every course leaves an empty grid`() {
        val items = listOf(
            course("a", day = 1, start = 1, end = 2),
            course("b", day = 3, start = 1, end = 2),
        )
        assertTrue(buildCampusGridClusters(items, hiddenIds = setOf("a", "b")).isEmpty())
    }

    // ---------------------------------------------------------------- 星期列与周次

    @Test
    fun `weekend columns appear only when flagged or when the data has weekend courses`() {
        assertEquals(listOf(1, 2, 3, 4, 5), campusGridDays(showWeekend = false, hasWeekendCourses = false))
        assertEquals((1..7).toList(), campusGridDays(showWeekend = true, hasWeekendCourses = false))
        assertEquals((1..7).toList(), campusGridDays(showWeekend = false, hasWeekendCourses = true))
    }

    @Test
    fun `weekend detection looks at the whole data set`() {
        assertFalse(campusGridHasWeekendCourses(listOf(course("a", day = 5, start = 1, end = 1))))
        assertTrue(campusGridHasWeekendCourses(listOf(course("a", day = 7, start = 1, end = 1))))
    }

    @Test
    fun `max week takes the larger of course weeks and backend value`() {
        val items = listOf(
            course("a", day = 1, start = 1, end = 1, weeks = listOf(1, 4, 9)),
            course("b", day = 2, start = 1, end = 1, weeks = listOf(16)),
        )
        assertEquals(16, campusGridMaxWeek(items))
        assertEquals(18, campusGridMaxWeek(items, backendMaxWeek = 18))
        assertEquals(16, campusGridMaxWeek(items, backendMaxWeek = 3))
        assertEquals(0, campusGridMaxWeek(emptyList()))
    }

    // ---------------------------------------------------------------- 数据映射

    @Test
    fun `class schedule maps to grid items with location subtitle`() {
        val items = campusGridItemsFromClassSchedule(
            listOf(
                CampusScheduleCourse(
                    id = "1",
                    name = "高等数学",
                    teacher = "张三",
                    location = "知明1-101",
                    dayOfWeek = 1,
                    startSection = 1,
                    endSection = 2,
                    weeks = listOf(1, 2, 3),
                ),
            ),
        )

        val item = items.single()
        assertEquals("高等数学", item.title)
        assertEquals("@知明1-101", item.subtitle)
        assertEquals("张三", item.teacher)
        assertEquals(1, item.dayOfWeek)
        assertEquals(1, item.startSection)
        assertEquals(2, item.endSection)
        assertEquals(listOf(1, 2, 3), item.weeks)
        assertNull(item.badgeText)
        assertTrue(item.detailLines.isEmpty())
    }

    @Test
    fun `room slots map to grid items with merged class summary and badge`() {
        val items = campusGridItemsFromRoomSlots(
            listOf(
                CampusRoomSlot(
                    id = "s1",
                    courseName = "大学英语",
                    teacher = "李四",
                    dayOfWeek = 3,
                    startSection = 5,
                    endSection = 6,
                    weeks = listOf(2, 3),
                    classNames = listOf("2024软工1班", "2024软工2班", "2024软工3班"),
                ),
                CampusRoomSlot(
                    id = "s2",
                    courseName = "单独上课",
                    dayOfWeek = 3,
                    startSection = 8,
                    endSection = 8,
                    classNames = listOf("2024软工1班"),
                ),
            ),
            roomName = "知明1-101",
        )

        val merged = items.first()
        assertEquals("2024软工1班 等3班", merged.subtitle)
        assertEquals("3班合班", merged.badgeText)
        assertEquals("大学英语", merged.title)
        // 详情弹窗保留完整合班名单
        assertEquals(
            "2024软工1班、2024软工2班、2024软工3班",
            merged.detailLines.first { it.first == "合班班级（3 个）" }.second,
        )
        assertEquals("知明1-101", merged.detailLines.first { it.first == "教室" }.second)

        val single = items.last()
        assertEquals("2024软工1班", single.subtitle)
        assertNull(single.badgeText)
    }

    @Test
    fun `room class summary handles empty and single cases`() {
        assertEquals("2024软工1班", campusRoomClassSummary(listOf("2024软工1班")))
        assertEquals("2024软工1班 等2班", campusRoomClassSummary(listOf("2024软工1班", "").plus("2024软工2班")))
        assertNull(campusRoomClassSummary(emptyList()))
        assertNull(campusRoomClassSummary(listOf(" ", "")))
    }

    @Test
    fun `forecast courses map with common and elective badges`() {
        val items = campusGridItemsFromForecast(
            listOf(
                CampusForecastCourse(
                    arrangement = CampusForecastArrangement(
                        name = "数据结构",
                        teacher = "王五",
                        location = "立诚1-201",
                        dayOfWeek = 2,
                        startSection = 3,
                        endSection = 4,
                        weeks = listOf(1, 2),
                    ),
                    sourceClassNames = listOf("2024软工1班", "2024软工2班"),
                    matchedClassCount = 2,
                    totalSiblingClasses = 4,
                    isCommonRequired = true,
                ),
                CampusForecastCourse(
                    arrangement = CampusForecastArrangement(
                        name = "方向选修",
                        dayOfWeek = 4,
                        startSection = 7,
                        endSection = 8,
                    ),
                    sourceClassNames = listOf("2024软工1班"),
                    matchedClassCount = 1,
                    totalSiblingClasses = 4,
                    isCommonRequired = false,
                ),
            ),
        )

        val common = items.first()
        assertEquals(CAMPUS_COMMON_BADGE, common.badgeText)
        assertEquals("@立诚1-201", common.subtitle)
        assertEquals("王五", common.teacher)
        assertEquals(
            "共修 2/4 个同届班级（50%）",
            common.detailLines.first { it.first == "共修比例" }.second,
        )
        assertEquals(
            "2024软工1班、2024软工2班",
            common.detailLines.first { it.first == "来源班级（2 个）" }.second,
        )

        val elective = items.last()
        assertEquals(CAMPUS_ELECTIVE_BADGE, elective.badgeText)
        assertNull(elective.subtitle)
    }

    @Test
    fun `common only filter keeps just the shared courses`() {
        val items = campusGridItemsFromForecast(
            listOf(forecastCourse("共修课", true), forecastCourse("选修课", false)),
        )

        assertEquals(listOf("共修课"), filterCampusGridItemsByBadge(items, CAMPUS_COMMON_BADGE).map { it.title })
        assertEquals(2, filterCampusGridItemsByBadge(items, null).size)
        assertTrue(filterCampusGridItemsByBadge(items, "不存在").isEmpty())
    }

    @Test
    fun `section label renders single and ranged sections`() {
        assertEquals("第 3 节", course("a", day = 1, start = 3, end = 3).sectionLabel)
        assertEquals("第 3–5 节", course("a", day = 1, start = 3, end = 5).sectionLabel)
    }

    // ---------------------------------------------------------------- 测试数据

    private fun course(
        id: String,
        day: Int,
        start: Int,
        end: Int,
        weeks: List<Int> = listOf(1, 2, 3),
    ) = CampusGridCourseItem(
        id = id,
        title = "课程$id",
        subtitle = null,
        teacher = null,
        dayOfWeek = day,
        startSection = start,
        endSection = end,
        weeks = weeks,
    )

    private fun forecastCourse(name: String, commonRequired: Boolean) = CampusForecastCourse(
        arrangement = CampusForecastArrangement(
            name = name,
            dayOfWeek = 1,
            startSection = 1,
            endSection = 2,
            weeks = listOf(1),
        ),
        isCommonRequired = commonRequired,
    )
}
