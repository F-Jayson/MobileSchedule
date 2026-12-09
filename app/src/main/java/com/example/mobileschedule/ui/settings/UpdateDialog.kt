package com.example.mobileschedule.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.foundation.clickable
import com.example.mobileschedule.R
import com.example.mobileschedule.data.model.AppUpdateInfo
import com.example.mobileschedule.data.model.DownloadMirror
import com.example.mobileschedule.data.updater.DeviceAbiMatcher
import com.example.mobileschedule.ui.common.MarkdownText
import java.io.File
import java.util.Locale

sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data object Checking : UpdateUiState
    data class Latest(val info: AppUpdateInfo) : UpdateUiState
    data class Available(val info: AppUpdateInfo) : UpdateUiState
    data class Downloading(
        val info: AppUpdateInfo,
        val progress: Float,
        val downloadedBytes: Long,
        val totalBytes: Long,
    ) : UpdateUiState
    data class ReadyToInstall(
        val info: AppUpdateInfo,
        val apkFile: File,
    ) : UpdateUiState
    data class Error(
        val message: String,
        val info: AppUpdateInfo? = null,
    ) : UpdateUiState
}

internal fun formatFileSize(bytes: Long): String {
    if (bytes <= 0) return "0 B"
    val kb = bytes / 1024.0
    val mb = kb / 1024.0
    val gb = mb / 1024.0
    return when {
        gb >= 1.0 -> String.format(Locale.US, "%.2f GB", gb)
        mb >= 1.0 -> String.format(Locale.US, "%.1f MB", mb)
        kb >= 1.0 -> String.format(Locale.US, "%.1f KB", kb)
        else -> "$bytes B"
    }
}

@Composable
fun UpdateDialog(
    state: UpdateUiState,
    currentMirror: DownloadMirror = DownloadMirror.DEFAULT,
    onDismiss: () -> Unit,
    onRetry: () -> Unit,
    onStartDownload: (AppUpdateInfo) -> Unit,
    onCancelDownload: () -> Unit,
    onInstall: (File) -> Unit,
    onOpenBrowser: (String) -> Unit,
    onSelectMirror: () -> Unit = {},
) {
    if (state is UpdateUiState.Idle) return

    val isForceUpdate = when (state) {
        is UpdateUiState.Available -> state.info.forceUpdate
        is UpdateUiState.Downloading -> state.info.forceUpdate
        is UpdateUiState.ReadyToInstall -> state.info.forceUpdate
        else -> false
    }

    AlertDialog(
        onDismissRequest = {
            if (!isForceUpdate) {
                if (state is UpdateUiState.Downloading) {
                    onCancelDownload()
                } else {
                    onDismiss()
                }
            }
        },
        properties = DialogProperties(
            dismissOnBackPress = !isForceUpdate,
            dismissOnClickOutside = !isForceUpdate,
        ),
        shape = RoundedCornerShape(24.dp),
        modifier = Modifier.testTag("update_dialog"),
        title = {
            when (state) {
                UpdateUiState.Idle -> Unit
                UpdateUiState.Checking -> Text(stringResource(R.string.update_dialog_023), fontWeight = FontWeight.Bold)
                is UpdateUiState.Latest -> Text(stringResource(R.string.update_dialog_022), fontWeight = FontWeight.Bold)
                is UpdateUiState.Available -> {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text("发现新版本 v${state.info.latestVersionName}", fontWeight = FontWeight.Bold)
                        if (state.info.forceUpdate) {
                            Surface(
                                shape = RoundedCornerShape(4.dp),
                                color = MaterialTheme.colorScheme.error,
                            ) {
                                Text(
                                    stringResource(R.string.update_dialog_021),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onError,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                        }
                    }
                }
                is UpdateUiState.Downloading -> Text(stringResource(R.string.update_dialog_020), fontWeight = FontWeight.Bold)
                is UpdateUiState.ReadyToInstall -> Text(stringResource(R.string.update_dialog_019), fontWeight = FontWeight.Bold)
                is UpdateUiState.Error -> Text(stringResource(R.string.update_dialog_018), fontWeight = FontWeight.Bold)
            }
        },
        text = {
            when (state) {
                UpdateUiState.Idle -> Unit
                UpdateUiState.Checking -> {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        CircularProgressIndicator(strokeWidth = 3.dp, modifier = Modifier.size(28.dp))
                        Text(stringResource(R.string.update_dialog_017), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                is UpdateUiState.Latest -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "当前版本 (v${state.info.currentVersionName}) 已是最新版，暂无可用更新。",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
                is UpdateUiState.Available -> {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                "当前: v${state.info.currentVersionName}  →  最新: v${state.info.latestVersionName}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.SemiBold,
                            )
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                state.info.targetAbi?.let { abi ->
                                    Surface(
                                        shape = RoundedCornerShape(4.dp),
                                        color = MaterialTheme.colorScheme.secondaryContainer,
                                    ) {
                                        Text(
                                            DeviceAbiMatcher.getAbiDisplayName(abi),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                                state.info.apkSize?.let { size ->
                                    Text(
                                        formatFileSize(size),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }

                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onSelectMirror() },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 10.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "下载源: ${currentMirror.displayName.substringBefore(" (")}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                                    fontWeight = FontWeight.Medium,
                                )
                                Text(
                                    stringResource(R.string.update_dialog_016),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                        }

                        Text(stringResource(R.string.update_dialog_015), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)

                        if (state.info.forceUpdate) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.7f),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    stringResource(R.string.update_dialog_014),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onErrorContainer,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }

                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 180.dp),
                        ) {
                            Column(
                                modifier = Modifier
                                    .padding(12.dp)
                                    .verticalScroll(rememberScrollState()),
                            ) {
                                MarkdownText(
                                    markdown = state.info.releaseNotes,
                                    textColor = MaterialTheme.colorScheme.onSurfaceVariant,
                                    baseTextStyle = MaterialTheme.typography.bodyMedium.copy(lineHeight = 20.sp),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }
                }
                is UpdateUiState.Downloading -> {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        // 服务器未给出 Content-Length 时（totalBytes <= 0）进度无从计算，
                        // 用不确定进度条代替恒为 0% 的假进度。
                        if (state.totalBytes > 0) {
                            LinearProgressIndicator(
                                progress = { state.progress },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(8.dp)
                                    .clip(RoundedCornerShape(4.dp)),
                            )
                        } else {
                            LinearProgressIndicator(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(8.dp)
                                    .clip(RoundedCornerShape(4.dp)),
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                if (state.totalBytes > 0) {
                                    "${(state.progress * 100).toInt()}%"
                                } else {
                                    stringResource(R.string.update_dialog_013)
                                },
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Text(
                                if (state.totalBytes > 0)
                                    "${formatFileSize(state.downloadedBytes)} / ${formatFileSize(state.totalBytes)}"
                                else
                                    formatFileSize(state.downloadedBytes),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                is UpdateUiState.ReadyToInstall -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "新版本 v${state.info.latestVersionName} 已下载完毕，准备好安装应用更新。",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }
                }
                is UpdateUiState.Error -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            state.message,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            }
        },
        confirmButton = {
            when (state) {
                UpdateUiState.Idle -> Unit
                UpdateUiState.Checking -> Unit
                is UpdateUiState.Latest -> {
                    Button(
                        onClick = onDismiss,
                        modifier = Modifier.testTag("update_dialog_confirm"),
                    ) {
                        Text(stringResource(R.string.update_dialog_012))
                    }
                }
                is UpdateUiState.Available -> {
                    if (state.info.downloadUrl != null) {
                        Button(
                            onClick = { onStartDownload(state.info) },
                            modifier = Modifier.testTag("update_dialog_confirm"),
                        ) {
                            Text(stringResource(R.string.update_dialog_011))
                        }
                    } else {
                        Button(
                            onClick = { onOpenBrowser(state.info.browserUrl) },
                            modifier = Modifier.testTag("update_dialog_confirm"),
                        ) {
                            Text(stringResource(R.string.update_dialog_010))
                        }
                    }
                }
                is UpdateUiState.Downloading -> {
                    OutlinedButton(
                        onClick = { onOpenBrowser(state.info.browserUrl) },
                        modifier = Modifier.testTag("update_dialog_browser"),
                    ) {
                        Text(stringResource(R.string.update_dialog_009))
                    }
                }
                is UpdateUiState.ReadyToInstall -> {
                    Button(
                        onClick = { onInstall(state.apkFile) },
                        modifier = Modifier.testTag("update_dialog_confirm"),
                    ) {
                        Text(stringResource(R.string.update_dialog_008))
                    }
                }
                is UpdateUiState.Error -> {
                    Button(
                        onClick = onRetry,
                        modifier = Modifier.testTag("update_dialog_confirm"),
                    ) {
                        Text(stringResource(R.string.update_dialog_007))
                    }
                }
            }
        },
        dismissButton = {
            when (state) {
                UpdateUiState.Idle -> Unit
                UpdateUiState.Checking -> {
                    TextButton(
                        onClick = onDismiss,
                        modifier = Modifier.testTag("update_dialog_dismiss"),
                    ) {
                        Text(stringResource(R.string.update_dialog_005))
                    }
                }
                is UpdateUiState.Latest -> Unit
                is UpdateUiState.Available -> {
                    Row {
                        TextButton(
                            onClick = { onOpenBrowser(state.info.browserUrl) },
                            modifier = Modifier.testTag("update_dialog_browser"),
                        ) {
                            Text(stringResource(R.string.update_dialog_002))
                        }
                        if (!state.info.forceUpdate) {
                            Spacer(Modifier.width(4.dp))
                            TextButton(
                                onClick = onDismiss,
                                modifier = Modifier.testTag("update_dialog_dismiss"),
                            ) {
                                Text(stringResource(R.string.update_dialog_006))
                            }
                        }
                    }
                }
                is UpdateUiState.Downloading -> {
                    TextButton(
                        onClick = onCancelDownload,
                        modifier = Modifier.testTag("update_dialog_dismiss"),
                    ) {
                        Text(stringResource(R.string.update_dialog_005))
                    }
                }
                is UpdateUiState.ReadyToInstall -> {
                    if (!state.info.forceUpdate) {
                        TextButton(
                            onClick = onDismiss,
                            modifier = Modifier.testTag("update_dialog_dismiss"),
                        ) {
                            Text(stringResource(R.string.update_dialog_004))
                        }
                    }
                }
                is UpdateUiState.Error -> {
                    Row {
                        TextButton(
                            onClick = onSelectMirror,
                            modifier = Modifier.testTag("update_dialog_switch_mirror"),
                        ) {
                            Text(stringResource(R.string.update_dialog_003))
                        }
                        Spacer(Modifier.width(4.dp))
                        state.info?.browserUrl?.let { url ->
                            TextButton(
                                onClick = { onOpenBrowser(url) },
                                modifier = Modifier.testTag("update_dialog_browser"),
                            ) {
                                Text(stringResource(R.string.update_dialog_002))
                            }
                            Spacer(Modifier.width(4.dp))
                        }
                        TextButton(
                            onClick = onDismiss,
                            modifier = Modifier.testTag("update_dialog_dismiss"),
                        ) {
                            Text(stringResource(R.string.update_dialog_001))
                        }
                    }
                }
            }
        },
    )
}
