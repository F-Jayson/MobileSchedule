package com.example.mobileschedule.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode

private val SkyBlueLightColors = lightColorScheme(
    primary = Color(0xFF2563EB),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFDBEAFE),
    onPrimaryContainer = Color(0xFF1E3A8A),
    secondary = Color(0xFF475569),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFF1F5F9),
    onSecondaryContainer = Color(0xFF0F172A),
    tertiary = Color(0xFF08796F),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFCCFBF1),
    onTertiaryContainer = Color(0xFF115E59),
    background = Color(0xFFF8FAFC),
    onBackground = Color(0xFF0F172A),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = Color(0xFF475569),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF8FAFC),
    surfaceContainer = Color(0xFFF1F5F9),
    surfaceContainerHigh = Color(0xFFE2E8F0),
    surfaceContainerHighest = Color(0xFFCBD5E1),
    outline = Color(0xFF94A3B8),
    outlineVariant = Color(0xFFE2E8F0),
)

private val SkyBlueDarkColors = darkColorScheme(
    primary = Color(0xFF93C5FD),
    onPrimary = Color(0xFF1E3A8A),
    primaryContainer = Color(0xFF1D4ED8),
    onPrimaryContainer = Color(0xFFEFF6FF),
    secondary = Color(0xFFCBD5E1),
    onSecondary = Color(0xFF1E293B),
    secondaryContainer = Color(0xFF334155),
    onSecondaryContainer = Color(0xFFF8FAFC),
    tertiary = Color(0xFF5EEAD4),
    onTertiary = Color(0xFF042F2E),
    tertiaryContainer = Color(0xFF134E4A),
    onTertiaryContainer = Color(0xFFCCFBF1),
    background = Color(0xFF0F172A),
    onBackground = Color(0xFFF8FAFC),
    surface = Color(0xFF1E293B),
    onSurface = Color(0xFFF8FAFC),
    surfaceVariant = Color(0xFF334155),
    onSurfaceVariant = Color(0xFF94A3B8),
    surfaceContainerLowest = Color(0xFF0F172A),
    surfaceContainerLow = Color(0xFF172033),
    surfaceContainer = Color(0xFF1E293B),
    surfaceContainerHigh = Color(0xFF283548),
    surfaceContainerHighest = Color(0xFF334155),
    outline = Color(0xFF64748B),
    outlineVariant = Color(0xFF334155),
)

private val FjnuCrimsonLightColors = lightColorScheme(
    primary = Color(0xFFBE123C),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFFFE4E6),
    onPrimaryContainer = Color(0xFF881337),
    secondary = Color(0xFF57534E),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFF5F5F4),
    onSecondaryContainer = Color(0xFF1C1917),
    tertiary = Color(0xFF995609),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFFEF3C7),
    onTertiaryContainer = Color(0xFF78350F),
    background = Color(0xFFFCFAFA),
    onBackground = Color(0xFF1C1917),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1C1917),
    surfaceVariant = Color(0xFFF5F0F1),
    onSurfaceVariant = Color(0xFF57534E),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFFAF6F6),
    surfaceContainer = Color(0xFFF5EFEF),
    surfaceContainerHigh = Color(0xFFECE4E5),
    surfaceContainerHighest = Color(0xFFE0D5D7),
    outline = Color(0xFFA8A29E),
    outlineVariant = Color(0xFFE7E0E1),
)

private val FjnuCrimsonDarkColors = darkColorScheme(
    primary = Color(0xFFFDA4AF),
    onPrimary = Color(0xFF4C0519),
    primaryContainer = Color(0xFF9F1239),
    onPrimaryContainer = Color(0xFFFFF1F2),
    secondary = Color(0xFFD6D3D1),
    onSecondary = Color(0xFF292524),
    secondaryContainer = Color(0xFF3C2F32),
    onSecondaryContainer = Color(0xFFFAFAF9),
    tertiary = Color(0xFFFCD34D),
    onTertiary = Color(0xFF451A03),
    tertiaryContainer = Color(0xFF78350F),
    onTertiaryContainer = Color(0xFFFEF3C7),
    background = Color(0xFF161013),
    onBackground = Color(0xFFFAF5F6),
    surface = Color(0xFF22181C),
    onSurface = Color(0xFFFAF5F6),
    surfaceVariant = Color(0xFF38292E),
    onSurfaceVariant = Color(0xFFB5A4A8),
    surfaceContainerLowest = Color(0xFF161013),
    surfaceContainerLow = Color(0xFF1D1418),
    surfaceContainer = Color(0xFF261B1F),
    surfaceContainerHigh = Color(0xFF312328),
    surfaceContainerHighest = Color(0xFF3D2C32),
    outline = Color(0xFF7A686D),
    outlineVariant = Color(0xFF3D2C32),
)

private val StarTealLightColors = lightColorScheme(
    primary = Color(0xFF08796F),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFCCFBF1),
    onPrimaryContainer = Color(0xFF115E59),
    secondary = Color(0xFF475569),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFF0FDFA),
    onSecondaryContainer = Color(0xFF0F172A),
    tertiary = Color(0xFF036DA7),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFE0F2FE),
    onTertiaryContainer = Color(0xFF075985),
    background = Color(0xFFF7FCFB),
    onBackground = Color(0xFF0F172A),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F172A),
    surfaceVariant = Color(0xFFEDF7F5),
    onSurfaceVariant = Color(0xFF475569),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF4FAF9),
    surfaceContainer = Color(0xFFEBF5F3),
    surfaceContainerHigh = Color(0xFFDFECEA),
    surfaceContainerHighest = Color(0xFFCCE0DD),
    outline = Color(0xFF94A3B8),
    outlineVariant = Color(0xFFDDEAE8),
)

private val StarTealDarkColors = darkColorScheme(
    primary = Color(0xFF5EEAD4),
    onPrimary = Color(0xFF042F2E),
    primaryContainer = Color(0xFF0F766E),
    onPrimaryContainer = Color(0xFFF0FDFA),
    secondary = Color(0xFFCBD5E1),
    onSecondary = Color(0xFF1E293B),
    secondaryContainer = Color(0xFF263B3A),
    onSecondaryContainer = Color(0xFFF8FAFC),
    tertiary = Color(0xFF7DD3FC),
    onTertiary = Color(0xFF082F49),
    tertiaryContainer = Color(0xFF075985),
    onTertiaryContainer = Color(0xFFE0F2FE),
    background = Color(0xFF0C1617),
    onBackground = Color(0xFFF2FAF9),
    surface = Color(0xFF142224),
    onSurface = Color(0xFFF2FAF9),
    surfaceVariant = Color(0xFF24383A),
    onSurfaceVariant = Color(0xFF94ABA9),
    surfaceContainerLowest = Color(0xFF0C1617),
    surfaceContainerLow = Color(0xFF111D1F),
    surfaceContainer = Color(0xFF182729),
    surfaceContainerHigh = Color(0xFF203234),
    surfaceContainerHighest = Color(0xFF293E40),
    outline = Color(0xFF5E7A78),
    outlineVariant = Color(0xFF293E40),
)

private val DuskVioletLightColors = lightColorScheme(
    primary = Color(0xFF7C3AED),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFEDE9FE),
    onPrimaryContainer = Color(0xFF4C1D95),
    secondary = Color(0xFF52525B),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFF5F3FF),
    onSecondaryContainer = Color(0xFF18181B),
    tertiary = Color(0xFFDB2777),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFFCE7F3),
    onTertiaryContainer = Color(0xFF831843),
    background = Color(0xFFFAFAFE),
    onBackground = Color(0xFF18181B),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF18181B),
    surfaceVariant = Color(0xFFF3F0FA),
    onSurfaceVariant = Color(0xFF52525B),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF8F6FC),
    surfaceContainer = Color(0xFFF1EEF8),
    surfaceContainerHigh = Color(0xFFE6E1F2),
    surfaceContainerHighest = Color(0xFFD6CEE9),
    outline = Color(0xFFA1A1AA),
    outlineVariant = Color(0xFFE5E0F0),
)

private val DuskVioletDarkColors = darkColorScheme(
    primary = Color(0xFFC4B5FD),
    onPrimary = Color(0xFF2E1065),
    primaryContainer = Color(0xFF5B21B6),
    onPrimaryContainer = Color(0xFFF5F3FF),
    secondary = Color(0xFFD4D4D8),
    onSecondary = Color(0xFF27272A),
    secondaryContainer = Color(0xFF332D47),
    onSecondaryContainer = Color(0xFFFAFAFA),
    tertiary = Color(0xFFF472B6),
    onTertiary = Color(0xFF500724),
    tertiaryContainer = Color(0xFF831843),
    onTertiaryContainer = Color(0xFFFCE7F3),
    background = Color(0xFF110F1B),
    onBackground = Color(0xFFF7F5FC),
    surface = Color(0xFF1B172B),
    onSurface = Color(0xFFF7F5FC),
    surfaceVariant = Color(0xFF2E2845),
    onSurfaceVariant = Color(0xFFA59DBB),
    surfaceContainerLowest = Color(0xFF110F1B),
    surfaceContainerLow = Color(0xFF171324),
    surfaceContainer = Color(0xFF201B32),
    surfaceContainerHigh = Color(0xFF29233F),
    surfaceContainerHighest = Color(0xFF342D4E),
    outline = Color(0xFF6E6687),
    outlineVariant = Color(0xFF342D4E),
)

private val AppTypography = Typography().run {
    copy(
        headlineMedium = headlineMedium.copy(fontWeight = FontWeight.Bold, fontSize = 28.sp, lineHeight = 36.sp),
        titleLarge = titleLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 21.sp, lineHeight = 28.sp),
        titleMedium = titleMedium.copy(fontWeight = FontWeight.SemiBold),
        labelLarge = labelLarge.copy(fontWeight = FontWeight.SemiBold),
    )
}

private val AppShapes = Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(24.dp),
)

val LocalIsDarkTheme = compositionLocalOf { false }
val LocalThemeMode = compositionLocalOf { AppThemeMode.SYSTEM }
val LocalThemeColor = compositionLocalOf { AppThemeColor.SKY_BLUE }
val LocalDynamicColor = compositionLocalOf { false }

fun resolveStaticColorScheme(themeColor: AppThemeColor, darkTheme: Boolean): ColorScheme =
    when (themeColor) {
        AppThemeColor.SKY_BLUE -> if (darkTheme) SkyBlueDarkColors else SkyBlueLightColors
        AppThemeColor.FJNU_CRIMSON -> if (darkTheme) FjnuCrimsonDarkColors else FjnuCrimsonLightColors
        AppThemeColor.STAR_TEAL -> if (darkTheme) StarTealDarkColors else StarTealLightColors
        AppThemeColor.DUSK_VIOLET -> if (darkTheme) DuskVioletDarkColors else DuskVioletLightColors
    }

@Composable
fun MobileScheduleTheme(
    themeMode: AppThemeMode = AppThemeMode.SYSTEM,
    themeColor: AppThemeColor = AppThemeColor.SKY_BLUE,
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val darkTheme = when (themeMode) {
        AppThemeMode.SYSTEM -> isSystemInDarkTheme()
        AppThemeMode.LIGHT -> false
        AppThemeMode.DARK -> true
    }
    val context = LocalContext.current
    val effectiveDynamicColor = dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val colorScheme = if (effectiveDynamicColor) {
        if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
    } else {
        resolveStaticColorScheme(themeColor, darkTheme)
    }

    CompositionLocalProvider(
        LocalIsDarkTheme provides darkTheme,
        LocalThemeMode provides themeMode,
        LocalThemeColor provides themeColor,
        LocalDynamicColor provides effectiveDynamicColor,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            shapes = AppShapes,
            typography = AppTypography,
            content = content,
        )
    }
}
