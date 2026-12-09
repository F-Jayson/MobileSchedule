package com.example.mobileschedule.ui.common

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.example.mobileschedule.R

@Composable
fun Modifier.pageHeaderBackground(): Modifier {
    val colors = MaterialTheme.colorScheme
    val start = lerp(colors.background, colors.primaryContainer, 0.56f)
    return background(Brush.horizontalGradient(listOf(start, colors.background)))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppPageTopBar(
    title: @Composable () -> Unit,
    navigationIcon: @Composable () -> Unit,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Column(Modifier.pageHeaderBackground()) {
        TopAppBar(
            title = title,
            navigationIcon = navigationIcon,
            actions = actions,
            windowInsets = WindowInsets(0),
            colors = TopAppBarDefaults.topAppBarColors(
                containerColor = Color.Transparent,
                titleContentColor = MaterialTheme.colorScheme.onSurface,
                actionIconContentColor = MaterialTheme.colorScheme.primary,
            ),
        )
        HorizontalDivider(thickness = Dp.Hairline, color = MaterialTheme.colorScheme.outlineVariant)
    }
}

@Composable
fun AppIcon(
    @DrawableRes icon: Int,
    description: String? = null,
    size: Dp = 20.dp,
    tint: Color = LocalContentColor.current,
) {
    Icon(painterResource(icon), contentDescription = description, modifier = Modifier.size(size), tint = tint)
}

@Composable
fun AppBackIconButton(
    onClick: () -> Unit,
    enabled: Boolean = true,
    testTag: String? = null,
    contentDescription: String = stringResource(R.string.app_brand_components_001),
) {
    IconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = if (testTag != null) Modifier.testTag(testTag) else Modifier,
    ) {
        Box(
            modifier = Modifier.size(34.dp)
                .clip(MaterialTheme.shapes.medium)
                .background(MaterialTheme.colorScheme.surface),
            contentAlignment = Alignment.Center,
        ) {
            AppIcon(R.drawable.ic_arrow_back, contentDescription)
        }
    }
}

/** Unified crisp trailing chevron indicator for navigation list entries. */
@Composable
fun AppChevronIcon(
    modifier: Modifier = Modifier,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
) {
    Icon(
        painter = painterResource(R.drawable.ic_chevron_right),
        contentDescription = null,
        tint = tint,
        modifier = modifier.size(20.dp),
    )
}

/** Soft rounded tinted container for leading icons in Settings and About rows. */
@Composable
fun SettingsIconContainer(
    @DrawableRes iconRes: Int,
    containerColor: Color,
    iconTint: Color,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(36.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(containerColor),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = null,
            tint = iconTint,
            modifier = Modifier.size(19.dp),
        )
    }
}
