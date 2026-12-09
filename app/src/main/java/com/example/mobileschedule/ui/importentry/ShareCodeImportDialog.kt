package com.example.mobileschedule.ui.importentry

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
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.R
import com.example.mobileschedule.data.cloud.RedeemedScheduleShareResult

/**
 * 「通过课表分享码导入」对话框：未登录即可兑换 `SC-XXXX-XXXX-XXXX` 预览并导入课表。
 *
 * 流程：输入分享码 → 获取课表预览（引擎兑换，无需登录）→ 选择替换/追加 → 写入本地课表。
 */
@Composable
fun ShareCodeImportDialogHost(
    onDismiss: () -> Unit,
    onImported: (String) -> Unit,
    viewModel: ShareCodeImportViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val mode by viewModel.mode.collectAsStateWithLifecycle()
    ShareCodeImportDialog(
        state = state,
        mode = mode,
        onModeChange = viewModel::setMode,
        onFetchPreview = viewModel::fetchPreview,
        onConfirmImport = { share -> viewModel.importShare(share, mode) },
        onDismiss = {
            viewModel.reset()
            onDismiss()
        },
        onImported = onImported,
        courseSummary = viewModel::courseSummaryText,
    )
}

@Composable
fun ShareCodeImportDialog(
    state: ShareCodeImportState,
    mode: ShareCodeImportMode,
    onModeChange: (ShareCodeImportMode) -> Unit,
    onFetchPreview: (String) -> Unit,
    onConfirmImport: (RedeemedScheduleShareResult) -> Unit,
    onDismiss: () -> Unit,
    onImported: (String) -> Unit,
    courseSummary: (com.example.mobileschedule.data.cloud.RedeemedScheduleShareCourse) -> String,
) {
    var codeInput by remember { mutableStateOf("") }
    val busy = state is ShareCodeImportState.Loading || state is ShareCodeImportState.Importing

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        modifier = Modifier.testTag("share_code_import_dialog"),
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(stringResource(R.string.share_code_import_dialog_018), fontWeight = FontWeight.Bold)
                Text(
                    stringResource(R.string.share_code_import_dialog_017),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                when (val current = state) {
                    ShareCodeImportState.Idle, is ShareCodeImportState.Loading -> {
                        CodeInputSection(
                            codeInput = codeInput,
                            onCodeChange = { codeInput = it },
                            enabled = !busy,
                            loading = state is ShareCodeImportState.Loading,
                            onFetchPreview = { onFetchPreview(codeInput) },
                        )
                        InfoHint(
                            stringResource(R.string.share_code_import_dialog_016),
                        )
                    }

                    is ShareCodeImportState.Preview -> {
                        SharePreviewSection(
                            share = current.share,
                            mode = mode,
                            onModeChange = onModeChange,
                            courseSummary = courseSummary,
                        )
                    }

                    is ShareCodeImportState.Importing -> {
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 24.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(strokeWidth = 3.dp, modifier = Modifier.size(24.dp))
                            Text(stringResource(R.string.share_code_import_dialog_015), modifier = Modifier.padding(start = 12.dp))
                        }
                    }

                    is ShareCodeImportState.Done -> {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                Modifier.padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(stringResource(R.string.share_code_import_dialog_014), fontWeight = FontWeight.Bold)
                                Text(
                                    "学期：${current.semesterName}",
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                                Text(
                                    "已写入 ${current.insertedCount} 门课程" +
                                        if (current.skippedCount > 0) {
                                            "，跳过 ${current.skippedCount} 门超出当前学期周次/节次范围的课程"
                                        } else "",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                if (current.createdSemester) {
                                    Text(
                                        stringResource(R.string.share_code_import_dialog_013),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.primary,
                                    )
                                }
                            }
                        }
                    }

                    is ShareCodeImportState.Error -> {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = MaterialTheme.colorScheme.errorContainer,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                current.message,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                modifier = Modifier.padding(16.dp).testTag("share_code_import_error"),
                            )
                        }
                        CodeInputSection(
                            codeInput = codeInput,
                            onCodeChange = { codeInput = it },
                            enabled = true,
                            loading = false,
                            onFetchPreview = { onFetchPreview(codeInput) },
                        )
                    }
                }
            }
        },
        confirmButton = {
            when (val current = state) {
                is ShareCodeImportState.Preview -> Button(
                    onClick = { onConfirmImport(current.share) },
                    modifier = Modifier.testTag("share_code_import_confirm"),
                ) {
                    Text(if (mode == ShareCodeImportMode.REPLACE) stringResource(R.string.share_code_import_dialog_012) else stringResource(R.string.share_code_import_dialog_004))
                }

                is ShareCodeImportState.Done -> Button(
                    onClick = { onImported(current.semesterName) },
                    modifier = Modifier.testTag("share_code_import_done"),
                ) { Text(stringResource(R.string.share_code_import_dialog_011)) }

                else -> Button(
                    onClick = { onFetchPreview(codeInput) },
                    enabled = !busy && codeInput.isNotBlank(),
                    modifier = Modifier.testTag("share_code_fetch_preview"),
                ) { Text(if (busy) stringResource(R.string.share_code_import_dialog_010) else stringResource(R.string.share_code_import_dialog_007)) }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) { Text(stringResource(R.string.share_code_import_dialog_009)) }
        },
    )
}

@Composable
private fun CodeInputSection(
    codeInput: String,
    onCodeChange: (String) -> Unit,
    enabled: Boolean,
    loading: Boolean,
    onFetchPreview: () -> Unit,
) {
    OutlinedTextField(
        value = codeInput,
        onValueChange = { raw ->
            // 自动大写并只保留字母数字与连字符，避免误输入
            val filtered = raw.uppercase().filter { it.isLetterOrDigit() || it == '-' }.take(19)
            onCodeChange(filtered)
        },
        label = { Text(stringResource(R.string.share_code_import_dialog_008)) },
        placeholder = { Text("SC-XXXX-XXXX-XXXX") },
        singleLine = true,
        enabled = enabled,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
        modifier = Modifier.fillMaxWidth().testTag("share_code_input"),
    )
    OutlinedButton(
        onClick = onFetchPreview,
        enabled = enabled && codeInput.isNotBlank(),
        modifier = Modifier.fillMaxWidth(),
    ) {
        if (loading) {
            CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(stringResource(R.string.share_code_import_dialog_007))
    }
}

@Composable
private fun SharePreviewSection(
    share: RedeemedScheduleShareResult,
    mode: ShareCodeImportMode,
    onModeChange: (ShareCodeImportMode) -> Unit,
    courseSummary: (com.example.mobileschedule.data.cloud.RedeemedScheduleShareCourse) -> String,
) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                "分享人：${share.ownerLabel}",
                fontWeight = FontWeight.SemiBold,
                style = MaterialTheme.typography.titleSmall,
            )
            Text(
                "学期：${share.semesterName}",
                style = MaterialTheme.typography.bodyMedium,
            )
            Text(
                "课程数量：${share.courses.size} 门 · 共 ${share.totalWeeks} 周 / 每天 ${share.totalSections} 节",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (share.label.isNotBlank() && share.label != share.semesterName) {
                Text(
                    "备注：${share.label}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    Text(stringResource(R.string.share_code_import_dialog_006), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            selected = mode == ShareCodeImportMode.REPLACE,
            onClick = { onModeChange(ShareCodeImportMode.REPLACE) },
            label = { Text(stringResource(R.string.share_code_import_dialog_005)) },
            modifier = Modifier.testTag("share_code_mode_replace"),
        )
        FilterChip(
            selected = mode == ShareCodeImportMode.APPEND,
            onClick = { onModeChange(ShareCodeImportMode.APPEND) },
            label = { Text(stringResource(R.string.share_code_import_dialog_004)) },
            modifier = Modifier.testTag("share_code_mode_append"),
        )
    }
    Text(
        when (mode) {
            ShareCodeImportMode.REPLACE ->
                stringResource(R.string.share_code_import_dialog_003)
            ShareCodeImportMode.APPEND ->
                stringResource(R.string.share_code_import_dialog_002)
        },
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    HorizontalDivider()
    Text(stringResource(R.string.share_code_import_dialog_001), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleSmall)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        share.courses.forEach { course ->
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(
                        MaterialTheme.colorScheme.surfaceContainerLow,
                        RoundedCornerShape(10.dp),
                    )
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(course.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                Text(
                    courseSummary(course),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (!course.teacher.isNullOrBlank()) {
                    Text(
                        "教师：${course.teacher}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun InfoHint(text: String) {
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.5f),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.padding(12.dp),
        )
    }
}
