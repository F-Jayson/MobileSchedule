package com.example.mobileschedule.ui.settings

import android.content.Intent
import android.net.Uri
import android.widget.Toast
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
import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudSyncDirection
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
    onDevLogin: (String) -> Unit,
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
                            "在手机端导入正方教务课表或修改课程后，将自动同步到网页端（${config.normalizedOrigin}）查看；在网页端修改也会自动同步回手机。"
                        } else {
                            "本功能为可选项：不登录亦可完整离线使用手机课表。登录同一 auth.fjayson.com 账号后，手机导入的课表将自动同步到网页端查看。"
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
                    Button(
                        onClick = { onSyncNow(CloudSyncDirection.AUTO) },
                        enabled = !isSyncing,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("立即同步（手机 ⇄ 网页）")
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = { onSyncNow(CloudSyncDirection.FORCE_PUSH) },
                            enabled = !isSyncing,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("上传覆盖云端", style = MaterialTheme.typography.labelMedium)
                        }
                        OutlinedButton(
                            onClick = { onSyncNow(CloudSyncDirection.FORCE_PULL) },
                            enabled = !isSyncing,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("拉取覆盖本地", style = MaterialTheme.typography.labelMedium)
                        }
                    }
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
                    if (BuildConfig.DEBUG) {
                        OutlinedButton(
                            onClick = {
                                localError = null
                                onDevLogin(serverOriginInput)
                            },
                            enabled = !isSyncing,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("本地开发快捷登录（仅 Debug）")
                        }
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
