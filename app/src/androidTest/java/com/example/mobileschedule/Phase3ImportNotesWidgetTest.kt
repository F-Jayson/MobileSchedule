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
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.mobileschedule.data.importer.ParsedZhengfangSchedule
import com.example.mobileschedule.data.importer.ZhengfangOnlineRead
import com.example.mobileschedule.data.importer.toPreviewSummary
import com.example.mobileschedule.data.model.CompletenessStatus
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseDetail
import com.example.mobileschedule.data.model.CourseNote
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.SourceScope
import com.example.mobileschedule.data.rules.ImportValidator
import com.example.mobileschedule.ui.importentry.OnlineImportPreviewScreen
import com.example.mobileschedule.ui.importentry.OnlineImportPreviewState
import com.example.mobileschedule.ui.importentry.ZhengfangOnlineReadScreen
import com.example.mobileschedule.ui.schedule.CourseDetailSheet
import com.example.mobileschedule.ui.schedule.CourseDetailUiState
import com.example.mobileschedule.ui.settings.ScheduleManagementScreen
import com.example.mobileschedule.ui.settings.SettingsHomeUiState
import com.example.mobileschedule.ui.theme.MobileScheduleTheme
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Phase3ImportNotesWidgetTest {

    @get:Rule
    val compose = createComposeRule()

    private val monday = LocalDate.of(2026, 9, 7)
    private val config = SemesterConfig(monday, 18, 12, emptyList(), 1L)

    @Test
    fun courseDetailSheetSupportsQuickColorPickerAndPersistentNotesForImportedCourses() {
        val importedCourse = CourseArrangement(
            id = 101L,
            semesterId = 1L,
            name = "高等数学",
            teacher = "张教授",
            location = "知明1-101",
            dayOfWeek = 1,
            startSection = 1,
            endSection = 2,
            weeks = (1..16).toSet(),
            origin = CourseOrigin.SchoolImport(SourceScope("fjnu", "zhengfang", "2026-1"), "b1", "e1"),
        )
        var pickedColor: Int? = null
        var savedNoteText: String? = null

        compose.setContent {
            var currentNote by remember {
                mutableStateOf<CourseNote?>(
                    CourseNote(1L, 1L, "高等数学", "QQ群：88421099 · 平时分 40% + 期末 60%", 3)
                )
            }
            MobileScheduleTheme {
                CourseDetailSheet(
                    state = CourseDetailUiState.Ready(
                        detail = CourseDetail(importedCourse, "2026秋季学期", null, null),
                        sourceTermLabel = "2026-2027 学年第1学期",
                        note = currentNote,
                    ),
                    onDismiss = {},
                    onChangeCourseColor = { _, _, colorIdx ->
                        pickedColor = colorIdx
                        currentNote = (currentNote ?: CourseNote(0L, 1L, "高等数学")).copy(customColorIndex = colorIdx)
                    },
                    onSaveCourseNote = { _, _, text ->
                        savedNoteText = text
                        currentNote = (currentNote ?: CourseNote(0L, 1L, "高等数学")).copy(noteText = text)
                    },
                )
            }
        }

        // Quick 8-swatch color picker works for imported courses
        compose.onNodeWithTag("detail_color_picker").assertIsDisplayed()
        compose.onNodeWithTag("detail_color_5").performClick()
        assertEquals(5, pickedColor)

        // Persistent note card is visible
        compose.onNodeWithTag("detail_note_section").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("detail_note_content").assertTextContains("88421099", substring = true)
        saveSyntheticScreenshot(
            "phase3-course-detail-color-notes.png",
            compose.onNodeWithTag("course_detail").captureToImage().asAndroidBitmap(),
        )

        // Open edit note dialog and update text
        compose.onNodeWithTag("detail_edit_note").performClick()
        compose.onNodeWithTag("detail_note_dialog").assertIsDisplayed()
        compose.onNodeWithTag("detail_note_input").performTextReplacement("新群号 996655 · 需带习题册")
        compose.onNodeWithTag("detail_note_save").performClick()
        assertEquals("新群号 996655 · 需带习题册", savedNoteText)
    }

    @Test
    fun zhengfangOnlineReadHasCollapsibleControlsAndRefreshButton() {
        compose.setContent {
            MobileScheduleTheme {
                ZhengfangOnlineReadScreen(
                    targetSemesterId = 1L,
                    onExit = {},
                    initialUrl = "about:blank",
                    previewState = OnlineImportPreviewState.Idle,
                    onPreparePreview = {},
                    onInvalidatePreview = {},
                )
            }
        }

        compose.onNodeWithTag("online_refresh").assertIsDisplayed()
        compose.onNodeWithTag("online_toggle_controls").assertIsDisplayed()
        compose.onNodeWithTag("online_year").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase3-zhengfang-read-expanded.png",
            compose.onNodeWithTag("online_read_page").captureToImage().asAndroidBitmap(),
        )

        // Collapse controls to maximize WebView viewport
        compose.onNodeWithTag("online_toggle_controls").performClick()
        compose.onNodeWithTag("online_year").assertDoesNotExist()
        saveSyntheticScreenshot(
            "phase3-zhengfang-read-collapsed.png",
            compose.onNodeWithTag("online_read_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun importPreviewShowsDashboardFriendlySemesterNameAndMiniWeekGrid() {
        val raw = """{"xsxx":{"XNM":"2026","XQM":"3","XNMC":"2026-2027","XQMMC":"1"},"sjkList":[],"kbList":[{"kcmc":"高等数学","xm":"张教授","cdmc":"知明1-101","jc":"1-2节","xqj":"1","zcd":"1-16周","xnm":"2026","xqm":"3"},{"kcmc":"软件工程","xm":"王老师","cdmc":"笃行2-305","jc":"3-4节","xqj":"3","zcd":"1-16周","xnm":"2026","xqm":"3"},{"kcmc":"大学英语","xm":"陈老师","cdmc":"文科楼204","jc":"5-6节","xqj":"5","zcd":"1-16周","xnm":"2026","xqm":"3"}]}"""
        val source = ZhengfangOnlineRead.parse(raw, 7, ZhengfangOnlineRead.selectTerm("2026", 1)!!)
        val parsed = ParsedZhengfangSchedule(
            source.request.copy(
                completeness = source.request.completeness.copy(
                    status = CompletenessStatus.VERIFIED_FULL,
                    pageIndicesRead = listOf(0),
                    expectedPageCount = 1,
                    reportedSourceTotalCount = 3,
                    basis = "synthetic fixture",
                )
            ),
            source.parsedRowCount,
            source.diagnostics,
        )
        val common = ImportValidator.buildPreview("p3-preview", parsed.request, config, null, 0)
        val ready = OnlineImportPreviewState.Ready(parsed.toPreviewSummary(common))

        compose.setContent {
            MobileScheduleTheme {
                OnlineImportPreviewScreen(
                    state = ready,
                    onBack = {},
                    onReadAgain = {},
                    targetSemesterName = "福建师范大学 2026秋季学期",
                )
            }
        }

        compose.onNodeWithTag("preview_stat_dashboard").assertIsDisplayed()
        compose.onNodeWithTag("preview_target_semester").assertTextContains("福建师范大学 2026秋季学期", substring = true)
        compose.onNodeWithTag("preview_mode_grid").performScrollTo().performClick()
        compose.onNodeWithTag("preview_mini_grid").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase3-import-preview-mini-grid.png",
            compose.onNodeWithTag("online_import_preview").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun scheduleManagementRendersStreamlinedSemesterCards() {
        val sem1 = Semester(1L, "2026-2027学年 第一学期", emptySet(), config)
        val sem2 = Semester(2L, "2025-2026学年 第二学期", emptySet(), config)
        compose.setContent {
            MobileScheduleTheme {
                ScheduleManagementScreen(
                    state = SettingsHomeUiState.Ready(listOf(sem1, sem2), activeId = 1L),
                )
            }
        }
        compose.onNodeWithTag("settings_edit_1").performScrollTo().assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase3-schedule-management-cards.png",
            compose.onNodeWithTag("schedule_management_page").captureToImage().asAndroidBitmap(),
        )
    }
}
