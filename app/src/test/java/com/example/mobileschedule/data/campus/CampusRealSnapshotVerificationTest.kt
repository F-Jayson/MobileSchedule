package com.example.mobileschedule.data.campus

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

class CampusRealSnapshotVerificationTest {
    @Test
    fun real2026Term1MatchesTheReviewedBaseline() {
        val directory = File(System.getProperty("campus.source.dir") ?: "F:/@Other/classcheck/zfn_api/out")
        assumeTrue(directory.resolve("timetables-2026-1.jsonl").isFile)
        val bundle = CampusSourceReader.read(directory)
        assertEquals(
            mapOf(
                "school-2026-1.json" to "6305BA3B88903BDA28A968260AD1953A17798FC555650B609F29F15FFA18727F",
                "timetables-2026-1.jsonl" to "E85125F316BFA2F8A970C052820BC75F4A9A4F6B5B7C0CCE9641072778F439BA",
                "rooms-2026-1.json" to "50A848163C5304951812265465DDD611212337C26AA86A083B30623B3B68794E",
                "room-usage-2026-1.json" to "E1F7C4D20C934F38E05860C26B02B46A49F45D2EAC4ADC4DAAC05FBCB2BFA816",
            ),
            bundle.sourceFingerprints,
        )
        val snapshot = CampusIndexBuilder.build(bundle)
        val again = CampusIndexBuilder.build(bundle)
        assertEquals(snapshot.sourceDigest, again.sourceDigest)
        val diagnostics = snapshot.diagnostics
        assertEquals(706, diagnostics.classDirectoryCount)
        assertEquals(702, diagnostics.uniqueDirectoryKeys)
        assertEquals(702, diagnostics.uniqueTimetableKeys)
        assertEquals(619, diagnostics.timetablesWithCourses)
        assertEquals(87, diagnostics.timetablesWithoutCourses)
        assertEquals(14373, diagnostics.courseRows)
        assertEquals(0, diagnostics.skippedCourseRows)
        assertEquals(134005, diagnostics.normalizedCellCount)
        assertEquals(542, diagnostics.rawCellsOnlyInTimetable)
        assertEquals(542, diagnostics.rawCellsOnlyInUsage)
        assertEquals(true, diagnostics.normalizedCellsMatch)
        assertEquals(583, diagnostics.placeCombinations)
        assertEquals(578, diagnostics.uniquePlaceMatches)
        assertEquals(3, diagnostics.ambiguousPlaces.size)
        assertEquals(2, diagnostics.unmatchedPlaces.size)
        assertEquals(4, diagnostics.duplicateKeys.size)
        assertTrue(diagnostics.duplicateKeys.all { it.coursesDiffer })
        assertTrue(!diagnostics.timetableExportsTjkbzxsdm)
        assertEquals(8, diagnostics.recordsAwaitingClassVerification)
        assertTrue(14 in snapshot.verifiedWeeks)
        assertTrue(20 in snapshot.retainedUnverifiedWeeks)
        assertTrue(22 in snapshot.retainedUnverifiedWeeks)
        assertTrue(diagnostics.emptyTimetableImpact.contains("87"))

        val outcome = CampusRoomQueryRules.query(
            snapshot,
            CampusRoomQuery(
                campus = "旗山校区",
                week = 14,
                dayOfWeek = 1,
                sections = listOf(3, 4),
            ),
        ) as CampusQueryOutcome.Ready
        assertEquals(45, outcome.result.freeCount)
        assertEquals(62, outcome.result.occupiedCount)
        assertEquals(110, outcome.result.insufficient.size)
        assertEquals(217, outcome.result.matched.size + outcome.result.insufficient.size)
        assertTrue(outcome.result.insufficientReasonCounts.keys.all {
            it == CampusQueryReasons.NO_COVERAGE || it == CampusQueryReasons.AMBIGUOUS
        })

        val encoded = CampusSnapshotCodec.encode(snapshot)
        assertEquals(snapshot, CampusSnapshotCodec.decode(encoded))
        val output = directory.resolve("campus-snapshot-2026-1.json")
        output.writeText(encoded, Charsets.UTF_8)
        assertEquals(snapshot.sourceDigest, CampusSnapshotCodec.decode(output.readText(Charsets.UTF_8)).sourceDigest)
    }
}
