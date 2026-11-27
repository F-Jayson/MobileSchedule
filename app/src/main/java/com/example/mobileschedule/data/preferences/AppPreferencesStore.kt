package com.example.mobileschedule.data.preferences

import android.content.Context
import java.time.DayOfWeek
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class AppThemeMode(val title: String) {
    SYSTEM("跟随系统"),
    LIGHT("浅色模式"),
    DARK("深色模式"),
}

enum class AppThemeColor(
    val title: String,
    val subtitle: String,
    val previewColorHex: Long,
) {
    SKY_BLUE("晴空蓝", "经典清爽校园蓝", 0xFF2563EB),
    FJNU_CRIMSON("师大绛红", "福建师大校园典雅红", 0xFFBE123C),
    STAR_TEAL("星雨青绿", "清新通透湖畔青", 0xFF0D9488),
    DUSK_VIOLET("暮山紫", "沉静雅致书卷紫", 0xFF7C3AED),
}

class AppPreferencesStore(context: Context, preferencesName: String = "app_preferences") {
    private val preferences = context.applicationContext.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)

    companion object {
        private val _themeModeFlow = MutableStateFlow(AppThemeMode.SYSTEM)
        private val _themeColorFlow = MutableStateFlow(AppThemeColor.SKY_BLUE)
        private val _dynamicColorFlow = MutableStateFlow(false)
        private val _showWeekendFlow = MutableStateFlow(true)
        private val _firstDayOfWeekFlow = MutableStateFlow(DayOfWeek.MONDAY)
        private val _reminderEnabledFlow = MutableStateFlow(false)
        private val _reminderAdvanceMinutesFlow = MutableStateFlow(15)
        private val _showNonCurrentWeekCoursesFlow = MutableStateFlow(false)
        private val _ongoingNotificationEnabledFlow = MutableStateFlow(false)
        private val _classDndEnabledFlow = MutableStateFlow(false)
        @Volatile private var isInitialized = false
    }

    init {
        if (!isInitialized) {
            _themeModeFlow.value = getThemeMode()
            _themeColorFlow.value = getThemeColor()
            _dynamicColorFlow.value = isDynamicColorEnabled()
            _showWeekendFlow.value = isShowWeekend()
            _firstDayOfWeekFlow.value = getFirstDayOfWeek()
            _reminderEnabledFlow.value = isReminderEnabled()
            _reminderAdvanceMinutesFlow.value = getReminderAdvanceMinutes()
            _showNonCurrentWeekCoursesFlow.value = isShowNonCurrentWeekCourses()
            _ongoingNotificationEnabledFlow.value = isOngoingNotificationEnabled()
            _classDndEnabledFlow.value = isClassDndEnabled()
            isInitialized = true
        }
    }

    val themeModeFlow: StateFlow<AppThemeMode> = _themeModeFlow.asStateFlow()
    val themeColorFlow: StateFlow<AppThemeColor> = _themeColorFlow.asStateFlow()
    val dynamicColorFlow: StateFlow<Boolean> = _dynamicColorFlow.asStateFlow()
    val showWeekendFlow: StateFlow<Boolean> = _showWeekendFlow.asStateFlow()
    val firstDayOfWeekFlow: StateFlow<DayOfWeek> = _firstDayOfWeekFlow.asStateFlow()
    val reminderEnabledFlow: StateFlow<Boolean> = _reminderEnabledFlow.asStateFlow()
    val reminderAdvanceMinutesFlow: StateFlow<Int> = _reminderAdvanceMinutesFlow.asStateFlow()
    val showNonCurrentWeekCourses: Flow<Boolean> = _showNonCurrentWeekCoursesFlow.asStateFlow()
    val showNonCurrentWeekCoursesFlow: StateFlow<Boolean> = _showNonCurrentWeekCoursesFlow.asStateFlow()
    val ongoingNotificationEnabledFlow: StateFlow<Boolean> = _ongoingNotificationEnabledFlow.asStateFlow()
    val classDndEnabledFlow: StateFlow<Boolean> = _classDndEnabledFlow.asStateFlow()

    fun isQuickImportEnabled(): Boolean = preferences.getBoolean("quick_import", false)
    fun isAutoUpdateEnabled(): Boolean = preferences.getBoolean("auto_check_update", true)
    fun saveQuickImport(enabled: Boolean): Boolean = preferences.edit().putBoolean("quick_import", enabled).commit()
    fun saveAutoUpdate(enabled: Boolean): Boolean = preferences.edit().putBoolean("auto_check_update", enabled).commit()

    // 1. 课表高级视图设置
    fun isShowWeekend(): Boolean = preferences.getBoolean("show_weekend", true)
    fun saveShowWeekend(show: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("show_weekend", show).commit()
        if (ok) {
            _showWeekendFlow.value = show
        }
        return ok
    }

    fun getFirstDayOfWeek(): DayOfWeek {
        val name = preferences.getString("first_day_of_week", DayOfWeek.MONDAY.name) ?: DayOfWeek.MONDAY.name
        return runCatching { DayOfWeek.valueOf(name) }.getOrDefault(DayOfWeek.MONDAY)
    }
    fun saveFirstDayOfWeek(day: DayOfWeek): Boolean {
        val ok = preferences.edit().putString("first_day_of_week", day.name).commit()
        if (ok) {
            _firstDayOfWeekFlow.value = day
        }
        return ok
    }

    // 2. 独立外观主题、主题色板与莫奈动态取色
    fun getThemeMode(): AppThemeMode {
        val name = preferences.getString("app_theme_mode", AppThemeMode.SYSTEM.name) ?: AppThemeMode.SYSTEM.name
        return runCatching { AppThemeMode.valueOf(name) }.getOrDefault(AppThemeMode.SYSTEM)
    }
    fun saveThemeMode(mode: AppThemeMode): Boolean {
        val ok = preferences.edit().putString("app_theme_mode", mode.name).commit()
        if (ok) {
            _themeModeFlow.value = mode
        }
        return ok
    }

    fun getThemeColor(): AppThemeColor {
        val name = preferences.getString("app_theme_color", AppThemeColor.SKY_BLUE.name) ?: AppThemeColor.SKY_BLUE.name
        return runCatching { AppThemeColor.valueOf(name) }.getOrDefault(AppThemeColor.SKY_BLUE)
    }
    fun saveThemeColor(color: AppThemeColor): Boolean {
        val ok = preferences.edit().putString("app_theme_color", color.name).commit()
        if (ok) {
            _themeColorFlow.value = color
        }
        return ok
    }

    fun isDynamicColorEnabled(): Boolean = preferences.getBoolean("app_dynamic_color", false)
    fun saveDynamicColorEnabled(enabled: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("app_dynamic_color", enabled).commit()
        if (ok) {
            _dynamicColorFlow.value = enabled
        }
        return ok
    }

    // 3. 课前提醒设置
    fun isReminderEnabled(): Boolean = preferences.getBoolean("reminder_enabled", false)
    fun saveReminderEnabled(enabled: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("reminder_enabled", enabled).commit()
        if (ok) {
            _reminderEnabledFlow.value = enabled
        }
        return ok
    }

    fun getReminderAdvanceMinutes(): Int = preferences.getInt("reminder_advance_minutes", 15)
    fun saveReminderAdvanceMinutes(minutes: Int): Boolean {
        val ok = preferences.edit().putInt("reminder_advance_minutes", minutes).commit()
        if (ok) {
            _reminderAdvanceMinutesFlow.value = minutes
        }
        return ok
    }

    // 4. 非本周课程差异化展示设置
    fun isShowNonCurrentWeekCourses(): Boolean = preferences.getBoolean("show_non_current_week_courses", false)
    fun saveShowNonCurrentWeekCourses(show: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("show_non_current_week_courses", show).commit()
        if (ok) {
            _showNonCurrentWeekCoursesFlow.value = show
        }
        return ok
    }

    // 5. 通知栏常驻上课胶囊卡片设置
    fun isOngoingNotificationEnabled(): Boolean = preferences.getBoolean("ongoing_notification_enabled", false)
    fun saveOngoingNotificationEnabled(enabled: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("ongoing_notification_enabled", enabled).commit()
        if (ok) {
            _ongoingNotificationEnabledFlow.value = enabled
        }
        return ok
    }

    // 6. 上课自动静音/免打扰设置
    fun isClassDndEnabled(): Boolean = preferences.getBoolean("class_dnd_enabled", false)
    fun saveClassDndEnabled(enabled: Boolean): Boolean {
        val ok = preferences.edit().putBoolean("class_dnd_enabled", enabled).commit()
        if (ok) {
            _classDndEnabledFlow.value = enabled
        }
        return ok
    }
}
