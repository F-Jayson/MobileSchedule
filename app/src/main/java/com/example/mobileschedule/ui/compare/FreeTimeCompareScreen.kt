package com.example.mobileschedule.ui.compare

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.R
import com.example.mobileschedule.data.cloud.CloudAccountClient
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import com.example.mobileschedule.data.cloud.CloudAccountSyncManager
import com.example.mobileschedule.data.cloud.CloudSyncDirection
import com.example.mobileschedule.data.cloud.CreatedShareKeyResult
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppIcon
import com.example.mobileschedule.ui.common.AppPageTopBar
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import android.annotation.SuppressLint

data class FreeTimeCompareSelfState(
    val selfSchedule: PeerSchedule? = null,
    val totalWeeks: Int = 18,
    val totalSections: Int = 10,
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FreeTimeCompareViewModel @Inject constructor(
    repository: ScheduleRepository,
    private val accountStore: CloudAccountStore,
    private val accountClient: CloudAccountClient,
    private val syncManager: CloudAccountSyncManager,
) : ViewModel() {
    val accountConfig: StateFlow<CloudAccountConfig> = accountStore.configFlow

    private val mutableCreatedKey = MutableStateFlow<CreatedShareKeyResult?>(null)
    val createdShareKey: StateFlow<CreatedShareKeyResult?> = mutableCreatedKey.asStateFlow()

    private val mutableKeyBusy = MutableStateFlow(false)
    val keyBusy: StateFlow<Boolean> = mutableKeyBusy.asStateFlow()

    private val mutableKeyStatus = MutableStateFlow<String?>(null)
    val keyStatus: StateFlow<String?> = mutableKeyStatus.asStateFlow()

    private val mutableKeyError = MutableStateFlow<String?>(null)
    val keyError: StateFlow<String?> = mutableKeyError.asStateFlow()

    val selfState: StateFlow<FreeTimeCompareSelfState> = repository.observeActiveSemester()
        .flatMapLatest { semResult ->
            val sem = (semResult as? RepoResult.Ok)?.value
            val config = sem?.config
            if (sem == null || config == null) {
                flowOf(FreeTimeCompareSelfState())
            } else {
                repository.observeWeek(sem.id, 1).map { weekRes ->
                    val all = (weekRes as? RepoResult.Ok)?.value?.let { ws ->
                        ws.allArrangements.ifEmpty { ws.arrangements }
                    }.orEmpty()
                    FreeTimeCompareSelfState(
                        selfSchedule = FreeTimeCompareEngine.fromSelfArrangements("我（${sem.displayName}）", all),
                        totalWeeks = config.totalWeeks,
                        totalSections = config.totalSections.coerceAtMost(12),
                    )
                }
            }
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), FreeTimeCompareSelfState())

    fun createMyShareKey(ttlMinutes: Int, privacyMode: String) {
        val cfg = accountStore.getConfig()
        if (!cfg.isLoggedIn) {
            mutableKeyError.value = "请先在「设置 → 统一账号登录」登录后再生成比对密钥"
            return
        }
        viewModelScope.launch {
            mutableKeyBusy.value = true
            mutableKeyError.value = null
            mutableKeyStatus.value = null
            // 先确保手机最新课表已上传云端
            syncManager.syncNow(CloudSyncDirection.PUSH_LOCAL_PREFERRED)
            accountClient.createShareKey(
                rawOrigin = cfg.normalizedOrigin,
                token = cfg.sessionToken,
                ttlMinutes = ttlMinutes,
                privacyMode = privacyMode,
                maxUses = 5,
            ).onSuccess { created ->
                mutableCreatedKey.value = created
                mutableKeyStatus.value = "限时比对密钥已生成，请复制发给同学（可随时作废）"
            }.onFailure { err ->
                mutableKeyError.value = err.localizedMessage ?: "生成限时密钥失败，请检查网络"
            }
            mutableKeyBusy.value = false
        }
    }

    fun revokeMyShareKey() {
        val cfg = accountStore.getConfig()
        val existing = mutableCreatedKey.value ?: return
        if (!cfg.isLoggedIn) return
        viewModelScope.launch {
            mutableKeyBusy.value = true
            mutableKeyError.value = null
            accountClient.revokeShareKey(cfg.normalizedOrigin, cfg.sessionToken, existing.id)
                .onSuccess {
                    mutableCreatedKey.value = null
                    mutableKeyStatus.value = "已立即作废该限时比对密钥"
                }
                .onFailure { err ->
                    mutableKeyError.value = err.localizedMessage ?: "作废密钥失败"
                }
            mutableKeyBusy.value = false
        }
    }

    fun redeemPeerKey(rawKey: String, onPeerAdded: (PeerSchedule) -> Unit) {
        val trimmed = rawKey.trim()
        if (trimmed.isBlank()) return
        val origin = accountStore.getConfig().normalizedOrigin
        viewModelScope.launch {
            mutableKeyBusy.value = true
            mutableKeyError.value = null
            mutableKeyStatus.value = null
            accountClient.redeemShareKey(origin, trimmed)
                .onSuccess { redeemed ->
                    val tag = if (redeemed.privacyMode == "BUSY_ONLY") "仅忙闲" else "完整课表"
                    val peer = PeerSchedule(
                        id = "key_${System.currentTimeMillis()}",
                        ownerName = "${redeemed.ownerLabel}（$tag）",
                        arrangements = redeemed.slots.map {
                            PeerSlot(it.courseName, it.dayOfWeek, it.startSection, it.endSection, it.weeks)
                        },
                    )
                    onPeerAdded(peer)
                    mutableKeyStatus.value = "已加入「${redeemed.ownerLabel}」的课表参与比对"
                }
                .onFailure { err ->
                    mutableKeyError.value = err.localizedMessage ?: "密钥无效、已过期或已被作废"
                }
            mutableKeyBusy.value = false
        }
    }
}

@Composable
@SuppressLint("LocalContextGetResourceValueCall")
fun FreeTimeCompareRoute(
    onBack: () -> Unit,
    viewModel: FreeTimeCompareViewModel = hiltViewModel(),
) {
    val selfState by viewModel.selfState.collectAsStateWithLifecycle()
    val accountConfig by viewModel.accountConfig.collectAsStateWithLifecycle()
    val createdKey by viewModel.createdShareKey.collectAsStateWithLifecycle()
    val keyBusy by viewModel.keyBusy.collectAsStateWithLifecycle()
    val keyStatus by viewModel.keyStatus.collectAsStateWithLifecycle()
    val keyError by viewModel.keyError.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var peers by remember { mutableStateOf<List<PeerSchedule>>(emptyList()) }
    var importError by remember { mutableStateOf<String?>(null) }

    val jsonPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            val raw = runCatching {
                context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
            }.getOrNull()
            if (raw.isNullOrBlank()) {
                importError = context.getString(R.string.free_compare_031)
            } else {
                FreeTimeCompareEngine.parseBackupJson(raw, "同学 ${peers.size + 1}")
                    .onSuccess { peer ->
                        peers = peers + peer
                        importError = null
                    }
                    .onFailure { err ->
                        importError = err.message ?: context.getString(R.string.free_compare_030)
                    }
            }
        }
    }

    FreeTimeCompareScreen(
        selfState = selfState,
        peers = peers,
        importError = importError ?: keyError,
        keyStatus = keyStatus,
        isAccountLoggedIn = accountConfig.isLoggedIn,
        createdShareKey = createdKey,
        keyBusy = keyBusy,
        onBack = onBack,
        onRedeemPeerKey = { rawKey, onCleared ->
            viewModel.redeemPeerKey(rawKey) { peer ->
                peers = peers + peer
                importError = null
                onCleared()
            }
        },
        onCreateMyShareKey = viewModel::createMyShareKey,
        onRevokeMyShareKey = viewModel::revokeMyShareKey,
        onImportPeerJson = { jsonPicker.launch(arrayOf("application/json", "*/*")) },
        onRemovePeer = { id -> peers = peers.filterNot { it.id == id } },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
@SuppressLint("LocalContextGetResourceValueCall")
fun FreeTimeCompareScreen(
    selfState: FreeTimeCompareSelfState,
    peers: List<PeerSchedule>,
    importError: String? = null,
    keyStatus: String? = null,
    isAccountLoggedIn: Boolean = false,
    createdShareKey: CreatedShareKeyResult? = null,
    keyBusy: Boolean = false,
    onBack: () -> Unit,
    onRedeemPeerKey: (String, () -> Unit) -> Unit = { _, _ -> },
    onCreateMyShareKey: (Int, String) -> Unit = { _, _ -> },
    onRevokeMyShareKey: () -> Unit = {},
    onImportPeerJson: () -> Unit = {},
    onRemovePeer: (String) -> Unit = {},
) {
    val context = LocalContext.current
    var selectedWeek by remember { mutableIntStateOf(1) }
    var peerKeyInput by remember { mutableStateOf("") }
    var ttlMinutes by remember { mutableIntStateOf(60) }
    var privacyMode by remember { mutableStateOf("BUSY_ONLY") }
    val participants = remember(selfState.selfSchedule, peers) {
        listOfNotNull(selfState.selfSchedule) + peers
    }
    val matrix = remember(participants, selectedWeek, selfState.totalSections) {
        FreeTimeCompareEngine.buildMatrix(
            participants = participants,
            week = selectedWeek,
            totalSections = selfState.totalSections.coerceIn(4, 12),
            includeWeekend = false,
        )
    }
    val bestWindows = remember(matrix) {
        FreeTimeCompareEngine.findBestCommonFreeWindows(matrix, minSpan = 2)
    }
    val dayNames = listOf(stringResource(R.string.free_compare_029), stringResource(R.string.free_compare_028), stringResource(R.string.free_compare_027), stringResource(R.string.free_compare_026), stringResource(R.string.free_compare_025))

    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("compare_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = { Text(stringResource(R.string.free_compare_024), fontWeight = FontWeight.Bold) },
                navigationIcon = { AppBackIconButton(onClick = onBack, testTag = "compare_back") },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("参与对比成员（${participants.size} 人）", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Text(
                            stringResource(R.string.free_compare_023),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedTextField(
                                value = peerKeyInput,
                                onValueChange = { peerKeyInput = it.uppercase() },
                                placeholder = { Text(stringResource(R.string.free_compare_022), fontSize = 12.sp) },
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                            )
                            Button(
                                onClick = { onRedeemPeerKey(peerKeyInput) { peerKeyInput = "" } },
                                enabled = !keyBusy && peerKeyInput.isNotBlank(),
                                shape = RoundedCornerShape(12.dp),
                            ) {
                                Text(if (keyBusy) stringResource(R.string.free_compare_021) else stringResource(R.string.free_compare_020))
                            }
                        }
                        participants.forEach { p ->
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    "• ${p.ownerName}（${p.arrangements.size} 门安排）",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.Medium,
                                )
                                if (p.id != "self") {
                                    TextButton(onClick = { onRemovePeer(p.id) }) {
                                        Text(stringResource(R.string.free_compare_019), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                        if (keyStatus != null) {
                            Text(keyStatus, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
                        }
                        if (importError != null) {
                            Text(importError, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = onImportPeerJson,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.weight(1f).testTag("compare_import_peer"),
                            ) {
                                Text(stringResource(R.string.free_compare_018))
                            }
                            FilledTonalButton(
                                onClick = { selectedWeek = (selectedWeek % selfState.totalWeeks) + 1 },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.testTag("compare_next_week"),
                            ) {
                                Text("第 $selectedWeek 周")
                                AppIcon(R.drawable.ic_chevron_right, description = stringResource(R.string.free_compare_017), size = 16.dp)
                            }
                        }
                    }
                }
            }

            // 生成我的限时隐私比对密钥
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(stringResource(R.string.free_compare_016), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        if (!isAccountLoggedIn) {
                            Text(
                                stringResource(R.string.free_compare_015),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(
                                    selected = privacyMode == "BUSY_ONLY",
                                    onClick = { privacyMode = "BUSY_ONLY" },
                                    label = { Text(stringResource(R.string.free_compare_014), fontSize = 12.sp) },
                                )
                                FilterChip(
                                    selected = privacyMode == "FULL_SCHEDULE",
                                    onClick = { privacyMode = "FULL_SCHEDULE" },
                                    label = { Text(stringResource(R.string.free_compare_013), fontSize = 12.sp) },
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(15 to stringResource(R.string.free_compare_012), 60 to stringResource(R.string.free_compare_011), 1440 to stringResource(R.string.free_compare_010)).forEach { (mins, text) ->
                                    FilterChip(
                                        selected = ttlMinutes == mins,
                                        onClick = { ttlMinutes = mins },
                                        label = { Text(text, fontSize = 12.sp) },
                                    )
                                }
                            }
                            Button(
                                onClick = { onCreateMyShareKey(ttlMinutes, privacyMode) },
                                enabled = !keyBusy,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(if (keyBusy) stringResource(R.string.free_compare_009) else stringResource(R.string.free_compare_008))
                            }
                            if (createdShareKey != null) {
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(
                                            text = createdShareKey.key,
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.Bold,
                                            style = MaterialTheme.typography.titleMedium,
                                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            FilledTonalButton(
                                                onClick = {
                                                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                                    cm?.setPrimaryClip(ClipData.newPlainText(context.getString(R.string.free_compare_007), createdShareKey.key))
                                                    Toast.makeText(context, context.getString(R.string.free_compare_copied), Toast.LENGTH_SHORT).show()
                                                },
                                                modifier = Modifier.weight(1f),
                                            ) {
                                                Text(stringResource(R.string.free_compare_006))
                                            }
                                            OutlinedButton(
                                                onClick = onRevokeMyShareKey,
                                                enabled = !keyBusy,
                                                modifier = Modifier.weight(1f),
                                            ) {
                                                Text(stringResource(R.string.free_compare_005), color = MaterialTheme.colorScheme.error)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Recommended common free windows
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f),
                    modifier = Modifier.fillMaxWidth().testTag("compare_free_summary"),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "第 $selectedWeek 周最佳共同空闲推荐",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                        if (bestWindows.isEmpty()) {
                            Text(stringResource(R.string.free_compare_004), style = MaterialTheme.typography.bodySmall)
                        } else {
                            bestWindows.take(5).forEach { w ->
                                Text(
                                    "• ${dayNames[w.dayOfWeek - 1]} 第 ${w.startSection}–${w.endSection} 节（连空 ${w.span} 节）",
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                                )
                            }
                        }
                    }
                }
            }

            // Heatmap Grid
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth().testTag("compare_heatmap_grid"),
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(stringResource(R.string.free_compare_003), fontSize = 10.sp, color = MaterialTheme.colorScheme.outline, textAlign = TextAlign.Center, modifier = Modifier.weight(0.55f))
                            dayNames.forEach { d ->
                                Text(d, fontSize = 11.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
                            }
                        }
                        for (section in 1..selfState.totalSections.coerceIn(4, 12)) {
                            Row(
                                Modifier.fillMaxWidth().height(30.dp),
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("$section", fontSize = 10.sp, color = MaterialTheme.colorScheme.outline, textAlign = TextAlign.Center, modifier = Modifier.weight(0.55f))
                                for (day in 1..5) {
                                    val cell = matrix.firstOrNull { it.dayOfWeek == day && it.section == section }
                                    val (bg, fg, label) = when (cell?.status) {
                                        SlotOccupancyStatus.ALL_FREE -> Triple(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.onPrimaryContainer, stringResource(R.string.free_compare_002))
                                        SlotOccupancyStatus.ALL_BUSY -> Triple(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurface, stringResource(R.string.free_compare_001))
                                        else -> Triple(MaterialTheme.colorScheme.tertiaryContainer, MaterialTheme.colorScheme.onTertiaryContainer, "${cell?.busyOwners?.size ?: 0}人忙")
                                    }
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(26.dp)
                                            .background(bg, RoundedCornerShape(6.dp)),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(label, fontSize = 9.sp, fontWeight = FontWeight.SemiBold, color = fg)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
