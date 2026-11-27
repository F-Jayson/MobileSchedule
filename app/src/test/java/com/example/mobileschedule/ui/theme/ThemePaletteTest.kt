package com.example.mobileschedule.ui.theme

import com.example.mobileschedule.data.preferences.AppThemeColor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ThemePaletteTest {

    @Test
    fun resolveStaticColorScheme_returnsDistinctPrimaryColorsAcrossAllCampusPalettes() {
        val lightPrimaries = AppThemeColor.entries.map { resolveStaticColorScheme(it, darkTheme = false).primary }
        val darkPrimaries = AppThemeColor.entries.map { resolveStaticColorScheme(it, darkTheme = true).primary }

        assertEquals(AppThemeColor.entries.size, lightPrimaries.toSet().size)
        assertEquals(AppThemeColor.entries.size, darkPrimaries.toSet().size)

        AppThemeColor.entries.forEach { color ->
            assertTrue("Title must not be blank for $color", color.title.isNotBlank())
            assertTrue("Subtitle must not be blank for $color", color.subtitle.isNotBlank())
            val light = resolveStaticColorScheme(color, darkTheme = false)
            val dark = resolveStaticColorScheme(color, darkTheme = true)
            assertNotEquals("Light and dark background should differ for $color", light.background, dark.background)
            assertNotEquals("Light and dark primary should adapt for $color", light.primary, dark.primary)
        }
    }
}
