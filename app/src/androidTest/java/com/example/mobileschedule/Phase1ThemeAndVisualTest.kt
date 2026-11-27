package com.example.mobileschedule

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.example.mobileschedule.data.preferences.AppPreferencesStore
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import com.example.mobileschedule.ui.about.AboutScreen
import com.example.mobileschedule.ui.settings.SettingsHomeScreen
import com.example.mobileschedule.ui.settings.SettingsHomeUiState
import com.example.mobileschedule.ui.theme.LocalIsDarkTheme
import com.example.mobileschedule.ui.theme.LocalThemeColor
import com.example.mobileschedule.ui.theme.MobileScheduleTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class Phase1ThemeAndVisualTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun preferencesStore_persistsThemeColorAndDynamicColor() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = AppPreferencesStore(context, "test_phase1_prefs")

        assertTrue(store.saveThemeColor(AppThemeColor.FJNU_CRIMSON))
        assertEquals(AppThemeColor.FJNU_CRIMSON, store.getThemeColor())

        assertTrue(store.saveDynamicColorEnabled(true))
        assertEquals(true, store.isDynamicColorEnabled())
    }

    @Test
    fun settingsScreen_switchesThemeColorWithVisualEvidence() {
        var currentColor by mutableStateOf(AppThemeColor.SKY_BLUE)
        var currentDynamic by mutableStateOf(false)
        var observedColor = AppThemeColor.SKY_BLUE

        compose.setContent {
            MobileScheduleTheme(
                themeMode = AppThemeMode.LIGHT,
                themeColor = currentColor,
                dynamicColor = currentDynamic,
            ) {
                observedColor = LocalThemeColor.current
                SettingsHomeScreen(
                    state = SettingsHomeUiState.Ready(emptyList(), null),
                    themeMode = AppThemeMode.LIGHT,
                    themeColor = currentColor,
                    onThemeColorChange = { currentColor = it },
                    dynamicColor = currentDynamic,
                    onDynamicColorChange = { currentDynamic = it },
                )
            }
        }

        compose.onNodeWithTag("settings_theme_color_entry").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase1-settings-sky-blue.png",
            compose.onNodeWithTag("settings_page").captureToImage().asAndroidBitmap(),
        )

        compose.onNodeWithTag("settings_theme_color_entry").performClick()
        compose.onNodeWithTag("theme_color_dialog").assertIsDisplayed()
        saveSyntheticScreenshot(
            "phase1-theme-color-dialog.png",
            compose.onNode(isDialog()).captureToImage().asAndroidBitmap(),
        )
        compose.onNodeWithTag("theme_color_option_fjnu_crimson").performClick()
        compose.onNodeWithTag("theme_color_done").performClick()
        compose.runOnIdle {
            assertEquals(AppThemeColor.FJNU_CRIMSON, currentColor)
            assertEquals(AppThemeColor.FJNU_CRIMSON, observedColor)
        }
        saveSyntheticScreenshot(
            "phase1-settings-crimson.png",
            compose.onNodeWithTag("settings_page").captureToImage().asAndroidBitmap(),
        )
    }

    @Test
    fun aboutScreen_rendersDarkThemeWithRoundedIcons() {
        var observedDark = false
        compose.setContent {
            MobileScheduleTheme(
                themeMode = AppThemeMode.DARK,
                themeColor = AppThemeColor.DUSK_VIOLET,
            ) {
                observedDark = LocalIsDarkTheme.current
                AboutScreen(
                    onBack = {},
                    onOpenLicenses = {},
                )
            }
        }

        compose.onNodeWithTag("about_brand_icon").assertIsDisplayed()
        compose.runOnIdle { assertTrue(observedDark) }
        saveSyntheticScreenshot(
            "phase1-about-dark-violet.png",
            compose.onNodeWithTag("about_page").captureToImage().asAndroidBitmap(),
        )
    }
}
