package com.example.mobileschedule.ui.today

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

class LunarCalendarHelperTest {

    @Test
    fun dayOfWeekChineseMapsAllIsoDays() {
        assertEquals("星期一", LunarCalendarHelper.dayOfWeekChinese(1))
        assertEquals("星期二", LunarCalendarHelper.dayOfWeekChinese(2))
        assertEquals("星期三", LunarCalendarHelper.dayOfWeekChinese(3))
        assertEquals("星期四", LunarCalendarHelper.dayOfWeekChinese(4))
        assertEquals("星期五", LunarCalendarHelper.dayOfWeekChinese(5))
        assertEquals("星期六", LunarCalendarHelper.dayOfWeekChinese(6))
        assertEquals("星期日", LunarCalendarHelper.dayOfWeekChinese(7))
    }

    @Test
    fun dayOfWeekChineseReturnsEmptyOutsideIsoRange() {
        assertEquals("", LunarCalendarHelper.dayOfWeekChinese(0))
        assertEquals("", LunarCalendarHelper.dayOfWeekChinese(8))
        assertEquals("", LunarCalendarHelper.dayOfWeekChinese(-1))
    }

    @Test
    fun lunarDateStringFallsBackToEmptyWithoutAndroidIcu() {
        // 宿主机 JVM 没有 android.icu.util.ChineseCalendar，反射失败时按设计返回空串，
        // 由界面侧隐藏农历行；这里锁定「不抛异常」这一契约。
        assertEquals("", LunarCalendarHelper.getLunarDateString(LocalDate.of(2026, 2, 17)))
        assertEquals("", LunarCalendarHelper.getLunarDateString(LocalDate.of(2026, 9, 25)))
    }
}
