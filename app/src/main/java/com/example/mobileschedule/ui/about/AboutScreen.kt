package com.example.mobileschedule.ui.about

import android.os.Build
import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.R
import com.example.mobileschedule.ui.common.AppBackIconButton
import com.example.mobileschedule.ui.common.AppChevronIcon
import com.example.mobileschedule.ui.common.AppPageTopBar
import com.example.mobileschedule.ui.common.SettingsIconContainer

@Composable
fun AboutRoute(
    onBack: () -> Unit,
    onOpenLicenses: () -> Unit,
    onOpenChangelog: () -> Unit = {},
) {
    AboutScreen(
        onBack = onBack,
        onOpenLicenses = onOpenLicenses,
        onOpenChangelog = onOpenChangelog,
    )
}

@Composable
fun AboutScreen(
    onBack: () -> Unit,
    onOpenLicenses: () -> Unit,
    onOpenChangelog: () -> Unit = {},
) {
    var showPrivacyDialog by remember { mutableStateOf(false) }

    Scaffold(
        modifier = Modifier.fillMaxSize().testTag("about_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AboutTopBar(onBack = onBack)
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // App Brand Hero Header
            AppBrandHeader()

            // Environment Info Card
            EnvironmentInfoCard()

            // Feature and Compliance Entries
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = stringResource(R.string.about_screen_025),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(start = 4.dp, top = 4.dp),
                )

                AboutActionEntry(
                    title = stringResource(R.string.about_screen_024),
                    description = stringResource(R.string.about_screen_023),
                    iconRes = R.drawable.ic_history,
                    tag = "about_changelog_entry",
                    onClick = onOpenChangelog,
                )

                AboutActionEntry(
                    title = stringResource(R.string.about_screen_022),
                    description = stringResource(R.string.about_screen_021),
                    iconRes = R.drawable.ic_task_homework,
                    tag = "about_licenses_entry",
                    onClick = onOpenLicenses,
                )

                AboutActionEntry(
                    title = stringResource(R.string.about_screen_010),
                    description = stringResource(R.string.about_screen_020),
                    iconRes = R.drawable.ic_info,
                    tag = "about_privacy_entry",
                    onClick = { showPrivacyDialog = true },
                )
            }

            Spacer(Modifier.height(16.dp))

            // Footer Copyright
            Text(
                text = stringResource(R.string.about_screen_019),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                textAlign = TextAlign.Center,
                lineHeight = 18.sp,
                modifier = Modifier.padding(bottom = 16.dp),
            )
        }
    }

    if (showPrivacyDialog) {
        PrivacyDisclaimerDialog(onDismiss = { showPrivacyDialog = false })
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AboutTopBar(onBack: () -> Unit) {
    AppPageTopBar(
        title = {
            Text(stringResource(R.string.about_screen_018), fontWeight = FontWeight.Bold)
        },
        navigationIcon = {
            AppBackIconButton(onClick = onBack, testTag = "about_back")
        },
    )
}

@Composable
private fun AppBrandHeader() {
    val context = LocalContext.current
    val appIcon = remember(context) {
        try {
            val drawable = context.packageManager.getApplicationIcon(context.packageName)
            val bitmap = if (drawable is android.graphics.drawable.BitmapDrawable) {
                drawable.bitmap
            } else {
                val bmp = android.graphics.Bitmap.createBitmap(
                    drawable.intrinsicWidth.coerceAtLeast(1),
                    drawable.intrinsicHeight.coerceAtLeast(1),
                    android.graphics.Bitmap.Config.ARGB_8888,
                )
                val canvas = android.graphics.Canvas(bmp)
                drawable.setBounds(0, 0, canvas.width, canvas.height)
                drawable.draw(canvas)
                bmp
            }
            bitmap.asImageBitmap()
        } catch (_: Throwable) {
            null
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = MaterialTheme.colorScheme.primaryContainer,
            modifier = Modifier.size(80.dp).testTag("about_brand_icon"),
            shadowElevation = 2.dp,
        ) {
            Box(contentAlignment = Alignment.Center) {
                if (appIcon != null) {
                    Image(
                        bitmap = appIcon,
                        contentDescription = stringResource(R.string.about_screen_017),
                        modifier = Modifier.size(64.dp).clip(RoundedCornerShape(16.dp)),
                    )
                } else {
                    Icon(
                        painter = painterResource(R.drawable.ic_schedule_filled),
                        contentDescription = stringResource(R.string.about_screen_017),
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(44.dp),
                    )
                }
            }
        }

        Spacer(Modifier.height(2.dp))

        Text(
            text = stringResource(R.string.about_screen_016),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
        )

        Text(
            text = "MobileSchedule for FNUBBS / FJNU",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )

        Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.secondaryContainer,
        ) {
            Text(
                text = "版本 v${BuildConfig.VERSION_NAME} (构建号 ${BuildConfig.VERSION_CODE})",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
                modifier = Modifier.testTag("about_version").padding(horizontal = 10.dp, vertical = 4.dp),
            )
        }
    }
}

@Composable
private fun EnvironmentInfoCard() {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier
            .fillMaxWidth()
            .testTag("about_environment_info"),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = stringResource(R.string.about_screen_015),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            HorizontalDivider(
                thickness = 0.5.dp,
                color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f),
            )

            EnvironmentItemRow(
                label = stringResource(R.string.about_screen_014),
                value = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
                tag = "env_android_version",
            )

            EnvironmentItemRow(
                label = stringResource(R.string.about_screen_013),
                value = "${Build.MANUFACTURER} ${Build.MODEL}",
                tag = "env_device_model",
            )

            EnvironmentItemRow(
                label = stringResource(R.string.about_screen_012),
                value = Build.SUPPORTED_ABIS.firstOrNull() ?: stringResource(R.string.about_screen_011),
                tag = "env_abi",
            )
        }
    }
}

@Composable
private fun EnvironmentItemRow(label: String, value: String, tag: String) {
    Row(
        modifier = Modifier.fillMaxWidth().testTag(tag),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun AboutActionEntry(
    title: String,
    description: String,
    @DrawableRes iconRes: Int,
    tag: String,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().testTag(tag),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SettingsIconContainer(
                iconRes = iconRes,
                containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f),
                iconTint = MaterialTheme.colorScheme.primary,
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = description,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            AppChevronIcon()
        }
    }
}

@Composable
private fun PrivacyDisclaimerDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = Modifier.testTag("privacy_dialog"),
        title = {
            Text(stringResource(R.string.about_screen_010), fontWeight = FontWeight.Bold)
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PrivacyClauseItem(
                    title = stringResource(R.string.about_screen_009),
                    content = stringResource(R.string.about_screen_008),
                )
                PrivacyClauseItem(
                    title = stringResource(R.string.about_screen_007),
                    content = stringResource(R.string.about_screen_006),
                )
                PrivacyClauseItem(
                    title = stringResource(R.string.about_screen_005),
                    content = stringResource(R.string.about_screen_004),
                )
                PrivacyClauseItem(
                    title = stringResource(R.string.about_screen_003),
                    content = stringResource(R.string.about_screen_002),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = onDismiss,
                modifier = Modifier.testTag("privacy_dialog_confirm"),
            ) {
                Text(stringResource(R.string.about_screen_001))
            }
        },
    )
}

@Composable
private fun PrivacyClauseItem(title: String, content: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            text = title,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            text = content,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            lineHeight = 18.sp,
        )
    }
}
