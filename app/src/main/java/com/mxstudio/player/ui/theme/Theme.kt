package com.mxstudio.player.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

val MxShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp)
)

private val MxDarkColorScheme = darkColorScheme(
    primary = MxAmber,
    onPrimary = MxSlateDark,
    primaryContainer = Color(0xFF332205),
    onPrimaryContainer = MxAmberLight,
    secondary = MxCyan,
    onSecondary = MxSlateDark,
    secondaryContainer = Color(0xFF0A2933),
    onSecondaryContainer = MxCyan,
    tertiary = MxEmerald,
    onTertiary = MxSlateDark,
    tertiaryContainer = Color(0xFF08291F),
    onTertiaryContainer = MxEmerald,
    error = MxRose,
    onError = MxTextPrimary,
    background = MxCanvas,
    onBackground = MxTextPrimary,
    surface = MxSurface1,
    onSurface = MxTextPrimary,
    surfaceVariant = MxSurface2,
    onSurfaceVariant = MxTextSecondary,
    outline = MxBorderStrong,
    outlineVariant = MxBorder
)

@Composable
fun MxStudioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MxDarkColorScheme,
        typography = MxTypography,
        shapes = MxShapes,
        content = content
    )
}
