package com.example.mobileschedule

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasTestTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.mobileschedule.data.model.ActiveWeek
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.CourseStatus
import com.example.mobileschedule.data.model.CourseTask
import com.example.mobileschedule.data.model.CourseTaskType
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterConfig
import com.example.mobileschedule.data.model.SourceScope
import com.example.mobileschedule.data.model.TodayCourseItem
import com.example.mobileschedule.data.model.TodaySchedule
import com.example.mobileschedule.data.model.WeekPosition
import com.example.mobileschedule.data.model.WeekSchedule
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import com.example.mobileschedule.ui.schedule.ScheduleDisplayOptions
import com.example.mobileschedule.ui.schedule.ScheduleDisplaySettingsScreen
import com.example.mobileschedule.ui.schedule.ScheduleScreen
import com.example.mobileschedule.ui.schedule.ScheduleUiState
import com.example.mobileschedule.ui.schedule.WeekendDisplayMode
import com.example.mobileschedule.ui.theme.MobileScheduleTheme
import com.example.mobileschedule.ui.today.TodayScreen
import com.example.mobileschedule.ui.today.TodayTaskPreview
import com.example.mobileschedule.ui.today.TodayUiState
import com.example.mobileschedule.ui.today.countdown.CountdownCategory
import com.example.mobileschedule.ui.today.countdown.CountdownTarget
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Phase2ScheduleTodayUxTest {

    @get:Rule
    val compose = createComposeRule()

    private val monday = LocalDate.of(2026, 9, 7)
    private val config = SemesterConfig(monday, 18, 10, emptyList(), 1L)
    private val semester = Semester(1L, "福建师范大学 2026秋季学期", emptySet(), config)
    private val scope = SourceScope("fjnu", "zhengfang", "2026-2027-1")

    private val sampleCourses = listOf(
        CourseArrangement(
            id = 1L, semesterId = 1L, name = "高等数学", teacher = "张教授", location = "知明1-101",
            dayOfWeek = 1, startSection = 1, endSection = 2, weeks = (1..16).toSet(),
            origin = CourseOrigin.SchoolImport(scope, "b1", "e1"),
        ),
        CourseArrangement(
            id = 2L, semesterId = 1L, name = "面向对象程序设计", teacher = "王老师", location = "笃行2-305",
            dayOfWeek = 1, startSection = 5, endSection = 6, weeks = (1..16).toSet(),
            origin = CourseOrigin.SchoolImport(scope, "b1", "e2"),
        ),
        CourseArrangement(
            id = 3L, semesterId = 1L, name = "大学英语(III)", teacher = "陈老师", location = "文科楼204",
            dayOfWeek = 3, startSection = 3, endSection = 4, weeks = (1..16).toSet(),
            origin = CourseOrigin.SchoolImport(scope, "b1", "e3"),
        ),
        CourseArrangement(
            id = 4L, semesterId = 1L, name = "计算机网络实验", teacher = "李实验师", location = "信息楼402",
            dayOfWeek = 5, startSection = 7, endSection = 8, weeks = setOf(1, 2, 3, 4),
            origin = CourseOrigin.Manual,
        ),
    )

    private val weekendCourse = CourseArrangement(
        id = 5L, semesterId = 1L, name = "创新创业实践", teacher = "林导师", location = "创客空间A1",
        dayOfWeek = 6, startSection = 3, endSection = 4, weeks = setOf(2),
        origin = CourseOrigin.Manual,
    )

    @Test
    fun singleHeaderAndInlineWeekStripAndSmartWeekendWorkEndToEnd() {
        val allCourses = sampleCourses + weekendCourse

        compose.setContent {
            var browsingWeek by remember { mutableIntStateOf(1) }
            val weekCourses = allCourses.filter { browsingWeek in it.weeks }
            val start = monday.plusWeeks((browsingWeek - 1).toLong())
            val state = ScheduleUiState.Ready(
                week = ActiveWeek(
                    semester = semester,
                    schedule = WeekSchedule(1L, browsingWeek, start, start.plusDays(6), weekCourses, allCourses),
                ),
                currentPosition = WeekPosition.InSemester(1),
                today = monday,
                unfinishedTaskCounts = mapOf(1L to 2),
            )
            MobileScheduleTheme(
                themeMode = AppThemeMode.LIGHT,
                themeColor = AppThemeColor.SKY_BLUE,
            ) {
                ScheduleScreen(
                    state = state,
                    displayOptions = ScheduleDisplayOptions(weekendDisplayMode = WeekendDisplayMode.AUTO_SMART),
                    currentTime = LocalTime.of(9, 0),
                    onPreviousWeek = { browsingWeek-- },
                    onNextWeek = { browsingWeek++ },
                    onSelectWeek = { browsingWeek = it },
                    onReturnToCurrentWeek = { browsingWeek = 1 },
                )
            }
        }

        // Week 1 has NO weekend courses -> AUTO_SMART folds to 5 wide columns
        compose.onNodeWithTag("week_title").assertTextContains("第 1 周", substring = true)
        compose.onNodeWithTag("day_5").assertIsDisplayed()
        compose.onNodeWithTag("day_6").assertDoesNotExist()
        compose.onNodeWithTag("active_section_badge_1").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase2-week-single-header-smart-5col.png",
            compose.onNodeWithTag("schedule_container").captureToImage().asAndroidBitmap(),
        )

        // Expand inline horizontal week strip and jump to week 2 (which HAS a Saturday course)
        compose.onNodeWithTag("week_title").performClick()
        compose.onNodeWithTag("week_picker").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase2-week-strip-expanded.png",
            compose.onNodeWithTag("schedule_container").captureToImage().asAndroidBitmap(),
        )

        compose.onNodeWithTag("week_option_2").performClick()
        compose.onNodeWithTag("week_title").assertTextContains("第 2 周", substring = true)
        // AUTO_SMART automatically expands to 7 columns on week 2!
        compose.onNodeWithTag("day_6").assertIsDisplayed()
        compose.onNodeWithTag("course_5").assertIsDisplayed()
        // Dynamic return_to_current pill appears
        compose.onNodeWithTag("return_to_current").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase2-week-smart-7col-return-pill.png",
            compose.onNodeWithTag("schedule_container").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun todayScreenShowsHeroProgressBreakGapTasksAndCountdownOnClassDay() {
        var toggledTaskId: Long? = null
        val courses = listOf(
            TodayCourseItem(
                arrangement = sampleCourses[0],
                startTime = LocalTime.of(8, 20),
                endTime = LocalTime.of(10, 0),
                status = CourseStatus.CURRENT,
                isNext = false,
            ),
            TodayCourseItem(
                arrangement = sampleCourses[1],
                startTime = LocalTime.of(14, 0),
                endTime = LocalTime.of(15, 40),
                status = CourseStatus.UPCOMING,
                isNext = true,
            ),
        )
        val task = CourseTask(
            id = 88L,
            courseId = 3L,
            title = "提交英语演讲提纲",
            content = "PDF上传学习通",
            deadlineEpochMillis = System.currentTimeMillis() + 86_400_000L,
            type = CourseTaskType.HOMEWORK,
        )
        val countdown = CountdownTarget(
            id = "exam_final",
            title = "期末考试周",
            shortTitle = "期末考",
            targetDate = monday.plusDays(95),
            category = CountdownCategory.EXAM,
            motto = "星光不问赶路人，时光不负有心人",
            daysRemaining = 95L,
            isPinned = true,
        )

        var palette by mutableStateOf(AppThemeColor.FJNU_CRIMSON)
        compose.setContent {
            MobileScheduleTheme(
                themeMode = AppThemeMode.LIGHT,
                themeColor = palette,
            ) {
                TodayScreen(
                    state = TodayUiState.Ready(
                        schedule = TodaySchedule.Ready(semester, 1, monday, 1, courses),
                        currentTime = LocalTime.of(9, 10),
                        countdowns = listOf(countdown),
                        primaryCountdown = countdown,
                        allUpcomingTasks = listOf(TodayTaskPreview(task, "大学英语(III)")),
                    ),
                    onToggleTaskCompletion = { id, _ -> toggledTaskId = id },
                )
            }
        }

        // Hero card with live progress bar
        compose.onNodeWithTag("today_summary_banner").assertIsDisplayed()
        compose.onNodeWithTag("today_current_progress").assertIsDisplayed()
        // Lunch break gap pill between morning and afternoon classes
        compose.onNodeWithTag("today_break_gap_1").assertIsDisplayed()
        compose.onNodeWithText("午间休息 · 4小时", substring = true).assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase2-today-timeline-hero.png",
            compose.onNodeWithTag("today_page").captureToImage().asAndroidBitmap(),
        )

        compose.runOnIdle { palette = AppThemeColor.SKY_BLUE }
        compose.onNodeWithTag("today_current_progress").assertIsDisplayed()
        saveSyntheticScreenshot(
            "today-sky-blue.png",
            compose.onNodeWithTag("today_page").captureToImage().asAndroidBitmap(),
        )

        // Scroll to bottom feed: cross-course upcoming tasks & countdown encouragement card
        compose.onNodeWithTag("today_course_list")
            .performScrollToNode(hasTestTag("today_upcoming_tasks_card"))
        compose.onNodeWithTag("today_upcoming_tasks_card").assertIsDisplayed()
        compose.onNodeWithTag("today_upcoming_task_check_88").performClick()
        assertEquals(88L, toggledTaskId)
        saveSyntheticScreenshot(
            "phase2-today-bottom-tasks-countdown.png",
            compose.onNodeWithTag("today_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun todayScreenShowsTomorrowPreviewAfterClassesFinish() {
        val finishedCourse = TodayCourseItem(
            arrangement = sampleCourses[0],
            startTime = LocalTime.of(8, 20),
            endTime = LocalTime.of(10, 0),
            status = CourseStatus.PAST,
            isNext = false,
        )
        compose.setContent {
            MobileScheduleTheme(
                themeMode = AppThemeMode.DARK,
                themeColor = AppThemeColor.STAR_TEAL,
            ) {
                TodayScreen(
                    state = TodayUiState.Ready(
                        schedule = TodaySchedule.Ready(semester, 1, monday, 1, listOf(finishedCourse)),
                        currentTime = LocalTime.of(19, 30),
                        tomorrowCourses = listOf(sampleCourses[2], sampleCourses[3]),
                    ),
                )
            }
        }

        compose.onNodeWithTag("today_summary_banner").assertIsDisplayed()
        compose.onNodeWithTag("today_tomorrow_preview").assertIsDisplayed()
        compose.onNodeWithText("明日预告").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase2-today-dark-tomorrow-preview.png",
            compose.onNodeWithTag("today_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun displaySettingsAllowsSelectingSmartWeekendMode() {
        compose.setContent {
            var options by remember { mutableStateOf(ScheduleDisplayOptions()) }
            MobileScheduleTheme(themeMode = AppThemeMode.LIGHT, themeColor = AppThemeColor.SKY_BLUE) {
                ScheduleDisplaySettingsScreen(
                    options = options,
                    onOptionsChange = { options = it },
                    onBack = {},
                )
            }
        }

        compose.onNodeWithTag("display_weekend_mode_AUTO_SMART").assertIsDisplayed().performClick()
        saveSyntheticScreenshot(
            "phase2-display-settings-smart-weekend.png",
            compose.onNodeWithTag("display_settings_page").captureToImage().asAndroidBitmap(),
        )
    }
}
