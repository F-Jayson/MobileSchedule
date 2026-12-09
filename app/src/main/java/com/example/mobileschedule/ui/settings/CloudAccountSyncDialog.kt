package com.example.mobileschedule.ui.settings

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudSyncDirection
import com.example.mobileschedule.data.cloud.CloudSyncMode
import com.example.mobileschedule.data.cloud.CloudSyncStatus
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import android.annotation.SuppressLint

@Composable
@SuppressLint("LocalContextGetResourceValueCall")
fun CloudAccountSyncDialog(
    config: CloudAccountConfig,
    syncStatus: CloudSyncStatus,
    onDismiss: () -> Unit,
    onBeginOidcLogin: suspend (String) -> Result<String>,
    onResolveWebScheduleUrl: suspend () -> String = { config.normalizedOrigin },
    onSyncModeChange: (CloudSyncMode) -> Unit = {},
    onSyncNow: (CloudSyncDirection) -> Unit,
    onAutoSyncChange: (Boolean) -> Unit,
    onSaveServerOrigin: (String) -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    val coroutineScope = rememberCoroutineScope()
    var serverOriginInput by remember(config.serverOrigin) { mutableStateOf(config.serverOrigin) }
    var showServerEditor by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf<String?>(null) }
    var probingRoute by remember { mutableStateOf(false) }

    val isSyncing = syncStatus is CloudSyncStatus.Syncing || probingRoute

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                text = if (config.isLoggedIn) {
                    stringResource(R.string.cloud_sync_title_logged_in)
                } else {
                    stringResource(R.string.cloud_sync_title_guest)
                },
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f),
                ) {
                    Text(
                        text = if (config.isLoggedIn) {
                            when (config.syncMode) {
                                CloudSyncMode.MOBILE_TO_WEB ->
                                    stringResource(R.string.cloud_sync_mode_desc_mobile_to_web, config.normalizedOrigin)
                                CloudSyncMode.WEB_TO_MOBILE ->
                                    stringResource(R.string.cloud_sync_mode_desc_web_to_mobile, config.normalizedOrigin)
                                CloudSyncMode.BIDIRECTIONAL ->
                                    stringResource(R.string.cloud_sync_mode_desc_bidirectional, config.normalizedOrigin)
                            }
                        } else {
                            stringResource(R.string.cloud_sync_guest_hint)
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                        modifier = Modifier.padding(12.dp),
                    )
                }

                if (config.isLoggedIn && config.user != null) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = config.user.nickname,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                            if (!config.user.email.isNullOrBlank()) {
                                Text(
                                    text = config.user.email,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            val lastSyncLabel = if (config.lastSyncedAt > 0L) {
                                val fmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())
                                stringResource(
                                    R.string.cloud_sync_last_sync,
                                    fmt.format(Date(config.lastSyncedAt)),
                                    config.lastSyncedRevision,
                                )
                            } else {
                                stringResource(R.string.cloud_sync_never_synced)
                            }
                            Text(
                                text = lastSyncLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = stringResource(R.string.cloud_sync_auto_sync_title),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = stringResource(R.string.cloud_sync_auto_sync_desc),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Spacer(Modifier.width(8.dp))
                        Switch(
                            checked = config.autoSyncEnabled,
                            onCheckedChange = onAutoSyncChange,
                        )
                    }
                }

                // 同步方向三档切换（默认「仅手机 → 网页」）
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = stringResource(R.string.cloud_sync_direction_title),
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        text = stringResource(R.string.cloud_sync_direction_desc, config.syncMode.displayLabel),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    CloudSyncMode.entries.forEach { mode ->
                        val selected = config.syncMode == mode
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) {
                                MaterialTheme.colorScheme.secondaryContainer
                            } else {
                                MaterialTheme.colorScheme.surfaceContainerLow
                            },
                            border = if (selected) {
                                BorderStroke(1.dp, MaterialTheme.colorScheme.primary)
                            } else {
                                BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !isSyncing) { onSyncModeChange(mode) },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = if (mode == CloudSyncMode.MOBILE_TO_WEB) {
                                            stringResource(R.string.cloud_sync_mode_default_suffix, mode.displayLabel)
                                        } else {
                                            mode.displayLabel
                                        },
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                    )
                                    Text(
                                        text = when (mode) {
                                            CloudSyncMode.MOBILE_TO_WEB ->
                                                stringResource(R.string.cloud_sync_mode_help_mobile_to_web)
                                            CloudSyncMode.WEB_TO_MOBILE ->
                                                stringResource(R.string.cloud_sync_mode_help_web_to_mobile)
                                            CloudSyncMode.BIDIRECTIONAL ->
                                                stringResource(R.string.cloud_sync_mode_help_bidirectional)
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (selected) {
                                    Text(
                                        text = stringResource(R.string.cloud_sync_selected),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                    }
                }

                when (syncStatus) {
                    is CloudSyncStatus.Syncing -> {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            Text(
                                text = syncStatus.message,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                    is CloudSyncStatus.Synced -> {
                        Text(
                            text = syncStatus.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    is CloudSyncStatus.Error -> {
                        Text(
                            text = syncStatus.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                    CloudSyncStatus.Idle -> Unit
                }

                if (!localError.isNullOrBlank()) {
                    Text(
                        text = localError!!,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }

                if (config.isLoggedIn) {
                    // 主操作按当前同步方向决定文案与目标动作
                    val primaryLabel = when (config.syncMode) {
                        CloudSyncMode.MOBILE_TO_WEB -> stringResource(R.string.cloud_sync_action_sync_mobile_to_web)
                        CloudSyncMode.WEB_TO_MOBILE -> stringResource(R.string.cloud_sync_action_sync_web_to_mobile)
                        CloudSyncMode.BIDIRECTIONAL -> stringResource(R.string.cloud_sync_action_sync_bidirectional)
                    }
                    Button(
                        onClick = { onSyncNow(CloudSyncDirection.AUTO) },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(primaryLabel)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { onSyncNow(CloudSyncDirection.FORCE_PUSH) },
                            enabled = !isSyncing && config.syncMode.allowsLocalPush,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(
                                text = when (config.syncMode) {
                                    CloudSyncMode.MOBILE_TO_WEB -> stringResource(R.string.cloud_sync_action_upload)
                                    CloudSyncMode.WEB_TO_MOBILE -> stringResource(R.string.cloud_sync_action_upload_blocked)
                                    CloudSyncMode.BIDIRECTIONAL -> stringResource(R.string.cloud_sync_action_upload_overwrite)
                                },
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                        OutlinedButton(
                            onClick = { onSyncNow(CloudSyncDirection.FORCE_PULL) },
                            enabled = !isSyncing && config.syncMode.allowsRemotePull,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text(
                                text = when (config.syncMode) {
                                    CloudSyncMode.MOBILE_TO_WEB -> stringResource(R.string.cloud_sync_action_pull_blocked)
                                    CloudSyncMode.WEB_TO_MOBILE -> stringResource(R.string.cloud_sync_action_pull)
                                    CloudSyncMode.BIDIRECTIONAL -> stringResource(R.string.cloud_sync_action_pull_overwrite)
                                },
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                    Text(
                        text = when (config.syncMode) {
                            CloudSyncMode.MOBILE_TO_WEB ->
                                stringResource(R.string.cloud_sync_guard_mobile_to_web)
                            CloudSyncMode.WEB_TO_MOBILE ->
                                stringResource(R.string.cloud_sync_guard_web_to_mobile)
                            CloudSyncMode.BIDIRECTIONAL ->
                                stringResource(R.string.cloud_sync_guard_bidirectional)
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    OutlinedButton(
                        onClick = {
                            if (probingRoute) return@OutlinedButton
                            coroutineScope.launch {
                                probingRoute = true
                                val targetUrl = runCatching { onResolveWebScheduleUrl() }
                                    .getOrDefault(config.normalizedOrigin)
                                probingRoute = false
                                runCatching {
                                    context.startActivity(
                                        Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)),
                                    )
                                }.onFailure {
                                    Toast.makeText(
                                        context,
                                        context.getString(R.string.cloud_sync_toast_browser_failed),
                                        Toast.LENGTH_SHORT,
                                    ).show()
                                }
                            }
                        },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            if (probingRoute) {
                                stringResource(R.string.cloud_sync_probing_route)
                            } else {
                                stringResource(R.string.cloud_sync_open_web)
                            },
                        )
                    }
                    HorizontalDivider()
                    TextButton(
                        onClick = onLogout,
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = stringResource(R.string.cloud_sync_logout),
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                } else {
                    Button(
                        onClick = {
                            if (probingRoute) return@Button
                            localError = null
                            coroutineScope.launch {
                                probingRoute = true
                                val result = onBeginOidcLogin(serverOriginInput)
                                probingRoute = false
                                result.onSuccess { url ->
                                    runCatching {
                                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                                    }.onFailure {
                                        localError = context.getString(R.string.cloud_sync_error_open_browser)
                                    }
                                }.onFailure { err ->
                                    localError = err.localizedMessage ?: context.getString(R.string.cloud_sync_error_start_login)
                                }
                            }
                        },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            if (probingRoute) {
                                stringResource(R.string.cloud_sync_probing_login)
                            } else {
                                stringResource(R.string.cloud_sync_login)
                            },
                        )
                    }
                }

                TextButton(
                    onClick = { showServerEditor = !showServerEditor },
                    modifier = Modifier.align(Alignment.End),
                ) {
                    Text(
                        text = if (showServerEditor) {
                            stringResource(R.string.cloud_sync_collapse_server)
                        } else {
                            stringResource(R.string.cloud_sync_server_label, config.normalizedOrigin)
                        },
                        style = MaterialTheme.typography.labelSmall,
                    )
                }

                if (showServerEditor) {
                    OutlinedTextField(
                        value = serverOriginInput,
                        onValueChange = { serverOriginInput = it },
                        label = { Text(stringResource(R.string.cloud_sync_server_field)) },
                        placeholder = { Text(CloudAccountConfig.DEFAULT_SERVER_ORIGIN) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedButton(
                        onClick = {
                            localError = null
                            onSaveServerOrigin(serverOriginInput)
                            showServerEditor = false
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(stringResource(R.string.cloud_sync_server_save))
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.common_close))
            }
        },
    )
}
