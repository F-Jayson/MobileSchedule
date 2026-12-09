package com.example.mobileschedule.ui.settings

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.R
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudSyncDirection
import com.example.mobileschedule.data.cloud.CloudSyncMode
import com.example.mobileschedule.data.cloud.CloudSyncStatus
import com.example.mobileschedule.data.model.DownloadMirror
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import com.example.mobileschedule.data.reminder.ReminderDiagnostics
import com.example.mobileschedule.ui.common.AppChevronIcon
import com.example.mobileschedule.ui.common.SettingsIconContainer
import com.example.mobileschedule.ui.common.pageHeaderBackground

@Composable
fun SettingsRoute(
    onManageSchedule: () -> Unit,
    onDisplaySettings: () -> Unit,
    onWidgetSettings: () -> Unit = {},
    onSelectMirror: () -> Unit,
    onAbout: () -> Unit = {},
    onChangelog: () -> Unit = {},
    viewModel: SettingsHomeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val error by viewModel.actionError.collectAsStateWithLifecycle()
    val mirror by viewModel.selectedMirror.collectAsStateWithLifecycle()
    val quickImport by viewModel.quickImport.collectAsStateWithLifecycle()
    val autoUpdate by viewModel.autoUpdate.collectAsStateWithLifecycle()
    val themeMode by viewModel.themeMode.collectAsStateWithLifecycle()
    val themeColor by viewModel.themeColor.collectAsStateWithLifecycle()
    val dynamicColor by viewModel.dynamicColor.collectAsStateWithLifecycle()
    val reminderEnabled by viewModel.reminderEnabled.collectAsStateWithLifecycle()
    val reminderAdvanceMinutes by viewModel.reminderAdvanceMinutes.collectAsStateWithLifecycle()
    val ongoingNotificationEnabled by viewModel.ongoingNotificationEnabled.collectAsStateWithLifecycle()
    val classDndEnabled by viewModel.classDndEnabled.collectAsStateWithLifecycle()
    val cloudAccountConfig by viewModel.cloudAccountConfig.collectAsStateWithLifecycle()
    val cloudSyncStatus by viewModel.cloudSyncStatus.collectAsStateWithLifecycle()

    SettingsHomeScreen(
        state = state,
        onManageSchedule = onManageSchedule,
        onDisplaySettings = onDisplaySettings,
        onWidgetSettings = onWidgetSettings,
        onCheckUpdate = { viewModel.checkUpdate() },
        selectedMirror = mirror,
        onSelectMirror = onSelectMirror,
        quickImport = quickImport,
        onQuickImportChange = viewModel::setQuickImport,
        reminderEnabled = reminderEnabled,
        onReminderEnabledChange = viewModel::setReminderEnabled,
        reminderAdvanceMinutes = reminderAdvanceMinutes,
        onReminderAdvanceMinutesChange = viewModel::setReminderAdvanceMinutes,
        ongoingNotificationEnabled = ongoingNotificationEnabled,
        onOngoingNotificationEnabledChange = viewModel::setOngoingNotificationEnabled,
        classDndEnabled = classDndEnabled,
        onClassDndEnabledChange = viewModel::setClassDndEnabled,
        autoUpdate = autoUpdate,
        onAutoUpdateChange = viewModel::setAutoUpdate,
        themeMode = themeMode,
        onThemeModeChange = viewModel::setThemeMode,
        themeColor = themeColor,
        onThemeColorChange = viewModel::setThemeColor,
        dynamicColor = dynamicColor,
        onDynamicColorChange = viewModel::setDynamicColor,
        cloudAccountConfig = cloudAccountConfig,
        cloudSyncStatus = cloudSyncStatus,
        onBeginCloudOidcLogin = viewModel::beginCloudOidcLogin,
        onResolveWebScheduleUrl = viewModel::resolveWebScheduleUrl,
        onSyncCloudNow = viewModel::syncCloudNow,
        onCloudSyncModeChange = viewModel::setCloudSyncMode,
        onCloudAutoSyncChange = viewModel::setCloudAutoSync,
        onSaveCloudServerOrigin = viewModel::saveCloudServerOrigin,
        onLogoutCloudAccount = viewModel::logoutCloudAccount,
        onAbout = onAbout,
        onChangelog = onChangelog,
        actionError = error,
    )
}

@Composable
fun SettingsHomeScreen(
    state: SettingsHomeUiState,
    onManageSchedule: () -> Unit = {},
    onDisplaySettings: () -> Unit = {},
    onWidgetSettings: () -> Unit = {},
    onCheckUpdate: () -> Unit = {},
    selectedMirror: DownloadMirror = DownloadMirror.DEFAULT,
    onSelectMirror: () -> Unit = {},
    quickImport: Boolean = false,
    onQuickImportChange: (Boolean) -> Unit = {},
    reminderEnabled: Boolean = false,
    onReminderEnabledChange: (Boolean) -> Unit = {},
    reminderAdvanceMinutes: Int = 15,
    onReminderAdvanceMinutesChange: (Int) -> Unit = {},
    ongoingNotificationEnabled: Boolean = false,
    onOngoingNotificationEnabledChange: (Boolean) -> Unit = {},
    classDndEnabled: Boolean = false,
    onClassDndEnabledChange: (Boolean) -> Unit = {},
    autoUpdate: Boolean = true,
    onAutoUpdateChange: (Boolean) -> Unit = {},
    themeMode: AppThemeMode = AppThemeMode.SYSTEM,
    onThemeModeChange: (AppThemeMode) -> Unit = {},
    themeColor: AppThemeColor = AppThemeColor.SKY_BLUE,
    onThemeColorChange: (AppThemeColor) -> Unit = {},
    dynamicColor: Boolean = false,
    onDynamicColorChange: (Boolean) -> Unit = {},
    cloudAccountConfig: CloudAccountConfig = CloudAccountConfig(),
    cloudSyncStatus: CloudSyncStatus = CloudSyncStatus.Idle,
    onBeginCloudOidcLogin: suspend (String) -> Result<String> = { Result.failure(IllegalStateException("未初始化")) },
    onResolveWebScheduleUrl: suspend () -> String = { CloudAccountConfig.DEFAULT_SERVER_ORIGIN },
    onSyncCloudNow: (CloudSyncDirection) -> Unit = {},
    onCloudSyncModeChange: (CloudSyncMode) -> Unit = {},
    onCloudAutoSyncChange: (Boolean) -> Unit = {},
    onSaveCloudServerOrigin: (String) -> Unit = {},
    onLogoutCloudAccount: () -> Unit = {},
    onAbout: () -> Unit = {},
    onChangelog: () -> Unit = {},
    actionError: String? = null,
) {
    var showThemeDialog by remember { mutableStateOf(false) }
    var showThemeColorDialog by remember { mutableStateOf(false) }
    var showReminderDialog by remember { mutableStateOf(false) }
    var showReminderDiagnostics by remember { mutableStateOf(false) }
    var showCloudAccountDialog by remember { mutableStateOf(false) }
    var showScheduleShareDialog by remember { mutableStateOf(false) }

    val context = LocalContext.current
    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { isGranted ->
        onReminderEnabledChange(isGranted)
    }

    val onToggleReminder: (Boolean) -> Unit = { enabled ->
        if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val hasPermission = ContextCompat.checkSelfPermission(
                context, Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (hasPermission) {
                onReminderEnabledChange(true)
            } else {
                permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        } else {
            onReminderEnabledChange(enabled)
        }
    }

    val ongoingPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { isGranted ->
        onOngoingNotificationEnabledChange(isGranted)
    }

    val onToggleOngoingNotification: (Boolean) -> Unit = { enabled ->
        if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val hasPermission = ContextCompat.checkSelfPermission(
                context, Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (hasPermission) {
                onOngoingNotificationEnabledChange(true)
            } else {
                ongoingPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        } else {
            onOngoingNotificationEnabledChange(enabled)
        }
    }

    var showDndPermissionDialog by remember { mutableStateOf(false) }

    val onToggleClassDnd: (Boolean) -> Unit = { enabled ->
        if (enabled) {
            val hasPolicyAccess = com.example.mobileschedule.data.dnd.ClassDndManager.isNotificationPolicyAccessGranted(context)
            if (hasPolicyAccess) {
                onClassDndEnabledChange(true)
            } else {
                showDndPermissionDialog = true
            }
        } else {
            onClassDndEnabledChange(false)
        }
    }

    val activeName = (state as? SettingsHomeUiState.Ready)?.let { ready ->
        ready.semesters.firstOrNull { it.id == ready.activeId }?.displayName
    }

    val primaryIconBg = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.65f)
    val primaryIconTint = MaterialTheme.colorScheme.primary
    val tertiaryIconBg = MaterialTheme.colorScheme.tertiaryContainer.copy(alpha = 0.7f)
    val tertiaryIconTint = MaterialTheme.colorScheme.tertiary
    val secondaryIconBg = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.85f)
    val secondaryIconTint = MaterialTheme.colorScheme.onSecondaryContainer

    LazyColumn(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .testTag("settings_page"),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item {
            Text(
                "设置",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.fillMaxWidth()
                    .clip(MaterialTheme.shapes.large)
                    .pageHeaderBackground()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
            )
        }
        item {
            val accountTitle = if (cloudAccountConfig.isLoggedIn && cloudAccountConfig.user != null) {
                "${cloudAccountConfig.user.nickname}（已登录）"
            } else {
                "统一账号登录（可选）"
            }
            val accountDesc = if (cloudAccountConfig.isLoggedIn) {
                when (cloudSyncStatus) {
                    is CloudSyncStatus.Syncing -> cloudSyncStatus.message
                    is CloudSyncStatus.Error -> "同步异常：${cloudSyncStatus.message}"
                    is CloudSyncStatus.Synced -> cloudSyncStatus.message
                    CloudSyncStatus.Idle -> if (cloudAccountConfig.autoSyncEnabled) {
                        "已开启与网页课表自动同步"
                    } else {
                        "已登录（自动同步已关闭）"
                    }
                }
            } else {
                "不强制登录；同账号登录后导入的课表可自动同步到网页查看"
            }
            SettingsGroup("云端账号与网页同步") {
                SettingsEntry(
                    title = accountTitle,
                    description = accountDesc,
                    iconRes = R.drawable.ic_cloud,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_cloud_account",
                    onClick = { showCloudAccountDialog = true },
                )
            }
        }
        item {
            SettingsGroup("课表管理") {
                SettingsEntry(
                    title = "管理课表",
                    description = activeName ?: "导入、导出、清除与学期配置",
                    iconRes = R.drawable.ic_calendar_manage,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_manage_schedule",
                    onClick = onManageSchedule,
                )
                SettingsDivider()
                SettingsEntry(
                    title = "分享我的课表（生成分享码）",
                    description = if (cloudAccountConfig.isLoggedIn) {
                        "生成 SC-XXXX-XXXX-XXXX 分享码，同学无需登录即可导入"
                    } else {
                        "生成分享码需先登录统一账号；导入他人课表无需登录"
                    },
                    iconRes = R.drawable.ic_share,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    tag = "settings_share_schedule",
                    onClick = { showScheduleShareDialog = true },
                )
            }
        }
        item {
            SettingsGroup("外观与样式") {
                SettingsEntry(
                    title = "应用主题",
                    description = themeMode.title,
                    iconRes = R.drawable.ic_dark_mode,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_theme_entry",
                    onClick = { showThemeDialog = true },
                )
                SettingsDivider()
                SettingsEntry(
                    title = "主题配色",
                    description = if (dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        "系统壁纸动态取色（莫奈）"
                    } else {
                        "${themeColor.title} · ${themeColor.subtitle}"
                    },
                    iconRes = R.drawable.ic_palette,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    tag = "settings_theme_color_entry",
                    trailingBadge = {
                        Box(
                            Modifier
                                .size(14.dp)
                                .clip(CircleShape)
                                .background(
                                    if (dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                        MaterialTheme.colorScheme.primary
                                    } else {
                                        Color(themeColor.previewColorHex)
                                    },
                                ),
                        )
                    },
                    onClick = { showThemeColorDialog = true },
                )
                SettingsDivider()
                SettingsEntry(
                    title = "桌面小组件定制",
                    description = "背景色、透明度、圆角及展示内容",
                    iconRes = R.drawable.ic_widgets,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    tag = "settings_widget_customization",
                    onClick = onWidgetSettings,
                )
            }
        }
        item {
            SettingsGroup("偏好设置") {
                SettingsEntry(
                    title = "课表显示",
                    description = "课程地点、教师、壁纸与网格排版",
                    iconRes = R.drawable.ic_tune,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_display_settings",
                    onClick = onDisplaySettings,
                )
                SettingsDivider()
                SettingsToggle(
                    title = "快速导入",
                    description = "自动选择当前学年和学期，解析完成后导入并返回课表；同来源学期的课程将被替换。",
                    iconRes = R.drawable.ic_bolt,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    value = quickImport,
                    onChange = onQuickImportChange,
                    tag = "settings_quick_import",
                )
                SettingsDivider()
                SettingsToggle(
                    title = "课前提醒",
                    description = "在课程开始前发送通知提醒，避免遗忘上课",
                    iconRes = R.drawable.ic_notifications,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    value = reminderEnabled,
                    onChange = onToggleReminder,
                    tag = "settings_reminder_enabled",
                )
                if (reminderEnabled) {
                    SettingsDivider()
                    SettingsEntry(
                        title = "提前提醒时间",
                        description = "提前 ${reminderAdvanceMinutes} 分钟提醒",
                        iconRes = R.drawable.ic_history,
                        iconBg = secondaryIconBg,
                        iconTint = secondaryIconTint,
                        tag = "settings_reminder_advance",
                        onClick = { showReminderDialog = true },
                    )
                }
                SettingsDivider()
                SettingsToggle(
                    title = "通知栏常驻上课卡片",
                    description = "当天有课时在通知栏常驻显示当前与下一节课程，下课或结课后自动撤销",
                    iconRes = R.drawable.ic_live_card,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    value = ongoingNotificationEnabled,
                    onChange = onToggleOngoingNotification,
                    tag = "settings_ongoing_notification_enabled",
                )
                SettingsDivider()
                SettingsToggle(
                    title = "上课自动静音",
                    description = "上课时自动开启免打扰/静音，下课后自动恢复原始情景模式",
                    iconRes = R.drawable.ic_dnd,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    value = classDndEnabled,
                    onChange = onToggleClassDnd,
                    tag = "settings_class_dnd_enabled",
                )
                SettingsDivider()
                SettingsEntry(
                    title = "提醒与免打扰诊断",
                    description = "检查通知权限、精确闹钟、已排程数量与最近一次异常",
                    iconRes = R.drawable.ic_notifications,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_reminder_diagnostics",
                    onClick = { showReminderDiagnostics = true },
                )
            }
        }
        item {
            SettingsGroup("应用更新") {
                SettingsEntry(
                    title = "检查新版本",
                    description = "当前版本 v${BuildConfig.VERSION_NAME}",
                    iconRes = R.drawable.ic_update,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_check_update",
                    onClick = onCheckUpdate,
                )
                SettingsDivider()
                SettingsEntry(
                    title = "更新日志",
                    description = "版本演进历史与新特性说明",
                    iconRes = R.drawable.ic_history,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    tag = "settings_changelog_entry",
                    onClick = onChangelog,
                )
                SettingsDivider()
                SettingsEntry(
                    title = "更新源",
                    description = selectedMirror.displayName.substringBefore(" ("),
                    iconRes = R.drawable.ic_cloud,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    tag = "settings_select_mirror",
                    onClick = onSelectMirror,
                )
                SettingsDivider()
                SettingsToggle(
                    title = "自动检查更新",
                    description = "启动时检查新版本，有更新时提醒",
                    iconRes = R.drawable.ic_refresh,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    value = autoUpdate,
                    onChange = onAutoUpdateChange,
                    tag = "settings_auto_update",
                )
            }
        }
        item {
            SettingsGroup("关于与支持") {
                SettingsEntry(
                    title = "关于与帮助",
                    description = "版本、环境信息、开源许可与隐私说明",
                    iconRes = R.drawable.ic_info,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_about_entry",
                    onClick = onAbout,
                )
            }
        }
        if (actionError != null) item { Text(actionError, color = MaterialTheme.colorScheme.error) }
    }

    if (showCloudAccountDialog) {
        CloudAccountSyncDialog(
            config = cloudAccountConfig,
            syncStatus = cloudSyncStatus,
            onDismiss = { showCloudAccountDialog = false },
            onBeginOidcLogin = onBeginCloudOidcLogin,
            onResolveWebScheduleUrl = onResolveWebScheduleUrl,
            onSyncModeChange = onCloudSyncModeChange,
            onSyncNow = onSyncCloudNow,
            onAutoSyncChange = onCloudAutoSyncChange,
            onSaveServerOrigin = onSaveCloudServerOrigin,
            onLogout = onLogoutCloudAccount,
        )
    }

    if (showScheduleShareDialog) {
        ScheduleShareCodeDialogHost(
            onDismiss = { showScheduleShareDialog = false },
            onRequireLogin = {
                showScheduleShareDialog = false
                showCloudAccountDialog = true
            },
        )
    }

    if (showThemeDialog) {
        ThemeSelectionDialog(
            currentMode = themeMode,
            onSelect = {
                onThemeModeChange(it)
                showThemeDialog = false
            },
            onDismiss = { showThemeDialog = false },
        )
    }

    if (showThemeColorDialog) {
        ThemeColorSelectionDialog(
            currentColor = themeColor,
            dynamicColor = dynamicColor,
            onSelectColor = {
                onThemeColorChange(it)
                if (dynamicColor) onDynamicColorChange(false)
            },
            onDynamicColorChange = onDynamicColorChange,
            onDismiss = { showThemeColorDialog = false },
        )
    }

    if (showReminderDialog) {
        ReminderAdvanceDialog(
            currentMinutes = reminderAdvanceMinutes,
            onSelect = {
                onReminderAdvanceMinutesChange(it)
                showReminderDialog = false
            },
            onDismiss = { showReminderDialog = false },
        )
    }

    if (showReminderDiagnostics) {
        val diagnostics = remember { ReminderDiagnostics.snapshot(context).toLines() }
        AlertDialog(
            onDismissRequest = { showReminderDiagnostics = false },
            modifier = Modifier.testTag("reminder_diagnostics_dialog"),
            title = { Text("提醒与免打扰诊断", fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    diagnostics.forEach { line ->
                        Text(line, style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { showReminderDiagnostics = false },
                    modifier = Modifier.testTag("reminder_diagnostics_close"),
                ) {
                    Text("知道了")
                }
            },
        )
    }

    if (showDndPermissionDialog) {
        AlertDialog(
            onDismissRequest = { showDndPermissionDialog = false },
            title = { Text("需要免打扰访问权限") },
            text = { Text("开启上课自动静音需要允许应用修改免打扰与情景模式策略。点击确定前往系统设置授权。") },
            confirmButton = {
                TextButton(
                    onClick = {
                        showDndPermissionDialog = false
                        com.example.mobileschedule.data.dnd.ClassDndManager.openPolicyAccessSettings(context)
                    },
                    modifier = Modifier.testTag("dnd_permission_confirm"),
                ) {
                    Text("前往设置")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { showDndPermissionDialog = false },
                    modifier = Modifier.testTag("dnd_permission_dismiss"),
                ) {
                    Text("取消")
                }
            },
            modifier = Modifier.testTag("dnd_permission_dialog"),
        )
    }
}

@Composable
private fun ThemeColorSelectionDialog(
    currentColor: AppThemeColor,
    dynamicColor: Boolean,
    onSelectColor: (AppThemeColor) -> Unit,
    onDynamicColorChange: (Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val supportsDynamic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(24.dp),
        modifier = Modifier.testTag("theme_color_dialog"),
        title = { Text("主题配色", fontWeight = FontWeight.Bold) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (supportsDynamic) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(
                            1.dp,
                            if (dynamicColor) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onDynamicColorChange(!dynamicColor) },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text("跟随壁纸取色（莫奈）", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    "自动提取 Android 12+ 系统壁纸色板",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Switch(
                                checked = dynamicColor,
                                onCheckedChange = onDynamicColorChange,
                                modifier = Modifier.testTag("theme_dynamic_color_switch"),
                            )
                        }
                    }
                }

                Text(
                    "校园主题色板",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp),
                )

                AppThemeColor.entries.forEach { color ->
                    val isSelected = !dynamicColor && currentColor == color
                    val swatchColor = Color(color.previewColorHex)
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = if (isSelected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f)
                        else MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(
                            if (isSelected) 1.5.dp else 1.dp,
                            if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f),
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelectColor(color) }
                            .testTag("theme_color_option_${color.name.lowercase()}"),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(swatchColor)
                                    .border(
                                        width = if (isSelected) 2.dp else 0.dp,
                                        color = if (isSelected) Color.White else Color.Transparent,
                                        shape = CircleShape,
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (isSelected) {
                                    Icon(
                                        painter = painterResource(R.drawable.ic_check),
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                            Column(Modifier.weight(1f)) {
                                Text(color.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text(color.subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.testTag("theme_color_done"),
            ) {
                Text("完成", fontWeight = FontWeight.SemiBold)
            }
        },
    )
}

@Composable
private fun ReminderAdvanceDialog(
    currentMinutes: Int,
    onSelect: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val presets = listOf(5, 10, 15, 20, 30, 45, 60)
    var isCustom by remember { mutableStateOf(currentMinutes !in presets) }
    var selectedMinutes by remember { mutableIntStateOf(currentMinutes) }
    var customText by remember { mutableStateOf(if (currentMinutes !in presets) currentMinutes.toString() else "") }
    var customError by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("reminder_advance_dialog"),
        title = { Text("提前提醒时间", fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                presets.forEach { minutes ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable {
                                isCustom = false
                                selectedMinutes = minutes
                            }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = (!isCustom && selectedMinutes == minutes),
                            onClick = {
                                isCustom = false
                                selectedMinutes = minutes
                            },
                            modifier = Modifier.testTag("reminder_preset_$minutes"),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("提前 $minutes 分钟", style = MaterialTheme.typography.bodyLarge)
                    }
                }

                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { isCustom = true }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = isCustom,
                        onClick = { isCustom = true },
                        modifier = Modifier.testTag("reminder_preset_custom"),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("自定义分钟数", style = MaterialTheme.typography.bodyLarge)
                }

                if (isCustom) {
                    OutlinedTextField(
                        value = customText,
                        onValueChange = { input ->
                            val filtered = input.filter { it.isDigit() }.take(3)
                            customText = filtered
                            val num = filtered.toIntOrNull()
                            if (num != null && num in 1..180) {
                                customError = false
                                selectedMinutes = num
                            } else {
                                customError = true
                            }
                        },
                        label = { Text("提前分钟数 (1-180)") },
                        singleLine = true,
                        isError = customError,
                        supportingText = if (customError) {
                            { Text("请输入 1 到 180 之间的整数") }
                        } else null,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                            .testTag("reminder_custom_input"),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    if (isCustom) {
                        val num = customText.toIntOrNull()
                        if (num != null && num in 1..180) {
                            onSelect(num)
                        } else {
                            customError = true
                        }
                    } else {
                        onSelect(selectedMinutes)
                    }
                },
                modifier = Modifier.testTag("reminder_confirm_btn"),
            ) {
                Text("确定")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消")
            }
        },
    )
}

@Composable
private fun ThemeSelectionDialog(
    currentMode: AppThemeMode,
    onSelect: (AppThemeMode) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(24.dp),
        title = { Text("选择应用主题", fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                AppThemeMode.entries.forEach { mode ->
                    val tag = when (mode) {
                        AppThemeMode.SYSTEM -> "theme_radio_system"
                        AppThemeMode.LIGHT -> "theme_radio_light"
                        AppThemeMode.DARK -> "theme_radio_dark"
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable { onSelect(mode) }
                            .padding(vertical = 10.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = (currentMode == mode),
                            onClick = { onSelect(mode) },
                            modifier = Modifier.testTag(tag),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(mode.title, style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("取消")
            }
        },
    )
}

@Composable
internal fun SettingsGroup(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(start = 6.dp),
        )
        Surface(
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(vertical = 4.dp), content = content)
        }
    }
}

@Composable
private fun SettingsDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 62.dp, end = 16.dp),
        thickness = 0.5.dp,
        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f),
    )
}

@Composable
private fun SettingsEntry(
    title: String,
    description: String,
    @DrawableRes iconRes: Int,
    iconBg: Color,
    iconTint: Color,
    tag: String,
    trailingBadge: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        color = Color.Transparent,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier
            .fillMaxWidth()
            .testTag(tag),
    ) {
        Row(
            Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SettingsIconContainer(
                iconRes = iconRes,
                containerColor = iconBg,
                iconTint = iconTint,
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
                Text(description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (trailingBadge != null) {
                trailingBadge()
            }
            AppChevronIcon()
        }
    }
}

@Composable
private fun SettingsToggle(
    title: String,
    description: String,
    @DrawableRes iconRes: Int,
    iconBg: Color,
    iconTint: Color,
    value: Boolean,
    onChange: (Boolean) -> Unit,
    tag: String,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { onChange(!value) }
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SettingsIconContainer(
            iconRes = iconRes,
            containerColor = iconBg,
            iconTint = iconTint,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyLarge)
            Text(description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(
            checked = value,
            onCheckedChange = onChange,
            modifier = Modifier.testTag(tag),
        )
    }
}
