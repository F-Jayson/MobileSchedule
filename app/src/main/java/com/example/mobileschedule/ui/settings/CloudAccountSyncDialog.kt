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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudSyncDirection
import com.example.mobileschedule.data.cloud.CloudSyncMode
import com.example.mobileschedule.data.cloud.CloudSyncStatus
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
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
                text = if (config.isLoggedIn) "云端账号与同步" else "统一账号登录（可选）",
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
                                    "当前为「仅手机 → 网页」单向同步：手机端导入正方教务课表或修改课程后自动同步到网页端（${config.normalizedOrigin}）展示，网页端改动不会覆盖手机课表。"
                                CloudSyncMode.WEB_TO_MOBILE ->
                                    "当前为「仅网页 → 手机」单向同步：以网页端（${config.normalizedOrigin}）课表为准同步到手机，手机本地修改不会覆盖网页。"
                                CloudSyncMode.BIDIRECTIONAL ->
                                    "当前为「手机 ⇄ 网页双向同步」：两端改动按最新版本自动互相覆盖同步（${config.normalizedOrigin}）。"
                            }
                        } else {
                            "本功能为可选项：不登录亦可完整离线使用手机课表。登录同一 auth.fjayson.com 账号后，手机导入的课表将自动同步到网页端查看（默认仅手机 → 网页单向同步）。"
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
                                "最近同步：${fmt.format(Date(config.lastSyncedAt))}（v${config.lastSyncedRevision}）"
                            } else {
                                "尚未同步，点击下方按钮立即同步"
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
                                text = "课表变更自动同步",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                            )
                            Text(
                                text = "导入正方课表或增删课程后自动同步至网页端",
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
                        text = "同步方向",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        text = "控制手机课表与网页课表之间的覆盖方向，当前：${config.syncMode.displayLabel}",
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
                                            "${mode.displayLabel}（默认，推荐）"
                                        } else {
                                            mode.displayLabel
                                        },
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                    )
                                    Text(
                                        text = when (mode) {
                                            CloudSyncMode.MOBILE_TO_WEB ->
                                                "手机教务导入和本地修改自动同步到网页展示；网页端改动不会覆盖手机课表"
                                            CloudSyncMode.WEB_TO_MOBILE ->
                                                "以网页端课表为准单向同步到手机；手机本地修改不会覆盖网页"
                                            CloudSyncMode.BIDIRECTIONAL ->
                                                "两端改动按最新版本自动互相覆盖同步"
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                if (selected) {
                                    Text(
                                        text = "已选",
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
                        CloudSyncMode.MOBILE_TO_WEB -> "立即同步（仅手机 → 网页）"
                        CloudSyncMode.WEB_TO_MOBILE -> "立即同步（仅网页 → 手机）"
                        CloudSyncMode.BIDIRECTIONAL -> "立即同步（手机 ⇄ 网页）"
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
                                    CloudSyncMode.MOBILE_TO_WEB -> "上传到网页"
                                    CloudSyncMode.WEB_TO_MOBILE -> "上传受限"
                                    CloudSyncMode.BIDIRECTIONAL -> "上传覆盖云端"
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
                                    CloudSyncMode.MOBILE_TO_WEB -> "拉取受限"
                                    CloudSyncMode.WEB_TO_MOBILE -> "从网页拉取"
                                    CloudSyncMode.BIDIRECTIONAL -> "拉取覆盖本地"
                                },
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                    Text(
                        text = when (config.syncMode) {
                            CloudSyncMode.MOBILE_TO_WEB ->
                                "「仅手机 → 网页」单向模式已保护本地课表，不会从网页拉取覆盖手机；如需拉取请先切换同步方向。"
                            CloudSyncMode.WEB_TO_MOBILE ->
                                "「仅网页 → 手机」单向模式已保护网页课表，手机不会上传覆盖网页；如需上传请先切换同步方向。"
                            CloudSyncMode.BIDIRECTIONAL ->
                                "双向模式下两端改动按最新版本互相覆盖，请谨慎使用上方强制推拉按钮。"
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
                                    Toast.makeText(context, "无法打开浏览器", Toast.LENGTH_SHORT).show()
                                }
                            }
                        },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (probingRoute) "正在检测可用线路..." else "在浏览器查看网页课表")
                    }
                    HorizontalDivider()
                    TextButton(
                        onClick = onLogout,
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = "退出云端账号（保留手机本地课表）",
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
                                        localError = "无法拉起系统浏览器完成登录，请检查浏览器应用"
                                    }
                                }.onFailure { err ->
                                    localError = err.localizedMessage ?: "无法发起统一账号登录"
                                }
                            }
                        },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (probingRoute) "正在检测最优登录线路..." else "使用 fjayson 统一账号登录")
                    }
                }

                TextButton(
                    onClick = { showServerEditor = !showServerEditor },
                    modifier = Modifier.align(Alignment.End),
                ) {
                    Text(
                        text = if (showServerEditor) "收起服务器地址" else "同步服务器：${config.normalizedOrigin}",
                        style = MaterialTheme.typography.labelSmall,
                    )
                }

                if (showServerEditor) {
                    OutlinedTextField(
                        value = serverOriginInput,
                        onValueChange = { serverOriginInput = it },
                        label = { Text("课表网页服务地址") },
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
                        Text("保存服务器地址")
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("关闭")
            }
        },
    )
}
