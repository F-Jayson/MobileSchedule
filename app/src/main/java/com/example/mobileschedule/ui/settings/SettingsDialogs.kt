package com.example.mobileschedule.ui.settings

import android.os.Build
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
@Composable
internal fun ThemeColorSelectionDialog(
    currentColor: AppThemeColor,
    dynamicColor: Boolean,
    onSelectColor: (AppThemeColor) -> Unit,
    onDynamicColorChange: (Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val supportsDynamic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(24.dp),
        modifier = Modifier.testTag("theme_color_dialog"),
        title = { Text(stringResource(R.string.settings_dialogs_012), fontWeight = FontWeight.Bold) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (supportsDynamic) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(
                            1.dp,
                            if (dynamicColor) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onDynamicColorChange(!dynamicColor) },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(stringResource(R.string.settings_dialogs_011), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    stringResource(R.string.settings_dialogs_010),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Switch(
                                checked = dynamicColor,
                                onCheckedChange = onDynamicColorChange,
                                modifier = Modifier.testTag("theme_dynamic_color_switch"),
                            )
                        }
                    }
                }

                Text(
                    stringResource(R.string.settings_dialogs_009),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 2.dp),
                )

                AppThemeColor.entries.forEach { color ->
                    val isSelected = !dynamicColor && currentColor == color
                    val swatchColor = Color(color.previewColorHex)
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = if (isSelected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f)
                        else MaterialTheme.colorScheme.surfaceContainerLow,
                        border = BorderStroke(
                            if (isSelected) 1.5.dp else 1.dp,
                            if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f),
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelectColor(color) }
                            .testTag("theme_color_option_${color.name.lowercase()}"),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(28.dp)
                                    .clip(CircleShape)
                                    .background(swatchColor)
                                    .border(
                                        width = if (isSelected) 2.dp else 0.dp,
                                        color = if (isSelected) Color.White else Color.Transparent,
                                        shape = CircleShape,
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (isSelected) {
                                    Icon(
                                        painter = painterResource(R.drawable.ic_check),
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                            Column(Modifier.weight(1f)) {
                                Text(color.title, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                                Text(color.subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.testTag("theme_color_done"),
            ) {
                Text(stringResource(R.string.settings_dialogs_008), fontWeight = FontWeight.SemiBold)
            }
        },
    )
}

@Composable
internal fun ReminderAdvanceDialog(
    currentMinutes: Int,
    onSelect: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val presets = listOf(5, 10, 15, 20, 30, 45, 60)
    var isCustom by remember { mutableStateOf(currentMinutes !in presets) }
    var selectedMinutes by remember { mutableIntStateOf(currentMinutes) }
    var customText by remember { mutableStateOf(if (currentMinutes !in presets) currentMinutes.toString() else "") }
    var customError by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("reminder_advance_dialog"),
        title = { Text(stringResource(R.string.settings_dialogs_007), fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                presets.forEach { minutes ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable {
                                isCustom = false
                                selectedMinutes = minutes
                            }
                            .padding(vertical = 6.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = (!isCustom && selectedMinutes == minutes),
                            onClick = {
                                isCustom = false
                                selectedMinutes = minutes
                            },
                            modifier = Modifier.testTag("reminder_preset_$minutes"),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("提前 $minutes 分钟", style = MaterialTheme.typography.bodyLarge)
                    }
                }

                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { isCustom = true }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = isCustom,
                        onClick = { isCustom = true },
                        modifier = Modifier.testTag("reminder_preset_custom"),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.settings_dialogs_006), style = MaterialTheme.typography.bodyLarge)
                }

                if (isCustom) {
                    OutlinedTextField(
                        value = customText,
                        onValueChange = { input ->
                            val filtered = input.filter { it.isDigit() }.take(3)
                            customText = filtered
                            val num = filtered.toIntOrNull()
                            if (num != null && num in 1..180) {
                                customError = false
                                selectedMinutes = num
                            } else {
                                customError = true
                            }
                        },
                        label = { Text(stringResource(R.string.settings_dialogs_005)) },
                        singleLine = true,
                        isError = customError,
                        supportingText = if (customError) {
                            { Text(stringResource(R.string.settings_dialogs_004)) }
                        } else null,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                            .testTag("reminder_custom_input"),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    if (isCustom) {
                        val num = customText.toIntOrNull()
                        if (num != null && num in 1..180) {
                            onSelect(num)
                        } else {
                            customError = true
                        }
                    } else {
                        onSelect(selectedMinutes)
                    }
                },
                modifier = Modifier.testTag("reminder_confirm_btn"),
            ) {
                Text(stringResource(R.string.settings_dialogs_003))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.settings_dialogs_001))
            }
        },
    )
}

@Composable
internal fun ThemeSelectionDialog(
    currentMode: AppThemeMode,
    onSelect: (AppThemeMode) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(24.dp),
        title = { Text(stringResource(R.string.settings_dialogs_002), fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                AppThemeMode.entries.forEach { mode ->
                    val tag = when (mode) {
                        AppThemeMode.SYSTEM -> "theme_radio_system"
                        AppThemeMode.LIGHT -> "theme_radio_light"
                        AppThemeMode.DARK -> "theme_radio_dark"
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable { onSelect(mode) }
                            .padding(vertical = 10.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = (currentMode == mode),
                            onClick = { onSelect(mode) },
                            modifier = Modifier.testTag(tag),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(mode.title, style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text(stringResource(R.string.settings_dialogs_001))
            }
        },
    )
}
