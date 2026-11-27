package com.example.mobileschedule.ui.compare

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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.ui.common.AppBackIconButton
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

data class FreeTimeCompareSelfState(
    val selfSchedule: PeerSchedule? = null,
    val totalWeeks: Int = 18,
    val totalSections: Int = 10,
)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FreeTimeCompareViewModel @Inject constructor(
    repository: ScheduleRepository,
) : ViewModel() {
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
}

@Composable
fun FreeTimeCompareRoute(
    onBack: () -> Unit,
    viewModel: FreeTimeCompareViewModel = hiltViewModel(),
) {
    val selfState by viewModel.selfState.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var peers by remember { mutableStateOf<List<PeerSchedule>>(emptyList()) }
    var importError by remember { mutableStateOf<String?>(null) }

    val jsonPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            val raw = runCatching {
                context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
            }.getOrNull()
            if (raw.isNullOrBlank()) {
                importError = "无法读取所选课表备份文件"
            } else {
                FreeTimeCompareEngine.parseBackupJson(raw, "同学 ${peers.size + 1}")
                    .onSuccess { peer ->
                        peers = peers + peer
                        importError = null
                    }
                    .onFailure { err ->
                        importError = err.message ?: "备份文件格式无法识别"
                    }
            }
        }
    }

    FreeTimeCompareScreen(
        selfState = selfState,
        peers = peers,
        importError = importError,
        onBack = onBack,
        onImportPeerJson = { jsonPicker.launch(arrayOf("application/json", "*/*")) },
        onRemovePeer = { id -> peers = peers.filterNot { it.id == id } },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FreeTimeCompareScreen(
    selfState: FreeTimeCompareSelfState,
    peers: List<PeerSchedule>,
    importError: String? = null,
    onBack: () -> Unit,
    onImportPeerJson: () -> Unit = {},
    onRemovePeer: (String) -> Unit = {},
) {
    var selectedWeek by remember { mutableIntStateOf(1) }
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
    val dayNames = listOf("周一", "周二", "周三", "周四", "周五")

    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("compare_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            TopAppBar(
                title = { Text("共同空闲时段对比", fontWeight = FontWeight.Bold) },
                windowInsets = WindowInsets(0),
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background,
                    scrolledContainerColor = MaterialTheme.colorScheme.background,
                ),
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
                            "导入舍友、对象或小组同学导出的课表 JSON 备份（只读对比，不写入你的本地课表），快速找出全员共同空闲时段。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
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
                                        Text("移除", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                        if (importError != null) {
                            Text(importError, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = onImportPeerJson,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.weight(1f).testTag("compare_import_peer"),
                            ) {
                                Text("+ 导入同学课表 JSON")
                            }
                            FilledTonalButton(
                                onClick = { selectedWeek = (selectedWeek % selfState.totalWeeks) + 1 },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.testTag("compare_next_week"),
                            ) {
                                Text("第 $selectedWeek 周 ▸")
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
                            Text("本周工作日暂无连续 2 节及以上的全员空闲时段。", style = MaterialTheme.typography.bodySmall)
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
                            Text("节", fontSize = 10.sp, color = MaterialTheme.colorScheme.outline, textAlign = TextAlign.Center, modifier = Modifier.weight(0.55f))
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
                                        SlotOccupancyStatus.ALL_FREE -> Triple(Color(0xFFD1FAE5), Color(0xFF065F46), "共空")
                                        SlotOccupancyStatus.ALL_BUSY -> Triple(Color(0xFFFEE2E2), Color(0xFF991B1B), "全忙")
                                        else -> Triple(Color(0xFFFEF3C7), Color(0xFF92400E), "${cell?.busyOwners?.size ?: 0}人忙")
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
