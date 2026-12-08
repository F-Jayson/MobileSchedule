package com.example.mobileschedule.data.rules

import com.example.mobileschedule.data.model.ArrangementDraft
import com.example.mobileschedule.data.model.CourseArrangement
import com.example.mobileschedule.data.model.CourseOrigin
import com.example.mobileschedule.data.model.RuleIssue
import com.example.mobileschedule.data.model.RuleIssueCode
import com.example.mobileschedule.data.model.SectionTime
import com.example.mobileschedule.data.model.SemesterConfigDraft
import java.io.File
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 黑盒用例设计的可执行记录。
 * 模块一预言来自学期配置需求：名称去空白后非空，开学日必须为周一，
 * 周次闭区间 [1,60]，节次闭区间 [1,99]，节次时间要么为空，要么条数、顺序、分钟精度、
 * 起止先后和相邻不重叠同时成立。
 * 模块二预言来自冲突判定公式：星期相同、节次区间重叠、周次交集非空，三者同时成立才算冲突。
 */
class BlackBoxCaseDesignTest {
    @Test fun module1SemesterConfigValidation() {
        assertEquals(DayOfWeek.MONDAY, monday.dayOfWeek)

        recordConfig("M1-EC-01", "等价类划分", "名称=2026-2027学年第一学期；开学日=2026-09-07；周次=18；节次=12；节次时间=空", "通过",
            config())
        recordConfig("M1-EC-02", "等价类划分", "名称=“  秋季学期  ”（首尾空格）；其余同典型值", "通过",
            config(name = "  秋季学期  "))
        recordConfig("M1-EC-03", "等价类划分", "名称=空字符串", "DISPLAY_NAME_REQUIRED",
            config(name = ""))
        recordConfig("M1-EC-04", "等价类划分", "名称=三个空格", "DISPLAY_NAME_REQUIRED",
            config(name = "   "))
        recordConfig("M1-EC-05", "等价类划分", "开学日=2026-09-08（周二）", "FIRST_DAY_NOT_MONDAY",
            config(day = LocalDate.of(2026, 9, 8)))
        recordConfig("M1-EC-06", "等价类划分", "周次=-5", "TOTAL_WEEKS_OUT_OF_RANGE",
            config(weeks = -5))
        recordConfig("M1-EC-07", "等价类划分", "周次=80", "TOTAL_WEEKS_OUT_OF_RANGE",
            config(weeks = 80))
        recordConfig("M1-EC-08", "等价类划分", "节次=-3", "TOTAL_SECTIONS_OUT_OF_RANGE",
            config(sections = -3))
        recordConfig("M1-EC-09", "等价类划分", "节次=120", "TOTAL_SECTIONS_OUT_OF_RANGE",
            config(sections = 120))
        recordConfig("M1-EC-10", "等价类划分", "节次=2；时间=08:00-08:45、08:55-09:40", "通过",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45), slot(2, 8, 55, 9, 40))))
        recordConfig("M1-EC-11", "等价类划分", "节次=2；只给出第1节 08:00-08:45", "TIMES_INCOMPLETE",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45))))
        recordConfig("M1-EC-12", "等价类划分", "节次=2；时间顺序为第2节08:00-08:45、第1节08:45-09:30", "SECTION_ORDER_INVALID@1,SECTION_ORDER_INVALID@2",
            config(sections = 2, times = listOf(slot(2, 8, 0, 8, 45), slot(1, 8, 45, 9, 30))))
        recordConfig("M1-EC-13", "等价类划分", "节次=1；开始时间=08:00:01", "TIME_NOT_MINUTE_PRECISE@1",
            config(sections = 1, times = listOf(SectionTime(1, LocalTime.of(8, 0, 1), LocalTime.of(8, 45)))))
        recordConfig("M1-EC-14", "等价类划分", "节次=1；时间=09:00-08:00", "TIME_RANGE_INVALID@1",
            config(sections = 1, times = listOf(slot(1, 9, 0, 8, 0))))
        recordConfig("M1-EC-15", "等价类划分", "节次=2；08:00-09:00与08:30-09:30重叠", "TIME_OVERLAP@2",
            config(sections = 2, times = listOf(slot(1, 8, 0, 9, 0), slot(2, 8, 30, 9, 30))))

        recordConfig("M1-BV-01", "边界值分析", "周次=0（下点之外）", "TOTAL_WEEKS_OUT_OF_RANGE", config(weeks = 0))
        recordConfig("M1-BV-02", "边界值分析", "周次=1（下点）", "通过", config(weeks = 1))
        recordConfig("M1-BV-03", "边界值分析", "周次=2（下点之内）", "通过", config(weeks = 2))
        recordConfig("M1-BV-04", "边界值分析", "周次=59（上点之内）", "通过", config(weeks = 59))
        recordConfig("M1-BV-05", "边界值分析", "周次=60（上点）", "通过", config(weeks = 60))
        recordConfig("M1-BV-06", "边界值分析", "周次=61（上点之外）", "TOTAL_WEEKS_OUT_OF_RANGE", config(weeks = 61))
        recordConfig("M1-BV-07", "边界值分析", "节次=0（下点之外）", "TOTAL_SECTIONS_OUT_OF_RANGE", config(sections = 0))
        recordConfig("M1-BV-08", "边界值分析", "节次=1（下点）", "通过", config(sections = 1))
        recordConfig("M1-BV-09", "边界值分析", "节次=2（下点之内）", "通过", config(sections = 2))
        recordConfig("M1-BV-10", "边界值分析", "节次=98（上点之内）", "通过", config(sections = 98))
        recordConfig("M1-BV-11", "边界值分析", "节次=99（上点）", "通过", config(sections = 99))
        recordConfig("M1-BV-12", "边界值分析", "节次=100（上点之外）", "TOTAL_SECTIONS_OUT_OF_RANGE", config(sections = 100))
        recordConfig("M1-BV-13", "边界值分析", "节次=1；时长1分钟 08:00-08:01", "通过",
            config(sections = 1, times = listOf(slot(1, 8, 0, 8, 1))))
        recordConfig("M1-BV-14", "边界值分析", "节次=1；开始时间等于结束时间 08:00-08:00", "TIME_RANGE_INVALID@1",
            config(sections = 1, times = listOf(slot(1, 8, 0, 8, 0))))
        recordConfig("M1-BV-15", "边界值分析", "节次=2；后一节开始等于前一节结束 08:45", "通过",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45), slot(2, 8, 45, 9, 30))))
        recordConfig("M1-BV-16", "边界值分析", "节次=2；后一节开始比前一节结束早1分钟 08:44", "TIME_OVERLAP@2",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45), slot(2, 8, 44, 9, 30))))

        recordConfig("M1-EG-01", "错误推测", "名称=两个全角空格", "DISPLAY_NAME_REQUIRED",
            config(name = "\u3000\u3000"))
        recordConfig("M1-EG-02", "错误推测", "名称=200个“课”字", "通过",
            config(name = "课".repeat(200)))
        recordConfig("M1-EG-03", "错误推测", "名称=“秋季”与“学期”之间有一个换行", "通过",
            config(name = "秋季\n学期"))
        recordConfig("M1-EG-04", "错误推测", "开学日=2026-09-06（周日）", "FIRST_DAY_NOT_MONDAY",
            config(day = LocalDate.of(2026, 9, 6)))
        recordConfig("M1-EG-05", "错误推测", "节次=1；跨夜时间 22:00-08:00", "TIME_RANGE_INVALID@1",
            config(sections = 1, times = listOf(slot(1, 22, 0, 8, 0))))
        recordConfig("M1-EG-06", "错误推测", "节次=1；结束时间带1纳秒", "TIME_NOT_MINUTE_PRECISE@1",
            config(sections = 1, times = listOf(SectionTime(1, LocalTime.of(8, 0), LocalTime.of(8, 45, 0, 1)))))
        recordConfig("M1-EG-07", "错误推测", "节次=1；节次号写成0", "SECTION_ORDER_INVALID@0",
            config(sections = 1, times = listOf(slot(0, 8, 0, 8, 45))))
        recordConfig("M1-EG-08", "错误推测", "节次=2；两条时间的节次号都写成1", "SECTION_ORDER_INVALID@1",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45), slot(1, 8, 45, 9, 30))))
        recordConfig(
            "M1-EG-09",
            "错误推测",
            "节次=2；额外给出第3节",
            "SECTION_ORDER_INVALID@3,TIMES_INCOMPLETE",
            config(sections = 2, times = listOf(slot(1, 8, 0, 8, 45), slot(2, 8, 45, 9, 30), slot(3, 9, 40, 10, 25))),
        )
        recordConfig(
            "M1-EG-10",
            "错误推测",
            "名称=空格；开学日=周日；周次=最小整数；节次=最大整数",
            "DISPLAY_NAME_REQUIRED,FIRST_DAY_NOT_MONDAY,TOTAL_SECTIONS_OUT_OF_RANGE,TOTAL_WEEKS_OUT_OF_RANGE",
            config(name = " ", day = LocalDate.of(2026, 9, 6), weeks = Int.MIN_VALUE, sections = Int.MAX_VALUE),
        )
        recordConfig("M1-EG-11", "错误推测", "周次=1且节次=1", "通过", config(weeks = 1, sections = 1))
        recordConfig("M1-EG-12", "错误推测", "周次=60且节次=99", "通过", config(weeks = 60, sections = 99))
        recordConfig("M1-EG-13", "错误推测", "名称=两个不换行空格", "DISPLAY_NAME_REQUIRED",
            config(name = "\u00A0\u00A0"))
    }

    @Test fun module2CourseConflictDecision() {
        val base = listOf(course(10, 1, 3, 4, setOf(2, 4, 6)))

        recordConflict("M2-DT-01", "决策表", "星期相同，节次3-4，周次{2}；规则T/T/T", "冲突（10）",
            draft(1, 3, 4, setOf(2)), base)
        recordConflict("M2-DT-02", "决策表", "星期相同，节次3-4，周次{1,3,5}；规则T/T/F", "不冲突",
            draft(1, 3, 4, setOf(1, 3, 5)), base)
        recordConflict("M2-DT-03", "决策表", "星期相同，节次5-6，周次{2,4}；规则T/F/T", "不冲突",
            draft(1, 5, 6, setOf(2, 4)), base)
        recordConflict("M2-DT-04", "决策表", "星期相同，节次1-2，周次{1}；规则T/F/F", "不冲突",
            draft(1, 1, 2, setOf(1)), base)
        recordConflict("M2-DT-05", "决策表", "星期二，节次3-4，周次{2}；规则F/T/T", "不冲突",
            draft(2, 3, 4, setOf(2)), base)
        recordConflict("M2-DT-06", "决策表", "星期三，节次3-4，周次{8}；规则F/T/F", "不冲突",
            draft(3, 3, 4, setOf(8)), base)
        recordConflict("M2-DT-07", "决策表", "星期五，节次8-9，周次{6}；规则F/F/T", "不冲突",
            draft(5, 8, 9, setOf(6)), base)
        recordConflict("M2-DT-08", "决策表", "星期日，节次1-1，周次{9}；规则F/F/F", "不冲突",
            draft(7, 1, 1, setOf(9)), base)

        recordConflict("M2-BV-01", "边界值分析", "已有节次3-4；新课节次4-4，周次{6}（端点相接）", "冲突（10）",
            draft(1, 4, 4, setOf(6)), base)
        recordConflict("M2-BV-02", "边界值分析", "已有节次3-4；新课节次5-5，周次{6}（刚刚错开）", "不冲突",
            draft(1, 5, 5, setOf(6)), base)
        recordConflict("M2-BV-03", "边界值分析", "新课节次1-3，周次{2}（结束节等于已有开始节）", "冲突（10）",
            draft(1, 1, 3, setOf(2)), base)
        recordConflict("M2-BV-04", "边界值分析", "新课节次1-2，周次{2}（结束节比已有开始节小1）", "不冲突",
            draft(1, 1, 2, setOf(2)), base)
        recordConflict("M2-BV-05", "边界值分析", "新课节次1-8完全包住已有3-4，周次{4}", "冲突（10）",
            draft(1, 1, 8, setOf(4)), base)
        recordConflict("M2-BV-06", "边界值分析", "新课节次4-4落在已有3-4内部，周次{4}", "冲突（10）",
            draft(1, 4, 4, setOf(4)), base)
        recordConflict("M2-BV-07", "边界值分析", "周次{6,7}与已有{2,4,6}只交于6", "冲突（10）",
            draft(1, 3, 4, setOf(6, 7)), base)
        recordConflict("M2-BV-08", "边界值分析", "周次{7}与已有周次相邻但交集为空", "不冲突",
            draft(1, 3, 4, setOf(7)), base)

        recordConflict("M2-EG-01", "错误推测", "编辑第10条，排除自身后与自己完全重合", "不冲突",
            draft(1, 3, 4, setOf(2, 4, 6)), base, excluding = 10)
        recordConflict("M2-EG-02", "错误推测", "排除编号99，课程仍与第10条重合", "冲突（10）",
            draft(1, 3, 4, setOf(2, 4, 6)), base, excluding = 99)
        recordConflict("M2-EG-03", "错误推测", "不排除任何编号，课程与第10条重合", "冲突（10）",
            draft(1, 3, 4, setOf(2, 4, 6)), base, excluding = null)
        recordConflict("M2-EG-04", "错误推测", "已有课程列表为空", "不冲突",
            draft(1, 3, 4, setOf(2)), emptyList())
        recordConflict(
            "M2-EG-05",
            "错误推测",
            "已有三条，第1条和第3条与新课节次4相接",
            "冲突（1,3）",
            draft(1, 4, 4, setOf(2)),
            listOf(
                course(1, 1, 3, 4, setOf(2)),
                course(2, 2, 3, 4, setOf(2)),
                course(3, 1, 4, 5, setOf(2)),
            ),
        )
        recordConflict("M2-EG-06", "错误推测", "星期和节次重合，但周次集合为空", "不冲突",
            draft(1, 3, 4, emptySet()), base)
        recordConflict(
            "M2-EG-07",
            "错误推测",
            "列表中另有学期9的同时间课程20",
            "冲突（10,20）",
            draft(1, 3, 4, setOf(2)),
            listOf(course(10, 1, 3, 4, setOf(2, 4, 6)), course(20, 1, 3, 4, setOf(2), semesterId = 9)),
        )
        recordConflict(
            "M2-EG-08",
            "错误推测",
            "两边星期都写成8，节次1-2，周次{1}",
            "冲突（30）",
            draft(8, 1, 2, setOf(1)),
            listOf(course(30, 8, 1, 2, setOf(1))),
        )
        recordConflict("M2-EG-09", "错误推测", "新课节次写成5-3，已有节次3-4", "不冲突",
            draft(1, 5, 3, setOf(2)), base)
        recordConflict(
            "M2-EG-10",
            "错误推测",
            "两条已有课程时间相同，编号10和11",
            "冲突（10,11）",
            draft(1, 3, 4, setOf(2)),
            listOf(course(10, 1, 3, 4, setOf(2)), course(11, 1, 3, 4, setOf(2))),
        )
        recordConflict(
            "M2-EG-11",
            "错误推测",
            "排除第10条后，第11条仍然重合",
            "冲突（11）",
            draft(1, 3, 4, setOf(2)),
            listOf(course(10, 1, 3, 4, setOf(2)), course(11, 1, 3, 4, setOf(2))),
            excluding = 10,
        )
    }

    private fun recordConfig(id: String, method: String, input: String, expected: String, draft: SemesterConfigDraft) {
        val actual = issueText(ScheduleRules.validateConfig(draft))
        rows += CaseRow("学期配置校验", id, method, input, expected, actual)
    }

    private fun recordConflict(
        id: String,
        method: String,
        input: String,
        expected: String,
        target: ArrangementDraft,
        existing: List<CourseArrangement>,
        excluding: Long? = null,
    ) {
        val actual = conflictText(ScheduleRules.findConflicts(target, existing, excluding))
        rows += CaseRow("课程时间冲突判定", id, method, input, expected, actual)
    }

    companion object {
        private val monday: LocalDate = LocalDate.of(2026, 9, 7)
        private val rows = mutableListOf<CaseRow>()

        private fun config(
            name: String = "2026-2027学年第一学期",
            day: LocalDate = monday,
            weeks: Int = 18,
            sections: Int = 12,
            times: List<SectionTime> = emptyList(),
        ) = SemesterConfigDraft(name, day, weeks, sections, times)

        private fun slot(section: Int, sh: Int, sm: Int, eh: Int, em: Int) =
            SectionTime(section, LocalTime.of(sh, sm), LocalTime.of(eh, em))

        private fun draft(day: Int, start: Int, end: Int, weeks: Set<Int>) =
            ArrangementDraft("新课", "教师", "教室", day, start, end, weeks)

        private fun course(
            id: Long,
            day: Int,
            start: Int,
            end: Int,
            weeks: Set<Int>,
            semesterId: Long = 1,
        ) = CourseArrangement(id, semesterId, "已有课程$id", "教师", "教室", day, start, end, weeks, CourseOrigin.Manual)

        private fun issueText(issues: List<RuleIssue>): String {
            if (issues.isEmpty()) return "通过"
            return issues.map { issue ->
                if (issue.section == null) issue.code.name else "${issue.code.name}@${issue.section}"
            }.sorted().joinToString(",")
        }

        private fun conflictText(conflicts: List<CourseArrangement>): String {
            if (conflicts.isEmpty()) return "不冲突"
            return "冲突（${conflicts.joinToString(",") { it.id.toString() }}）"
        }

        @AfterClass
        @JvmStatic
        fun writeResultsAndAssert() {
            val out = File("build/blackbox-case-results.tsv")
            out.parentFile?.mkdirs()
            out.writeText(buildString {
                appendLine("module\tid\tmethod\tinput\texpected\tactual\tpassed")
                rows.forEach { row ->
                    append(row.module).append('\t')
                    append(row.id).append('\t')
                    append(row.method).append('\t')
                    append(row.input.replace('\t', ' ')).append('\t')
                    append(row.expected).append('\t')
                    append(row.actual).append('\t')
                    appendLine(if (row.passed) "通过" else "不通过")
                }
            }, Charsets.UTF_8)
            val failed = rows.filterNot { it.passed }
            assertTrue(
                failed.joinToString("\n") { "${it.id} 期望[${it.expected}] 实际[${it.actual}]" },
                failed.isEmpty(),
            )
        }
    }
}

private data class CaseRow(
    val module: String,
    val id: String,
    val method: String,
    val input: String,
    val expected: String,
    val actual: String,
) {
    val passed: Boolean get() = expected == actual
}
