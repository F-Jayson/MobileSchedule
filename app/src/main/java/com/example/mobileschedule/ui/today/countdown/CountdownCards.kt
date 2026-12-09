package com.example.mobileschedule.ui.today.countdown

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.R
import com.example.mobileschedule.ui.common.AppIcon
import java.time.format.DateTimeFormatter

@Composable
fun TodayCountdownPill(
    countdown: CountdownTarget?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (countdown == null) return

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.tertiaryContainer,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.tertiary.copy(alpha = 0.3f)),
        modifier = modifier
            .testTag("today_countdown_pill")
            .clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            AppIcon(countdown.category.iconRes, size = 14.dp, tint = MaterialTheme.colorScheme.onTertiaryContainer)
            Text(
                text = "${countdown.shortTitle} · ${countdown.displayDaysText}",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onTertiaryContainer,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            AppIcon(R.drawable.ic_expand_more, size = 14.dp, tint = MaterialTheme.colorScheme.onTertiaryContainer)
        }
    }
}

@Composable
fun TodayCountdownEncouragementCard(
    countdowns: List<CountdownTarget>,
    selectedIndex: Int,
    onSelectIndex: (Int) -> Unit,
    onManageClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (countdowns.isEmpty()) return
    val current = countdowns.getOrNull(selectedIndex) ?: countdowns.first()

    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surface,
        ),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .testTag("today_countdown_card"),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(18.dp),
        ) {
            // Top Bar: Category, Title & Manage button
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AppIcon(current.category.iconRes, tint = MaterialTheme.colorScheme.primary)
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.colorScheme.primaryContainer,
                    ) {
                        Text(
                            text = current.category.label,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                    Text(
                        text = current.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 200.dp),
                    )
                }

                TextButton(
                    onClick = onManageClick,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                    modifier = Modifier.testTag("countdown_manage_button"),
                ) {
                    Text(stringResource(R.string.countdown_cards_006), style = MaterialTheme.typography.labelMedium)
                    Spacer(Modifier.width(2.dp))
                    Text("›", fontSize = 18.sp, fontWeight = FontWeight.Bold)
                }
            }

            Spacer(Modifier.height(14.dp))

            // Central: Big countdown days
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.Center,
            ) {
                if (current.daysRemaining > 0) {
                    Text(
                        text = stringResource(R.string.countdown_cards_005),
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 8.dp, end = 6.dp),
                    )
                    Text(
                        text = "${current.daysRemaining}",
                        fontSize = 44.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.testTag("countdown_days_number"),
                    )
                    Text(
                        text = stringResource(R.string.countdown_cards_004),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 8.dp, start = 4.dp),
                    )
                } else if (current.daysRemaining == 0L) {
                    Text(
                        text = stringResource(R.string.countdown_cards_003),
                        fontSize = 32.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.testTag("countdown_days_number"),
                    )
                } else {
                    Text(
                        text = stringResource(R.string.countdown_cards_002),
                        fontSize = 28.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.testTag("countdown_days_number"),
                    )
                }
            }

            // Target date & motto
            val dateStr = current.targetDate.format(DateTimeFormatter.ofPattern(stringResource(R.string.countdown_cards_001)))
            Text(
                text = "目标日期：$dateStr",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .padding(top = 2.dp),
            )

            if (current.motto.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = "“${current.motto}”",
                        style = MaterialTheme.typography.bodySmall,
                        fontStyle = FontStyle.Italic,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }

            // Bottom chip switcher if multiple countdowns exist
            if (countdowns.size > 1) {
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    countdowns.forEachIndexed { index, item ->
                        val isSelected = index == selectedIndex
                        FilterChip(
                            selected = isSelected,
                            onClick = { onSelectIndex(index) },
                            label = {
                                Text(
                                    text = "${item.shortTitle} ${item.displayDaysText}",
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            },
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.testTag("countdown_chip_${item.id}"),
                        )
                    }
                }
            }
        }
    }
}

