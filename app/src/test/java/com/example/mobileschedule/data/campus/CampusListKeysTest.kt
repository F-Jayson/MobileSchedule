package com.example.mobileschedule.data.campus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class CampusListKeysTest {

    @Test
    fun dedupeBy_removesDuplicateCsCollegeClassArchiveEntryAndKeepsOrder() {
        val dupKey = "1B49CCF227C5CA23E06302C14D3B203A|1|1612|2024"
        val items = listOf(
            CampusClassArchiveItem(
                key = dupKey,
                classId = "1B49CCF227C5CA23E06302C14D3B203A",
                className = "2024级网络空间安全1班",
                collegeName = "计算机与网络空间安全学院（软件学院）",
                courseCount = 26,
            ),
            CampusClassArchiveItem(
                key = dupKey,
                classId = "1B49CCF227C5CA23E06302C14D3B203A",
                className = "2024级网络空间安全1班",
                collegeName = "计算机与网络空间安全学院（软件学院）",
                courseCount = 26,
            ),
            CampusClassArchiveItem(
                key = "1B49CCE982A07919E06304C14D3B305F|1|1612|2024",
                classId = "1B49CCE982A07919E06304C14D3B305F",
                className = "2024级网络空间安全3班",
                collegeName = "计算机与网络空间安全学院（软件学院）",
                courseCount = 25,
            ),
        )

        val deduped = CampusListKeys.dedupeBy(
            items = items,
            keyOf = { it.stableKey },
            prefer = { it.courseCount },
        )

        assertEquals(2, deduped.size)
        assertEquals("2024级网络空间安全1班", deduped[0].className)
        assertEquals("2024级网络空间安全3班", deduped[1].className)
    }

    @Test
    fun dedupeBy_prefersEntryWithHigherCountAtFirstPosition() {
        val items = listOf(
            CampusClassArchiveItem(key = "k1", className = "软件1班", courseCount = 10),
            CampusClassArchiveItem(key = "k2", className = "软件2班", courseCount = 12),
            CampusClassArchiveItem(key = "k1", className = "软件1班", courseCount = 24),
        )

        val deduped = CampusListKeys.dedupeBy(
            items = items,
            keyOf = { it.stableKey },
            prefer = { it.courseCount },
        )

        assertEquals(2, deduped.size)
        assertEquals("k1", deduped[0].key)
        assertEquals(24, deduped[0].courseCount)
        assertEquals("k2", deduped[1].key)
    }

    @Test
    fun unique_appendsIndexSoEvenDuplicateOrBlankKeysNeverCollide() {
        val dupKeys = listOf("", "", "same-key", "same-key")
        val renderedKeys = dupKeys.mapIndexed { index, key -> CampusListKeys.unique(key, index) }

        assertEquals(dupKeys.size, renderedKeys.toSet().size)
        assertNotEquals(renderedKeys[0], renderedKeys[1])
        assertNotEquals(renderedKeys[2], renderedKeys[3])
    }

    @Test
    fun roomSummaryStableKey_distinguishesSameRoomAcrossCampusesAndDeduplicatesIdentical() {
        val rooms = listOf(
            CampusRoomSummary(roomName = "101", campus = "旗山校区", building = "笃行楼", slotCount = 8),
            CampusRoomSummary(roomName = "101", campus = "仓山校区", building = "笃行楼", slotCount = 6),
            CampusRoomSummary(roomName = "101", campus = "旗山校区", building = "笃行楼", slotCount = 14),
        )

        val deduped = CampusListKeys.dedupeBy(
            items = rooms,
            keyOf = { it.stableKey },
            prefer = { it.slotCount },
        )

        assertEquals(2, deduped.size)
        assertEquals(14, deduped[0].slotCount)
        assertEquals("仓山校区", deduped[1].campus)
    }
}
