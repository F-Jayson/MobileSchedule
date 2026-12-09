package com.example.mobileschedule.ui.settings

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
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
    onBeginCloudOidcLogin: suspend (String) -> Result<String> = { Result.failure(IllegalStateException("账号中心地址尚未就绪，请稍后重试")) },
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
                stringResource(R.string.settings_title),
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
                stringResource(R.string.settings_cloud_logged_in, cloudAccountConfig.user.nickname)
            } else {
                stringResource(R.string.cloud_sync_title_guest)
            }
            val accountDesc = if (cloudAccountConfig.isLoggedIn) {
                when (cloudSyncStatus) {
                    is CloudSyncStatus.Syncing -> cloudSyncStatus.message
                    is CloudSyncStatus.Error -> stringResource(R.string.settings_cloud_sync_error, cloudSyncStatus.message)
                    is CloudSyncStatus.Synced -> cloudSyncStatus.message
                    CloudSyncStatus.Idle -> if (cloudAccountConfig.autoSyncEnabled) {
                        stringResource(R.string.settings_cloud_auto_on)
                    } else {
                        stringResource(R.string.settings_cloud_logged_in_no_sync)
                    }
                }
            } else {
                stringResource(R.string.settings_cloud_hint)
            }
            SettingsGroup(stringResource(R.string.settings_group_cloud)) {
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
            SettingsGroup(stringResource(R.string.settings_group_schedule)) {
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_manage_schedule),
                    description = activeName ?: stringResource(R.string.settings_entry_manage_schedule_desc),
                    iconRes = R.drawable.ic_calendar_manage,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_manage_schedule",
                    onClick = onManageSchedule,
                )
                SettingsDivider()
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_share),
                    description = if (cloudAccountConfig.isLoggedIn) {
                        stringResource(R.string.settings_entry_share_desc_logged_in)
                    } else {
                        stringResource(R.string.settings_entry_share_desc_guest)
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
            SettingsGroup(stringResource(R.string.settings_group_appearance)) {
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_theme),
                    description = themeMode.title,
                    iconRes = R.drawable.ic_dark_mode,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_theme_entry",
                    onClick = { showThemeDialog = true },
                )
                SettingsDivider()
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_palette),
                    description = if (dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        stringResource(R.string.settings_entry_palette_monet)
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
                    title = stringResource(R.string.settings_entry_widget),
                    description = stringResource(R.string.settings_entry_widget_desc),
                    iconRes = R.drawable.ic_widgets,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    tag = "settings_widget_customization",
                    onClick = onWidgetSettings,
                )
            }
        }
        item {
            SettingsGroup(stringResource(R.string.settings_group_preferences)) {
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_display),
                    description = stringResource(R.string.settings_entry_display_desc),
                    iconRes = R.drawable.ic_tune,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_display_settings",
                    onClick = onDisplaySettings,
                )
                SettingsDivider()
                SettingsToggle(
                    title = stringResource(R.string.settings_entry_quick_import),
                    description = stringResource(R.string.settings_entry_quick_import_desc),
                    iconRes = R.drawable.ic_bolt,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    value = quickImport,
                    onChange = onQuickImportChange,
                    tag = "settings_quick_import",
                )
                SettingsDivider()
                SettingsToggle(
                    title = stringResource(R.string.settings_entry_reminder),
                    description = stringResource(R.string.settings_entry_reminder_desc),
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
                        title = stringResource(R.string.settings_entry_reminder_advance),
                        description = stringResource(R.string.settings_entry_reminder_advance_desc, reminderAdvanceMinutes),
                        iconRes = R.drawable.ic_history,
                        iconBg = secondaryIconBg,
                        iconTint = secondaryIconTint,
                        tag = "settings_reminder_advance",
                        onClick = { showReminderDialog = true },
                    )
                }
                SettingsDivider()
                SettingsToggle(
                    title = stringResource(R.string.settings_entry_ongoing),
                    description = stringResource(R.string.settings_entry_ongoing_desc),
                    iconRes = R.drawable.ic_live_card,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    value = ongoingNotificationEnabled,
                    onChange = onToggleOngoingNotification,
                    tag = "settings_ongoing_notification_enabled",
                )
                SettingsDivider()
                SettingsToggle(
                    title = stringResource(R.string.settings_entry_dnd),
                    description = stringResource(R.string.settings_entry_dnd_desc),
                    iconRes = R.drawable.ic_dnd,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    value = classDndEnabled,
                    onChange = onToggleClassDnd,
                    tag = "settings_class_dnd_enabled",
                )
                SettingsDivider()
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_diagnostics),
                    description = stringResource(R.string.settings_entry_diagnostics_desc),
                    iconRes = R.drawable.ic_notifications,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_reminder_diagnostics",
                    onClick = { showReminderDiagnostics = true },
                )
            }
        }
        item {
            SettingsGroup(stringResource(R.string.settings_group_update)) {
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_check_update),
                    description = stringResource(R.string.settings_entry_check_update_desc, BuildConfig.VERSION_NAME),
                    iconRes = R.drawable.ic_update,
                    iconBg = primaryIconBg,
                    iconTint = primaryIconTint,
                    tag = "settings_check_update",
                    onClick = onCheckUpdate,
                )
                SettingsDivider()
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_changelog),
                    description = stringResource(R.string.settings_entry_changelog_desc),
                    iconRes = R.drawable.ic_history,
                    iconBg = secondaryIconBg,
                    iconTint = secondaryIconTint,
                    tag = "settings_changelog_entry",
                    onClick = onChangelog,
                )
                SettingsDivider()
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_update_source),
                    description = selectedMirror.displayName.substringBefore(" ("),
                    iconRes = R.drawable.ic_cloud,
                    iconBg = tertiaryIconBg,
                    iconTint = tertiaryIconTint,
                    tag = "settings_select_mirror",
                    onClick = onSelectMirror,
                )
                SettingsDivider()
                SettingsToggle(
                    title = stringResource(R.string.settings_entry_auto_update),
                    description = stringResource(R.string.settings_entry_auto_update_desc),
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
            SettingsGroup(stringResource(R.string.settings_group_about)) {
                SettingsEntry(
                    title = stringResource(R.string.settings_entry_about),
                    description = stringResource(R.string.settings_entry_about_desc),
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
            title = { Text(stringResource(R.string.settings_entry_diagnostics), fontWeight = FontWeight.Bold) },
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
                    Text(stringResource(R.string.common_ack))
                }
            },
        )
    }

    if (showDndPermissionDialog) {
        AlertDialog(
            onDismissRequest = { showDndPermissionDialog = false },
            title = { Text(stringResource(R.string.settings_dialog_dnd_title)) },
            text = { Text(stringResource(R.string.settings_dialog_dnd_body)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        showDndPermissionDialog = false
                        com.example.mobileschedule.data.dnd.ClassDndManager.openPolicyAccessSettings(context)
                    },
                    modifier = Modifier.testTag("dnd_permission_confirm"),
                ) {
                    Text(stringResource(R.string.common_go_settings))
                }
            },
            dismissButton = {
                TextButton(
                    onClick = { showDndPermissionDialog = false },
                    modifier = Modifier.testTag("dnd_permission_dismiss"),
                ) {
                    Text(stringResource(R.string.common_cancel))
                }
            },
            modifier = Modifier.testTag("dnd_permission_dialog"),
        )
    }
}
