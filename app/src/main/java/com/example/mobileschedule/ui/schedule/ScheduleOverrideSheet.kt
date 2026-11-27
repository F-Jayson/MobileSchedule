package com.example.mobileschedule.ui.schedule

import android.app.DatePickerDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.data.model.ScheduleOverride
import com.example.mobileschedule.data.model.ScheduleOverrideType
import java.time.LocalDate

/**
 * Bottom sheet for managing holiday off-days, makeup-day schedule swaps, and active single-week
 * temporary course overrides without mutating the imported semester snapshot.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScheduleOverrideSheet(
    isOpen: Boolean,
    semesterId: Long,
    overrides: List<ScheduleOverride>,
    today: LocalDate = LocalDate.now(),
    onAddHolidayOff: (date: LocalDate, reason: String) -> Unit,
    onAddMakeupDay: (sourceDate: LocalDate, mappedDate: LocalDate, reason: String) -> Unit,
    onDeleteOverride: (Long) -> Unit,
    onDismiss: () -> Unit,
) {
    if (!isOpen) return
    val context = LocalContext.current
    var mode by remember { mutableStateOf(ScheduleOverrideType.HOLIDAY_OFF) }
    var sourceDate by remember { mutableStateOf(today) }
    var mappedDate by remember { mutableStateOf(today.minusDays(2)) }
    var reason by remember { mutableStateOf("") }

    fun pickDate(initial: LocalDate, onPicked: (LocalDate) -> Unit) {
        DatePickerDialog(
            context,
            { _, year, month, day -> onPicked(LocalDate.of(year, month + 1, day)) },
            initial.year,
            initial.monthValue - 1,
            initial.dayOfMonth,
        ).show()
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
        modifier = Modifier.testTag("schedule_override_sheet"),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 620.dp)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("调休与临时调课管理", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(
                "所有调整以非破坏性覆盖层生效，不会修改教务导入原始课表，随时可一键撤销。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            // Mode toggle
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface(
                    onClick = { mode = ScheduleOverrideType.HOLIDAY_OFF },
                    shape = RoundedCornerShape(12.dp),
                    color = if (mode == ScheduleOverrideType.HOLIDAY_OFF) MaterialTheme.colorScheme.primaryContainer
                    else MaterialTheme.colorScheme.surfaceContainerHigh,
                    modifier = Modifier.weight(1f).testTag("override_mode_holiday"),
                ) {
                    Text(
                        "全天放假停课",
                        fontWeight = FontWeight.SemiBold,
                        color = if (mode == ScheduleOverrideType.HOLIDAY_OFF) MaterialTheme.colorScheme.onPrimaryContainer
                        else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 10.dp, horizontal = 12.dp),
                    )
                }
                Surface(
                    onClick = { mode = ScheduleOverrideType.MAKEUP_DAY },
                    shape = RoundedCornerShape(12.dp),
                    color = if (mode == ScheduleOverrideType.MAKEUP_DAY) MaterialTheme.colorScheme.primaryContainer
                    else MaterialTheme.colorScheme.surfaceContainerHigh,
                    modifier = Modifier.weight(1f).testTag("override_mode_makeup"),
                ) {
                    Text(
                        "调休补课映射",
                        fontWeight = FontWeight.SemiBold,
                        color = if (mode == ScheduleOverrideType.MAKEUP_DAY) MaterialTheme.colorScheme.onPrimaryContainer
                        else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 10.dp, horizontal = 12.dp),
                    )
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { pickDate(sourceDate) { sourceDate = it } },
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.weight(1f).testTag("override_pick_source_date"),
                ) {
                    Text(if (mode == ScheduleOverrideType.HOLIDAY_OFF) "放假日期：$sourceDate" else "补课日：$sourceDate")
                }
                if (mode == ScheduleOverrideType.MAKEUP_DAY) {
                    OutlinedButton(
                        onClick = { pickDate(mappedDate) { mappedDate = it } },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f).testTag("override_pick_mapped_date"),
                    ) {
                        Text("按此日上课：$mappedDate")
                    }
                }
            }

            OutlinedTextField(
                value = reason,
                onValueChange = { reason = it.take(40) },
                label = { Text("原因备注（选填）") },
                placeholder = { Text(if (mode == ScheduleOverrideType.HOLIDAY_OFF) "例如：国庆节放假" else "例如：周日补周三课") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("override_reason_input"),
            )

            Button(
                onClick = {
                    val label = reason.trim().ifBlank {
                        if (mode == ScheduleOverrideType.HOLIDAY_OFF) "节假日放假" else "节假日调休补课"
                    }
                    if (mode == ScheduleOverrideType.HOLIDAY_OFF) {
                        onAddHolidayOff(sourceDate, label)
                    } else {
                        onAddMakeupDay(sourceDate, mappedDate, label)
                    }
                    reason = ""
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().testTag("override_add_button"),
            ) {
                Text(if (mode == ScheduleOverrideType.HOLIDAY_OFF) "添加全天放假规则" else "添加调休补课规则", fontWeight = FontWeight.Bold)
            }

            HorizontalDivider()

            Text("已生效的临时调整（${overrides.size}）", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            if (overrides.isEmpty()) {
                Text(
                    "当前学期暂无临时调停课或节假日调休规则。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.outline,
                )
            } else {
                overrides.forEach { rule ->
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f)),
                        modifier = Modifier.fillMaxWidth().testTag("override_item_${rule.id}"),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                val title = when (rule.type) {
                                    ScheduleOverrideType.HOLIDAY_OFF -> "放假停课 · ${rule.sourceDate}"
                                    ScheduleOverrideType.MAKEUP_DAY -> "调休补课 · ${rule.sourceDate} → 按 ${rule.mappedDate}"
                                    ScheduleOverrideType.CANCEL_COURSE -> "第${rule.targetWeek}周单次停课"
                                    ScheduleOverrideType.RESCHEDULE_COURSE -> "第${rule.targetWeek}周临时换教室：${rule.overrideLocation.orEmpty()}"
                                }
                                Text(title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                if (!rule.reason.isNullOrBlank()) {
                                    Text(rule.reason, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            TextButton(
                                onClick = { onDeleteOverride(rule.id) },
                                modifier = Modifier.testTag("override_delete_${rule.id}"),
                            ) {
                                Text("撤销", color = MaterialTheme.colorScheme.error)
                            }
                        }
                    }
                }
            }

            FilledTonalButton(
                onClick = onDismiss,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            ) {
                Text("完成")
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}
