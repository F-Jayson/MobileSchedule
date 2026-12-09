package com.example.mobileschedule.ui.widget

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.preferences.WidgetClickAction
import com.example.mobileschedule.data.preferences.WidgetColorPreset
import com.example.mobileschedule.data.preferences.WidgetCornerRadius
import com.example.mobileschedule.data.preferences.WidgetCustomizationOptions
import com.example.mobileschedule.data.preferences.WidgetSettingsStore
import com.example.mobileschedule.data.preferences.WidgetTextColorMode
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar
import com.example.mobileschedule.data.diagnostics.AppLog
import kotlinx.coroutines.launch
import android.annotation.SuppressLint

@Composable
@SuppressLint("LocalContextGetResourceValueCall")
fun WidgetSettingsRoute(
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val store = remember(context) { WidgetSettingsStore(context) }
    var options by remember(store) { mutableStateOf(store.read()) }
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }

    WidgetSettingsScreen(
        options = options,
        onOptionsChange = { options = it },
        onSave = {
            store.save(options)
            scope.launch {
                ScheduleWidgetUpdater.updateAllWidgets(context)
                snackbarHostState.showSnackbar(context.getString(R.string.widget_settings_064))
            }
        },
        onReset = {
            val def = WidgetCustomizationOptions()
            options = def
            store.save(def)
            scope.launch {
                ScheduleWidgetUpdater.updateAllWidgets(context)
                snackbarHostState.showSnackbar(context.getString(R.string.widget_settings_063))
            }
        },
        onBack = onBack,
        snackbarHostState = snackbarHostState,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WidgetSettingsScreen(
    options: WidgetCustomizationOptions,
    onOptionsChange: (WidgetCustomizationOptions) -> Unit,
    onSave: () -> Unit,
    onReset: () -> Unit,
    onBack: () -> Unit,
    snackbarHostState: SnackbarHostState = remember { SnackbarHostState() },
) {
    val isSystemDark = isSystemInDarkTheme()
    val resolvedColors = remember(options, isSystemDark) {
        WidgetThemeHelper.resolveColors(options, isSystemDark)
    }

    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("widget_settings_screen"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text(stringResource(R.string.widget_settings_062), fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    AppBackIconButton(onClick = onBack, testTag = "widget_settings_back")
                },
                actions = {
                    TextButton(
                        onClick = onReset,
                        modifier = Modifier.testTag("widget_btn_reset"),
                    ) {
                        Text(stringResource(R.string.widget_settings_061))
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .testTag("widget_settings_list"),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            // 1. 实时预览区
            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(stringResource(R.string.widget_settings_060), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(
                        stringResource(R.string.widget_settings_059),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.outline,
                    )
                    Spacer(Modifier.height(4.dp))
                    WidgetLivePreviewCard(options = options, resolved = resolvedColors)
                }
            }

            // 2. 背景与颜色定制
            item {
                WidgetSettingSection(title = stringResource(R.string.widget_settings_058)) {
                    // 跟随系统主题开关
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onOptionsChange(options.copy(isFollowTheme = !options.isFollowTheme)) }
                            .padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(stringResource(R.string.widget_settings_057), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                            Text(
                                stringResource(R.string.widget_settings_056),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.outline,
                            )
                        }
                        Switch(
                            checked = options.isFollowTheme,
                            onCheckedChange = { onOptionsChange(options.copy(isFollowTheme = it)) },
                            modifier = Modifier.testTag("widget_toggle_follow_theme"),
                        )
                    }

                    if (!options.isFollowTheme) {
                        HorizontalDivider(
                            modifier = Modifier.padding(vertical = 8.dp),
                            color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                        )
                        Text(stringResource(R.string.widget_settings_055), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                        Spacer(Modifier.height(8.dp))
                        PresetColorsGrid(
                            selectedHex = options.customColorHex,
                            onSelectHex = { hex -> onOptionsChange(options.copy(customColorHex = hex)) },
                        )

                        Spacer(Modifier.height(12.dp))
                        HexColorInputField(
                            currentHex = options.customColorHex,
                            onHexChanged = { hex -> onOptionsChange(options.copy(customColorHex = hex)) },
                        )
                    }

                    HorizontalDivider(
                        modifier = Modifier.padding(vertical = 8.dp),
                        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                    )

                    // 透明度调节
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(stringResource(R.string.widget_settings_054), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "${(options.opacity * 100).toInt()}%",
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    Slider(
                        value = options.opacity,
                        onValueChange = { onOptionsChange(options.copy(opacity = it)) },
                        valueRange = 0.0f..1.0f,
                        modifier = Modifier.testTag("widget_opacity_slider"),
                    )
                    // 快捷透明度按钮组
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        listOf(0.0f to stringResource(R.string.widget_settings_053), 0.35f to "35%", 0.65f to "65%", 1.0f to stringResource(R.string.widget_settings_052)).forEach { (v, label) ->
                            OutlinedButton(
                                onClick = { onOptionsChange(options.copy(opacity = v)) },
                                modifier = Modifier.weight(1f),
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 6.dp),
                            ) {
                                Text(label, fontSize = 11.sp, maxLines = 1)
                            }
                        }
                    }
                }
            }

            // 3. 样式与排版
            item {
                WidgetSettingSection(title = stringResource(R.string.widget_settings_051)) {
                    Text(stringResource(R.string.widget_settings_050), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                    Spacer(Modifier.height(8.dp))
                    CornerRadiusSelector(
                        selected = options.cornerRadius,
                        onSelect = { onOptionsChange(options.copy(cornerRadius = it)) },
                    )

                    HorizontalDivider(
                        modifier = Modifier.padding(vertical = 12.dp),
                        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                    )

                    Text(stringResource(R.string.widget_settings_049), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                    Text(
                        stringResource(R.string.widget_settings_048),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.outline,
                    )
                    Spacer(Modifier.height(8.dp))
                    TextColorModeSelector(
                        selected = options.textColorMode,
                        onSelect = { onOptionsChange(options.copy(textColorMode = it)) },
                    )
                }
            }

            // 4. 展示内容开关
            item {
                WidgetSettingSection(title = stringResource(R.string.widget_settings_047)) {
                    // 显示地点
                    ContentToggleRow(
                        title = stringResource(R.string.widget_settings_046),
                        subtitle = stringResource(R.string.widget_settings_045),
                        checked = options.showLocation,
                        onCheckedChange = { onOptionsChange(options.copy(showLocation = it)) },
                        testTag = "widget_toggle_location",
                    )
                    // 显示教师
                    ContentToggleRow(
                        title = stringResource(R.string.widget_settings_044),
                        subtitle = stringResource(R.string.widget_settings_043),
                        checked = options.showTeacher,
                        onCheckedChange = { onOptionsChange(options.copy(showTeacher = it)) },
                        testTag = "widget_toggle_teacher",
                    )
                    // 显示农历
                    ContentToggleRow(
                        title = stringResource(R.string.widget_settings_042),
                        subtitle = stringResource(R.string.widget_settings_041),
                        checked = options.showLunar,
                        onCheckedChange = { onOptionsChange(options.copy(showLunar = it)) },
                        testTag = "widget_toggle_lunar",
                    )
                    // 明日预告
                    ContentToggleRow(
                        title = stringResource(R.string.widget_settings_040),
                        subtitle = stringResource(R.string.widget_settings_039),
                        checked = options.showTomorrowPreview,
                        onCheckedChange = { onOptionsChange(options.copy(showTomorrowPreview = it)) },
                        testTag = "widget_toggle_tomorrow",
                    )

                    // 显示当日全部课程
                    ContentToggleRow(
                        title = stringResource(R.string.widget_settings_038),
                        subtitle = stringResource(R.string.widget_settings_037),
                        checked = options.showAllCourses,
                        onCheckedChange = { onOptionsChange(options.copy(showAllCourses = it)) },
                        testTag = "widget_toggle_show_all_courses",
                    )

                    HorizontalDivider(
                        modifier = Modifier.padding(vertical = 10.dp),
                        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
                    )

                    if (options.showAllCourses) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(
                                    painter = painterResource(R.drawable.ic_schedule),
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp),
                                )
                                Text(
                                    stringResource(R.string.widget_settings_036),
                                    fontSize = 12.sp,
                                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                                    lineHeight = 16.sp,
                                )
                            }
                        }
                    } else {
                        // 课程行数选择
                        Text(stringResource(R.string.widget_settings_035), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            stringResource(R.string.widget_settings_034),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.outline,
                        )
                        Spacer(Modifier.height(8.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            listOf(2 to stringResource(R.string.widget_settings_033), 3 to stringResource(R.string.widget_settings_032)).forEach { (rows, label) ->
                                val isSelected = options.maxCourseRows == rows
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                                    border = BorderStroke(
                                        1.dp,
                                        if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                                    ),
                                    modifier = Modifier
                                        .weight(1f)
                                        .clickable { onOptionsChange(options.copy(maxCourseRows = rows)) }
                                        .testTag(if (rows == 2) "widget_rows_2" else "widget_rows_3"),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(12.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        RadioButton(
                                            selected = isSelected,
                                            onClick = { onOptionsChange(options.copy(maxCourseRows = rows)) },
                                        )
                                        Spacer(Modifier.width(4.dp))
                                        Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 5. 交互行为
            item {
                WidgetSettingSection(title = stringResource(R.string.widget_settings_031)) {
                    Text(stringResource(R.string.widget_settings_030), style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(8.dp))
                    WidgetClickAction.entries.forEach { action ->
                        val isSelected = options.clickAction == action
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onOptionsChange(options.copy(clickAction = action)) }
                                .padding(vertical = 8.dp)
                                .testTag(if (action == WidgetClickAction.OPEN_SCHEDULE) "widget_action_schedule" else "widget_action_today"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(
                                selected = isSelected,
                                onClick = { onOptionsChange(options.copy(clickAction = action)) },
                            )
                            Spacer(Modifier.width(8.dp))
                            Column {
                                Text(action.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    if (action == WidgetClickAction.OPEN_SCHEDULE) stringResource(R.string.widget_settings_029) else stringResource(R.string.widget_settings_028),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.outline,
                                )
                            }
                        }
                    }
                }
            }

            // 6. 保存操作按钮
            item {
                Button(
                    onClick = onSave,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp)
                        .testTag("widget_btn_save"),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Text(stringResource(R.string.widget_settings_027), fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }
            }
        }
    }
}

@Composable
private fun WidgetSettingSection(
    title: String,
    content: @Composable () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
            content()
        }
    }
}

@Composable
private fun ContentToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    testTag: String,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onCheckedChange(!checked) }
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.outline)
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            modifier = Modifier.testTag(testTag),
        )
    }
}

@Composable
private fun WidgetLivePreviewCard(
    options: WidgetCustomizationOptions,
    resolved: WidgetResolvedColors,
) {
    // 壁纸预览底衬
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(
                brush = Brush.linearGradient(
                    colors = listOf(
                        MaterialTheme.colorScheme.primaryContainer,
                        MaterialTheme.colorScheme.primary,
                        MaterialTheme.colorScheme.tertiaryContainer,
                    ),
                ),
            )
            .padding(14.dp),
        contentAlignment = Alignment.Center,
    ) {
        // 小组件本体模拟
        val cornerRadiusDp = options.cornerRadius.radiusDp.dp
        val bgColor = Color(resolved.effectiveBgColor).copy(alpha = options.opacity.coerceIn(0f, 1f))

        Surface(
            shape = RoundedCornerShape(cornerRadiusDp),
            color = bgColor,
            border = BorderStroke(1.dp, Color.White.copy(alpha = 0.2f)),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("widget_preview_card"),
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.Top,
            ) {
                // Header (Single horizontal bar matching real desktop widget)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_schedule),
                        contentDescription = null,
                        tint = Color(resolved.textAccent),
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    val headerDate = if (options.showLunar) stringResource(R.string.widget_settings_026) else stringResource(R.string.widget_settings_025)
                    Text(
                        text = headerDate,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        color = Color(resolved.textPrimary),
                    )
                    Spacer(Modifier.width(6.dp))
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = Color(resolved.pillBgColor),
                    ) {
                        Text(
                            text = stringResource(R.string.widget_settings_024),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color(resolved.textAccent),
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    Text(
                        text = if (options.showAllCourses) stringResource(R.string.widget_settings_023) else stringResource(R.string.widget_settings_022),
                        fontSize = 11.sp,
                        color = Color(resolved.textSecondary),
                    )
                    Spacer(Modifier.width(4.dp))
                    Icon(
                        painter = painterResource(R.drawable.ic_widget_launch),
                        contentDescription = null,
                        tint = Color(resolved.textSecondary),
                        modifier = Modifier.size(12.dp),
                    )
                }

                HorizontalDivider(
                    color = Color(resolved.dividerColor),
                    thickness = 1.dp,
                    modifier = Modifier.padding(top = 6.dp, bottom = 4.dp),
                )

                // Course rows: aligned to top, without separate pill card wrapping
                if (options.showAllCourses) {
                    // All courses mode: showcase full day schedule (with status)
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_021),
                        time = "08:00 - 09:35",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_020) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_019) else "",
                        badgeText = stringResource(R.string.widget_settings_018),
                        isOngoing = false,
                        isFinished = true,
                        resolved = resolved,
                    )
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_017),
                        time = "10:00 - 11:35",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_016) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_015) else "",
                        badgeText = stringResource(R.string.widget_settings_014),
                        isOngoing = true,
                        isFinished = false,
                        resolved = resolved,
                    )
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_013),
                        time = "14:00 - 15:35",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_012) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_011) else "",
                        badgeText = stringResource(R.string.widget_settings_010),
                        isOngoing = false,
                        isFinished = false,
                        resolved = resolved,
                    )
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_009),
                        time = "15:50 - 17:25",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_008) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_007) else "",
                        badgeText = stringResource(R.string.widget_settings_006),
                        isOngoing = false,
                        isFinished = false,
                        resolved = resolved,
                    )
                } else {
                    // Remaining courses mode: display up to maxCourseRows
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_017),
                        time = "10:00 - 11:35",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_016) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_015) else "",
                        badgeText = stringResource(R.string.widget_settings_014),
                        isOngoing = true,
                        isFinished = false,
                        resolved = resolved,
                    )
                    PreviewCourseRow(
                        title = stringResource(R.string.widget_settings_013),
                        time = "14:00 - 15:35",
                        location = if (options.showLocation) stringResource(R.string.widget_settings_012) else "",
                        teacher = if (options.showTeacher) stringResource(R.string.widget_settings_011) else "",
                        badgeText = stringResource(R.string.widget_settings_010),
                        isOngoing = false,
                        isFinished = false,
                        resolved = resolved,
                    )
                    if (options.maxCourseRows >= 3) {
                        PreviewCourseRow(
                            title = stringResource(R.string.widget_settings_009),
                            time = "15:50 - 17:25",
                            location = if (options.showLocation) stringResource(R.string.widget_settings_008) else "",
                            teacher = if (options.showTeacher) stringResource(R.string.widget_settings_007) else "",
                            badgeText = stringResource(R.string.widget_settings_006),
                            isOngoing = false,
                            isFinished = false,
                            resolved = resolved,
                        )
                    }
                }

                // Footer
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    val hint = if (options.showAllCourses) {
                        stringResource(R.string.widget_settings_005)
                    } else {
                        val remainingCount = 4 - options.maxCourseRows
                        "+ 还有 $remainingCount 节课程，点击查看完整课表"
                    }
                    Text(
                        text = hint,
                        fontSize = 10.sp,
                        color = Color(resolved.textAccent),
                    )
                    Text(
                        text = "点击将${options.clickAction.title}",
                        fontSize = 10.sp,
                        color = Color(resolved.textSecondary),
                    )
                }
            }
        }
    }
}

@Composable
private fun PreviewCourseRow(
    title: String,
    time: String,
    location: String,
    teacher: String,
    badgeText: String,
    isOngoing: Boolean,
    isFinished: Boolean = false,
    resolved: WidgetResolvedColors,
) {
    val metaText = WidgetThemeHelper.formatCourseInfo(
        timeText = time,
        location = location,
        teacher = teacher,
        showLocation = location.isNotBlank(),
        showTeacher = teacher.isNotBlank(),
    )

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Left Badge (Never wrapped, clean fixed padding)
        Surface(
            shape = RoundedCornerShape(4.dp),
            color = when {
                isOngoing -> if (resolved.isLightContent) Color(0xFF15803D) else Color(0xFFDCFCE7)
                isFinished -> Color(resolved.pillBgColor)
                else -> Color(resolved.badgeNormalBg)
            },
        ) {
            Text(
                text = badgeText,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                color = when {
                    isOngoing -> if (resolved.isLightContent) Color(0xFF86EFAC) else Color(0xFF15803D)
                    isFinished -> Color(resolved.textSecondary)
                    else -> Color(resolved.badgeNormalText)
                },
                maxLines = 1,
                softWrap = false,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }

        Spacer(Modifier.width(8.dp))

        // Right Info: Title on top, Meta on bottom (Consistent with desktop widget)
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            Text(
                text = title,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                color = Color(resolved.textPrimary),
                maxLines = 1,
            )
            Text(
                text = metaText,
                fontSize = 11.sp,
                color = Color(resolved.textSecondary),
                maxLines = 1,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PresetColorsGrid(
    selectedHex: String,
    onSelectHex: (String) -> Unit,
) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        WidgetCustomizationOptions.PRESETS.forEach { preset ->
            val color = try {
                Color(android.graphics.Color.parseColor(preset.hex))
            } catch (error: Exception) {
                AppLog.warn("WidgetSettingsScreen", stringResource(R.string.widget_settings_004), error)
                Color.White
            }
            val isSelected = preset.hex.equals(selectedHex, ignoreCase = true)

            Surface(
                shape = RoundedCornerShape(10.dp),
                color = color,
                border = BorderStroke(
                    width = if (isSelected) 2.5.dp else 1.dp,
                    color = if (isSelected) MaterialTheme.colorScheme.primary else Color.Black.copy(alpha = 0.2f),
                ),
                modifier = Modifier
                    .size(width = 82.dp, height = 36.dp)
                    .clickable { onSelectHex(preset.hex) }
                    .testTag("widget_preset_${preset.hex}"),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    val textColor = if (androidx.core.graphics.ColorUtils.calculateLuminance(color.hashCode()) < 0.5) Color.White else Color.Black
                    Text(preset.name, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = textColor)
                }
            }
        }
    }
}

@Composable
@SuppressLint("LocalContextGetResourceValueCall")
private fun HexColorInputField(
    currentHex: String,
    onHexChanged: (String) -> Unit,
) {
    val context = LocalContext.current
    var text by remember(currentHex) { mutableStateOf(currentHex) }
    var isError by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val previewColor = try {
            Color(android.graphics.Color.parseColor(text))
        } catch (error: Exception) {
            AppLog.warn("WidgetSettingsScreen", stringResource(R.string.widget_settings_003), error)
            Color.Transparent
        }

        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(previewColor)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape),
        )

        OutlinedTextField(
            value = text,
            onValueChange = { input ->
                val formatted = if (input.startsWith("#")) input else "#$input"
                text = formatted
                try {
                    android.graphics.Color.parseColor(formatted)
                    isError = false
                    onHexChanged(formatted)
                } catch (error: Exception) {
                    AppLog.warn("WidgetSettingsScreen", context.getString(R.string.widget_settings_003), error)
                    isError = true
                }
            },
            label = { Text(stringResource(R.string.widget_settings_002)) },
            placeholder = { Text("#FFFFFF") },
            isError = isError,
            supportingText = if (isError) {
                { Text(stringResource(R.string.widget_settings_001)) }
            } else null,
            modifier = Modifier
                .weight(1f)
                .testTag("widget_hex_input"),
            singleLine = true,
        )
    }
}

@Composable
private fun CornerRadiusSelector(
    selected: WidgetCornerRadius,
    onSelect: (WidgetCornerRadius) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        WidgetCornerRadius.entries.forEach { radius ->
            val isSelected = selected == radius
            OutlinedButton(
                onClick = { onSelect(radius) },
                modifier = Modifier
                    .weight(1f)
                    .testTag("widget_corner_${radius.name}"),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = if (isSelected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                ),
                border = BorderStroke(
                    1.dp,
                    if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                ),
                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 6.dp),
            ) {
                Text(
                    radius.title.substringBefore(" ("),
                    fontSize = 11.sp,
                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun TextColorModeSelector(
    selected: WidgetTextColorMode,
    onSelect: (WidgetTextColorMode) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        WidgetTextColorMode.entries.forEach { mode ->
            val isSelected = selected == mode
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onSelect(mode) }
                    .padding(vertical = 4.dp)
                    .testTag("widget_text_mode_${mode.name}"),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(
                    selected = isSelected,
                    onClick = { onSelect(mode) },
                )
                Spacer(Modifier.width(8.dp))
                Text(mode.title, style = MaterialTheme.typography.bodyMedium, fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal)
            }
        }
    }
}
