package com.example.mobileschedule.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import com.example.mobileschedule.R
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 「分享我的课表（生成分享码）」对话框。
 *
 * - 未登录：清晰提示需先登录统一账号，并给出一键跳转登录入口（导入他人课表无需登录）；
 * - 已登录：选择有效期与次数上限 → 生成 `SC-XXXX-XXXX-XXXX` → 一键复制 → 查看历史分享码并作废。
 */
@Composable
fun ScheduleShareCodeDialogHost(
    onDismiss: () -> Unit,
    onRequireLogin: () -> Unit,
    viewModel: ScheduleShareCodeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val ttl by viewModel.ttl.collectAsStateWithLifecycle()
    val maxUses by viewModel.maxUses.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { viewModel.refresh() }

    ScheduleShareCodeDialog(
        state = state,
        ttl = ttl,
        maxUses = maxUses,
        onTtlChange = viewModel::setTtl,
        onMaxUsesChange = viewModel::setMaxUses,
        onCreate = viewModel::createShare,
        onRevoke = viewModel::revoke,
        onDismissCreated = viewModel::dismissCreated,
        onRequireLogin = onRequireLogin,
        onDismiss = onDismiss,
    )
}

@Composable
fun ScheduleShareCodeDialog(
    state: ScheduleShareCodeUiState,
    ttl: ShareCodeTtlOption,
    maxUses: ShareCodeMaxUsesOption,
    onTtlChange: (ShareCodeTtlOption) -> Unit,
    onMaxUsesChange: (ShareCodeMaxUsesOption) -> Unit,
    onCreate: (String) -> Unit,
    onRevoke: (Long) -> Unit,
    onDismissCreated: () -> Unit,
    onRequireLogin: () -> Unit,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    var labelInput by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("schedule_share_code_dialog"),
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.schedule_share_code_dialog_026), fontWeight = FontWeight.Bold)
                Text(
                    if (state.isLoggedIn) stringResource(R.string.schedule_share_code_dialog_025)
                    else stringResource(R.string.schedule_share_code_dialog_020),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 480.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (!state.isLoggedIn) {
                    LoginRequiredSection(onRequireLogin = onRequireLogin)
                } else {
                    CreateSection(
                        labelInput = labelInput,
                        onLabelChange = { labelInput = it },
                        ttl = ttl,
                        onTtlChange = onTtlChange,
                        maxUses = maxUses,
                        onMaxUsesChange = onMaxUsesChange,
                        creating = state.creating,
                        semesterName = state.semesterName,
                        onCreate = { onCreate(labelInput) },
                    )

                    state.created?.let { created ->
                        CreatedCodeSection(
                            code = created.code,
                            codePreview = created.codePreview,
                            semesterName = created.semesterName,
                            courseCount = created.courseCount,
                            expiresAt = created.expiresAt,
                            onCopy = { copyToClipboard(context, created.code) },
                            onDismiss = onDismissCreated,
                        )
                    }

                    state.error?.let { message ->
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = MaterialTheme.colorScheme.errorContainer,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                message,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(12.dp).testTag("schedule_share_error"),
                            )
                        }
                    }

                    HorizontalDivider()
                    ShareListSection(
                        shares = state.shares,
                        loading = state.loading,
                        onRevoke = onRevoke,
                    )
                }
            }
        },
        confirmButton = {
            if (state.isLoggedIn) {
                Button(
                    onClick = { onCreate(labelInput) },
                    enabled = !state.creating,
                    modifier = Modifier.testTag("schedule_share_create"),
                ) {
                    if (state.creating) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (state.creating) stringResource(R.string.schedule_share_code_dialog_024) else stringResource(R.string.schedule_share_code_dialog_023))
                }
            } else {
                Button(
                    onClick = onRequireLogin,
                    modifier = Modifier.testTag("schedule_share_goto_login"),
                ) { Text(stringResource(R.string.schedule_share_code_dialog_022)) }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.schedule_share_code_dialog_021)) }
        },
    )
}

@Composable
private fun LoginRequiredSection(onRequireLogin: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.schedule_share_code_dialog_020), fontWeight = FontWeight.SemiBold)
            Text(
                stringResource(R.string.schedule_share_code_dialog_019),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedButton(
                onClick = onRequireLogin,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.schedule_share_code_dialog_018)) }
        }
    }
}

@Composable
private fun CreateSection(
    labelInput: String,
    onLabelChange: (String) -> Unit,
    ttl: ShareCodeTtlOption,
    onTtlChange: (ShareCodeTtlOption) -> Unit,
    maxUses: ShareCodeMaxUsesOption,
    onMaxUsesChange: (ShareCodeMaxUsesOption) -> Unit,
    creating: Boolean,
    semesterName: String?,
    onCreate: () -> Unit,
) {
    if (semesterName != null) {
        Text(
            "当前学期：$semesterName",
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
        )
    }
    OutlinedTextField(
        value = labelInput,
        onValueChange = { onLabelChange(it.take(40)) },
        label = { Text(stringResource(R.string.schedule_share_code_dialog_017)) },
        singleLine = true,
        enabled = !creating,
        modifier = Modifier.fillMaxWidth().testTag("schedule_share_label"),
    )

    Text(stringResource(R.string.schedule_share_code_dialog_016), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        ShareCodeTtlOption.entries.forEach { option ->
            FilterChip(
                selected = ttl == option,
                onClick = { onTtlChange(option) },
                label = { Text(option.title) },
                modifier = Modifier.testTag("schedule_share_ttl_${option.name.lowercase()}"),
            )
        }
    }

    Text(stringResource(R.string.schedule_share_code_dialog_015), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        ShareCodeMaxUsesOption.entries.forEach { option ->
            FilterChip(
                selected = maxUses == option,
                onClick = { onMaxUsesChange(option) },
                label = { Text(option.title) },
                modifier = Modifier.testTag("schedule_share_maxuses_${option.name.lowercase()}"),
            )
        }
    }

    Text(
        stringResource(R.string.schedule_share_code_dialog_014),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    OutlinedButton(
        onClick = onCreate,
        enabled = !creating,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) { Text(stringResource(R.string.schedule_share_code_dialog_013)) }
}

@Composable
private fun CreatedCodeSection(
    code: String,
    codePreview: String,
    semesterName: String,
    courseCount: Int,
    expiresAt: Long,
    onCopy: () -> Unit,
    onDismiss: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f),
        modifier = Modifier.fillMaxWidth().testTag("schedule_share_created"),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.schedule_share_code_dialog_012), fontWeight = FontWeight.Bold)
            Text(
                code,
                style = MaterialTheme.typography.headlineSmall,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.testTag("schedule_share_code_text"),
            )
            Text(
                "脱敏预览：$codePreview · $semesterName · $courseCount 门课程",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "有效期至：${formatDateTime(expiresAt)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onCopy,
                    modifier = Modifier.testTag("schedule_share_copy"),
                ) { Text(stringResource(R.string.schedule_share_code_dialog_011)) }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.schedule_share_code_dialog_010)) }
            }
            Text(
                stringResource(R.string.schedule_share_code_dialog_009),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun ShareListSection(
    shares: List<com.example.mobileschedule.data.cloud.ScheduleShareSummaryItem>,
    loading: Boolean,
    onRevoke: (Long) -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(R.string.schedule_share_code_dialog_008), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
        Spacer(Modifier.width(8.dp))
        if (loading) {
            CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
        }
    }
    if (!loading && shares.isEmpty()) {
        Text(
            stringResource(R.string.schedule_share_code_dialog_007),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        shares.forEach { item ->
            val expired = item.expiresAt <= System.currentTimeMillis()
            val exhausted = item.maxUses != null && item.usedCount >= item.maxUses
            val inactive = item.revoked || expired || exhausted
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceContainerLow, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    item.codePreview,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    "${item.semesterName} · ${item.courseCount} 门课程 · 已用 ${item.usedCount}" +
                        if (item.maxUses != null) "/${item.maxUses}" else stringResource(R.string.schedule_share_code_dialog_006),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    if (expired) stringResource(R.string.schedule_share_code_dialog_004) else "有效期至 ${formatDateTime(item.expiresAt)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        when {
                            item.revoked -> stringResource(R.string.schedule_share_code_dialog_005)
                            expired -> stringResource(R.string.schedule_share_code_dialog_004)
                            exhausted -> stringResource(R.string.schedule_share_code_dialog_003)
                            else -> stringResource(R.string.schedule_share_code_dialog_002)
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = if (inactive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                    )
                    Spacer(Modifier.width(8.dp))
                    if (!inactive) {
                        TextButton(
                            onClick = { onRevoke(item.id) },
                            modifier = Modifier.testTag("schedule_share_revoke_${item.id}"),
                        ) { Text(stringResource(R.string.schedule_share_code_dialog_001), style = MaterialTheme.typography.labelMedium) }
                    }
                }
            }
        }
    }
}

private fun formatDateTime(epochMillis: Long): String {
    if (epochMillis <= 0L) return "未知"
    return SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(epochMillis))
}

private fun copyToClipboard(context: Context, text: String) {
    runCatching {
        val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        manager.setPrimaryClip(ClipData.newPlainText("课表分享码", text))
        Toast.makeText(context, context.getString(R.string.schedule_share_code_dialog_toast_01), Toast.LENGTH_SHORT).show()
    }.onFailure {
        Toast.makeText(context, context.getString(R.string.schedule_share_code_dialog_toast_02), Toast.LENGTH_SHORT).show()
    }
}
