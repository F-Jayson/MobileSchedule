package com.example.mobileschedule.ui.importentry

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.example.mobileschedule.R
import com.example.mobileschedule.data.preferences.AppPreferencesStore
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppPageTopBar
import com.example.mobileschedule.ui.settings.SettingsHomeUiState
import com.example.mobileschedule.ui.settings.SettingsHomeViewModel

@Composable
fun ImportIntroRoute(
    onBack: () -> Unit,
    onConfigure: (Long?) -> Unit,
    onContinue: (Long) -> Unit,
    onShareCodeImported: () -> Unit = {},
    viewModel: SettingsHomeViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val activeId = (state as? SettingsHomeUiState.Ready)?.activeId
    val context = LocalContext.current
    val quickImport = remember { AppPreferencesStore(context).isQuickImportEnabled() }
    var showShareCodeDialog by remember { mutableStateOf(false) }
    ImportIntroScreen(
        state = state,
        onBack = onBack,
        onConfigure = { onConfigure(activeId) },
        onContinue = { activeId?.let(onContinue) },
        quickImport = quickImport,
        onOpenShareCodeImport = { showShareCodeDialog = true },
    )
    if (showShareCodeDialog) {
        ShareCodeImportDialogHost(
            onDismiss = { showShareCodeDialog = false },
            onImported = {
                showShareCodeDialog = false
                onShareCodeImported()
            },
        )
    }
}

/** Entry to the school timetable workflow with the user's selected import preference. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ImportIntroScreen(
    state: SettingsHomeUiState,
    onBack: () -> Unit,
    onConfigure: () -> Unit,
    onContinue: () -> Unit,
    quickImport: Boolean = false,
    onOpenShareCodeImport: () -> Unit = {},
) {
    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("import_intro"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text(stringResource(R.string.import_intro_screen_019), fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    AppBackIconButton(onClick = onBack, testTag = "import_back")
                },
            )
        },
    ) { padding ->
        Column(
            Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // Header card
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.4f),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.25f)),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Surface(
                            shape = CircleShape,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(10.dp),
                        ) {}
                        Text(
                            stringResource(R.string.import_intro_screen_018),
                            modifier = Modifier.padding(start = 8.dp),
                            color = MaterialTheme.colorScheme.primary,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }
                    Text(
                        stringResource(R.string.import_intro_screen_017),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        if (quickImport) stringResource(R.string.import_intro_screen_016)
                        else stringResource(R.string.import_intro_screen_015),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            // 课表分享码入口：未登录也能导入同学分享的课表
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.55f),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.secondary.copy(alpha = 0.35f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("import_share_code_card"),
            ) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Surface(
                            shape = CircleShape,
                            color = MaterialTheme.colorScheme.secondary,
                            modifier = Modifier.size(10.dp),
                        ) {}
                        Text(
                            stringResource(R.string.import_intro_screen_014),
                            modifier = Modifier.padding(start = 8.dp),
                            color = MaterialTheme.colorScheme.secondary,
                            fontWeight = FontWeight.Bold,
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }
                    Text(
                        stringResource(R.string.import_intro_screen_013),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        stringResource(R.string.import_intro_screen_012),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Button(
                        onClick = onOpenShareCodeImport,
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .testTag("import_share_code_button"),
                    ) {
                        Text(stringResource(R.string.import_intro_screen_011), fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            // Steps guide card
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(stringResource(R.string.import_intro_screen_010), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                    Text(
                        if (quickImport) stringResource(R.string.import_intro_screen_009)
                        else stringResource(R.string.import_intro_screen_008),
                        modifier = Modifier.testTag("import_read_only"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }

            when (state) {
                SettingsHomeUiState.Loading -> {
                    Row(
                        Modifier.fillMaxWidth().padding(24.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(strokeWidth = 3.dp, modifier = Modifier.size(24.dp))
                        Text(stringResource(R.string.import_intro_screen_007), modifier = Modifier.padding(start = 12.dp))
                    }
                }
                SettingsHomeUiState.Error -> {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.errorContainer,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            stringResource(R.string.import_intro_screen_006),
                            color = MaterialTheme.colorScheme.onErrorContainer,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                }
                is SettingsHomeUiState.Ready -> {
                    val active = state.semesters.firstOrNull { it.id == state.activeId }
                    val canContinue = active?.config != null

                    Surface(
                        shape = RoundedCornerShape(18.dp),
                        color = if (canContinue) MaterialTheme.colorScheme.surfaceContainerLow
                            else MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.4f),
                        border = BorderStroke(
                            1.dp,
                            if (canContinue) MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)
                            else MaterialTheme.colorScheme.error.copy(alpha = 0.4f)
                        ),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(
                                stringResource(R.string.import_intro_screen_005),
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.titleSmall,
                            )
                            val targetText = when {
                                active == null -> stringResource(R.string.import_intro_screen_004)
                                active.config == null -> "${active.displayName} 尚缺周次或节次配置。"
                                else -> "本地目标学期：${active.displayName}"
                            }
                            Text(
                                targetText,
                                modifier = Modifier.testTag("import_target"),
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = if (canContinue) FontWeight.Medium else FontWeight.Normal,
                                color = if (canContinue) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error,
                            )
                        }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 8.dp)) {
                        Button(
                            onClick = onContinue,
                            enabled = canContinue,
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth().testTag("import_continue"),
                        ) {
                            Text(stringResource(R.string.import_intro_screen_003), fontWeight = FontWeight.SemiBold)
                        }

                        OutlinedButton(
                            onClick = onConfigure,
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth().testTag("import_configure"),
                        ) {
                            Text(if (active == null) stringResource(R.string.import_intro_screen_002) else stringResource(R.string.import_intro_screen_001), fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }
}
