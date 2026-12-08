package com.example.mobileschedule

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.CourseTaskType
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import com.example.mobileschedule.ui.compare.FreeTimeCompareEngine
import com.example.mobileschedule.ui.compare.FreeTimeCompareScreen
import com.example.mobileschedule.ui.compare.FreeTimeCompareSelfState
import com.example.mobileschedule.ui.compare.PeerSchedule
import com.example.mobileschedule.ui.compare.PeerSlot
import com.example.mobileschedule.ui.schedule.ScheduleOverrideSheet
import com.example.mobileschedule.ui.settings.ConfigEditorState
import com.example.mobileschedule.ui.settings.SemesterFormInput
import com.example.mobileschedule.ui.settings.SettingsConfigScreen
import com.example.mobileschedule.ui.tasks.TaskCenterScreen
import com.example.mobileschedule.ui.tasks.TaskCenterUiState
import com.example.mobileschedule.ui.tasks.UnifiedTaskItem
import com.example.mobileschedule.ui.theme.MobileScheduleTheme
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Phase4FjnuFeaturesUiTest {

    @get:Rule
    val compose = createComposeRule()

    private val monday = LocalDate.of(2026, 9, 7)

    @Test
    fun settingsConfigAppliesFjnuStandardTwelveSectionPreset() {
        var latestInput = SemesterFormInput(displayName = "2026秋季学期", firstWeekDate = monday)
        compose.setContent {
            var input by remember { mutableStateOf(latestInput) }
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.FJNU_CRIMSON) {
                SettingsConfigScreen(
                    state = ConfigEditorState.Editing(null, 0, SemesterFormInput(), input),
                    onInputChange = {
                        input = it
                        latestInput = it
                    },
                    onSave = {},
                    onConfirmImpact = {},
                    onDismissImpact = {},
                    onBack = {},
                )
            }
        }

        compose.onNodeWithTag("apply_fjnu_preset").performScrollTo().assertIsDisplayed().performClick()
        compose.runOnIdle {
            assertEquals("12", latestInput.totalSections)
            assertEquals(true, latestInput.timesEnabled)
            assertEquals("08:20", latestInput.sectionTimes[1]?.start)
            assertEquals("22:00", latestInput.sectionTimes[12]?.end)
        }
        saveSyntheticScreenshot(
            "phase4-fjnu-12section-preset.png",
            compose.onNodeWithTag("config_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun globalTaskCenterFiltersAndCreatesGeneralCampusTasks() {
        var addedTitle: String? = null
        val nowMillis = System.currentTimeMillis()
        val items = listOf(
            UnifiedTaskItem(
                id = 1L, isCampusTask = false, title = "高等数学第三章习题", content = "纸质提交",
                sourceLabel = "高等数学", deadlineEpochMillis = nowMillis + 43_200_000L,
                type = CourseTaskType.HOMEWORK, isCompleted = false,
            ),
            UnifiedTaskItem(
                id = 2L, isCampusTask = true, title = "大学英语六级笔试", content = "准考证打印",
                sourceLabel = "通用校园日程", deadlineEpochMillis = nowMillis + 259_200_000L,
                type = CourseTaskType.EXAM, isCompleted = false,
            ),
        )

        compose.setContent {
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.SKY_BLUE) {
                TaskCenterScreen(
                    state = TaskCenterUiState(1L, "福建师范大学 2026秋季学期", items),
                    onBack = {},
                    onAddCampusTask = { title, _, _, _ -> addedTitle = title },
                )
            }
        }

        compose.onNodeWithTag("task_center_page").assertIsDisplayed()
        compose.onNodeWithTag("unified_task_false_1").assertIsDisplayed()
        compose.onNodeWithTag("unified_task_true_2").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase4-task-center-all.png",
            compose.onNodeWithTag("task_center_page").captureToImage().asAndroidBitmap(),
        )

        // Filter by EXAM
        compose.onNodeWithTag("task_filter_EXAM").performClick()
        compose.onNodeWithTag("unified_task_true_2").assertIsDisplayed()
        compose.onNodeWithTag("unified_task_false_1").assertDoesNotExist()

        // Create new campus task
        compose.onNodeWithTag("task_center_add").performClick()
        compose.onNodeWithTag("campus_task_dialog").assertIsDisplayed()
        compose.onNodeWithTag("campus_task_title_input").performTextInput("旗山校区体测预约")
        compose.onNodeWithTag("campus_task_save").performClick()
        assertEquals("旗山校区体测预约", addedTitle)
    }

    @Test
    fun scheduleOverrideSheetDisplaysHolidayAndMakeupRules() {
        val rules = listOf(
            ScheduleOverride(1L, 1L, ScheduleOverrideType.HOLIDAY_OFF, sourceDate = LocalDate.of(2026, 10, 1), reason = "国庆放假"),
            ScheduleOverride(2L, 1L, ScheduleOverrideType.MAKEUP_DAY, sourceDate = LocalDate.of(2026, 10, 10), mappedDate = LocalDate.of(2026, 10, 7), reason = "周六补周三课"),
        )
        compose.setContent {
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.STAR_TEAL) {
                ScheduleOverrideSheet(
                    isOpen = true,
                    semesterId = 1L,
                    overrides = rules,
                    today = monday,
                    onAddHolidayOff = { _, _ -> },
                    onAddMakeupDay = { _, _, _ -> },
                    onDeleteOverride = {},
                    onDismiss = {},
                )
            }
        }

        compose.onNodeWithTag("schedule_override_sheet").assertIsDisplayed()
        compose.onNodeWithTag("override_item_1").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("override_item_2").performScrollTo().assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase4-override-sheet.png",
            compose.onNodeWithTag("schedule_override_sheet").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun freeTimeCompareScreenRendersHeatmapAndRecommendations() {
        val selfCourse = CourseArrangement(
            1L, 1L, "高等数学", "张教授", "知明1-101", 1, 1, 2, (1..16).toSet(), CourseOrigin.Manual,
        )
        val self = FreeTimeCompareEngine.fromSelfArrangements("我（2026秋）", listOf(selfCourse))
        val peer = PeerSchedule(
            id = "peer_1",
            ownerName = "舍友小陈",
            arrangements = listOf(
                PeerSlot("大学物理", 1, 1, 2, (1..16).toSet()),
                PeerSlot("大学英语", 3, 3, 4, (1..16).toSet()),
            ),
        )

        var mode by mutableStateOf(AppThemeMode.LIGHT)
        compose.setContent {
            MobileScheduleTheme(themeMode = mode, themeColor = AppThemeColor.DUSK_VIOLET) {
                FreeTimeCompareScreen(
                    selfState = FreeTimeCompareSelfState(selfSchedule = self, totalWeeks = 18, totalSections = 8),
                    peers = listOf(peer),
                    onBack = {},
                )
            }
        }

        compose.onNodeWithTag("compare_page").assertIsDisplayed()
        compose.onNodeWithTag("compare_free_summary").assertIsDisplayed()
        compose.onNodeWithTag("compare_heatmap_grid").performScrollTo().assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase4-free-time-compare.png",
            compose.onNodeWithTag("compare_page").captureToImage().asAndroidBitmap(),
        )
        compose.runOnIdle { mode = AppThemeMode.DARK }
        compose.onNodeWithTag("compare_heatmap_grid").assertIsDisplayed()
        saveSyntheticScreenshot(
            "compare-dark-violet.png",
            compose.onNodeWithTag("compare_page").captureToImage().asAndroidBitmap(),
        )
    }
}
