package com.example.mobileschedule

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.mobileschedule.data.campus.CampusDiagnostics
import com.example.mobileschedule.data.campus.CampusQueryResult
import com.example.mobileschedule.data.campus.CampusQueryReasons
import com.example.mobileschedule.data.campus.CampusRoom
import com.example.mobileschedule.data.campus.RoomAvailability
import com.example.mobileschedule.data.campus.RoomCoverage
import com.example.mobileschedule.data.campus.RoomQueryHit
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import com.example.mobileschedule.ui.campus.RoomFinderScreen
import com.example.mobileschedule.ui.campus.RoomFinderStatus
import com.example.mobileschedule.ui.campus.RoomFinderUiState
import com.example.mobileschedule.ui.theme.MobileScheduleTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RoomFinderUiTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun emptySnapshotOffersCloudSync() {
        compose.setContent {
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.FJNU_CRIMSON) {
                RoomFinderScreen(
                    state = RoomFinderUiState(status = RoomFinderStatus.Empty),
                    onBack = {},
                    onSync = {},
                    onCampus = {},
                    onBuilding = {},
                    onToggleCategory = {},
                    onWeek = {},
                    onDay = {},
                    onSectionStart = {},
                    onSectionEnd = {},
                    onQuery = {},
                    onToggleDiagnostics = {},
                    onToggleOccupied = {},
                )
            }
        }
        compose.onNodeWithText("还没有校园数据").assertIsDisplayed()
        compose.onNodeWithTag("room_finder_sync").assertIsDisplayed()
        compose.onNodeWithText("同步校园数据").assertIsDisplayed()
        saveSyntheticScreenshot(
            "campus-room-finder-empty.png",
            compose.onNodeWithTag("room_finder_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun resultsShowFreeRoomsAndInsufficientReasons() {
        val room = CampusRoom("r1", "致广1-201", "旗山校区", "致广楼", "普通教室", 60, RoomCoverage.CONFIRMED)
        val bare = CampusRoom("r2", "未知教室", "旗山校区", "致广楼", "普通教室", null, RoomCoverage.NO_SCHEDULE_COVERAGE)
        val state = RoomFinderUiState(
            status = RoomFinderStatus.Ready,
            snapshotLabel = "2026-2027 学年 第1学期",
            digestPrefix = "50A84816",
            importedAt = "2026-11-30T12:00:00Z",
            selectedCampus = "旗山校区",
            campuses = listOf("旗山校区", "仓山校区"),
            categoryChoices = listOf("普通教室", "多媒体教室"),
            selectedCategories = setOf("普通教室", "多媒体教室"),
            week = "14",
            dayOfWeek = 1,
            sectionStart = "3",
            sectionEnd = "4",
            verifiedWeekLabel = "已核定周次第 1–19 周",
            scopeNote = "个人调休已改写这一天的课表。校园占用仍按快照里的教学周和星期计算，这一天的校园排课来源待核验。",
            result = CampusQueryResult(
                matched = listOf(
                    RoomQueryHit(room, RoomAvailability.FREE_IN_SNAPSHOT, null, emptyList(), listOf(3, 4)),
                ),
                insufficient = listOf(
                    RoomQueryHit(bare, RoomAvailability.INSUFFICIENT, CampusQueryReasons.NO_COVERAGE, emptyList(), emptyList()),
                ),
                insufficientReasonCounts = mapOf(CampusQueryReasons.NO_COVERAGE to 1),
                scopeNote = null,
            ),
            diagnostics = CampusDiagnostics(
                classDirectoryCount = 2,
                uniqueDirectoryKeys = 2,
                timetableCount = 2,
                timetablesWithCourses = 1,
                timetablesWithoutCourses = 1,
                courseRows = 1,
                skippedCourseRows = 0,
                uniqueTimetableKeys = 2,
                duplicateKeys = emptyList(),
                timetableExportsTjkbzxsdm = false,
                recordsAwaitingClassVerification = 0,
                placeCombinations = 1,
                uniquePlaceMatches = 1,
                ambiguousPlaces = emptyList(),
                unmatchedPlaces = emptyList(),
                normalizationAssists = emptyList(),
                rawCellsOnlyInTimetable = 0,
                rawCellsOnlyInUsage = 0,
                normalizedCellCount = 1,
                normalizedCellsMatch = true,
                roomIndexedCellCount = 1,
                observedWeeks = (1..19).toList(),
                observedSections = (1..12).toList(),
                commonTeachingWeekMax = 19,
                sourceTermConsistent = true,
                emptyTimetableImpact = "有 1 条班级课表未返回课程，这些班级不产生占用格，也不会把场地标成有排课。",
                calendarNote = "来源未附带校历。",
            ),
        )
        compose.setContent {
            var screenState by remember { mutableStateOf(state) }
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.FJNU_CRIMSON) {
                RoomFinderScreen(
                    state = screenState,
                    onBack = {},
                    onSync = {},
                    onCampus = {},
                    onBuilding = {},
                    onToggleCategory = {},
                    onWeek = {},
                    onDay = {},
                    onSectionStart = {},
                    onSectionEnd = {},
                    onQuery = {},
                    onToggleDiagnostics = { screenState = screenState.copy(showDiagnostics = !screenState.showDiagnostics) },
                    onToggleOccupied = {},
                )
            }
        }
        val list = compose.onNodeWithTag("room_finder_list")
        compose.onNodeWithTag("room_finder_sync").assertIsDisplayed()
        compose.onNodeWithText("检查更新").assertIsDisplayed()
        list.performScrollToNode(hasText("未见排课 1 间"))
        compose.onNodeWithTag("room_finder_free_count").assertIsDisplayed()
        list.performScrollToNode(hasText("致广1-201"))
        compose.onNodeWithText("致广1-201").assertIsDisplayed()
        compose.onNodeWithText("快照未见排课").assertIsDisplayed()
        saveSyntheticScreenshot(
            "campus-room-finder-results.png",
            compose.onNodeWithTag("room_finder_page").captureToImage().asAndroidBitmap(),
        )
        list.performScrollToNode(hasText("数据不足 1 间"))
        compose.onNodeWithTag("room_finder_insufficient").assertIsDisplayed()
        list.performScrollToNode(hasText("个人调休已改写这一天的课表。校园占用仍按快照里的教学周和星期计算，这一天的校园排课来源待核验。"))
        compose.onNodeWithTag("room_finder_scope").assertIsDisplayed()
        list.performScrollToNode(hasText("数据说明"))
        compose.onNodeWithTag("room_finder_diagnostics_toggle").performClick()
        list.performScrollToNode(hasText("有 1 条班级课表未返回课程，这些班级不产生占用格，也不会把场地标成有排课。"))
        compose.onNodeWithText("有 1 条班级课表未返回课程，这些班级不产生占用格，也不会把场地标成有排课。").assertIsDisplayed()
    }
}
