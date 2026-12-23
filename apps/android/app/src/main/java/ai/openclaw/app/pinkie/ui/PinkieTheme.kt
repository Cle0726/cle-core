package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.ui.LocalMobileColors
import ai.openclaw.app.ui.OpenClawSystemBarAppearance
import ai.openclaw.app.ui.darkMobileColors
import ai.openclaw.app.ui.lightMobileColors
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color

private val pink = Color(0xFFD63D80)
private val pinkNight = Color(0xFFFF8FBE)

private val day =
  lightColorScheme(
    primary = pink,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFE1EC),
    onPrimaryContainer = Color(0xFF5E1638),
    background = Color(0xFFFFFBFC),
    onBackground = Color(0xFF2B1A22),
    surface = Color(0xFFFFFBFC),
    onSurface = Color(0xFF2B1A22),
    surfaceVariant = Color(0xFFF8EDF1),
    onSurfaceVariant = Color(0xFF6B5560),
    surfaceContainerLow = Color(0xFFFFF6F9),
    surfaceContainer = Color(0xFFFBF0F4),
    surfaceContainerHigh = Color(0xFFF8EBF0),
    outline = Color(0xFF9B838D),
    outlineVariant = Color(0xFFECDCE3),
  )

private val night =
  darkColorScheme(
    primary = pinkNight,
    onPrimary = Color(0xFF4A0D2A),
    primaryContainer = Color(0xFF5A2440),
    onPrimaryContainer = Color(0xFFFFD9E6),
    background = Color(0xFF181216),
    onBackground = Color(0xFFF2E6EB),
    surface = Color(0xFF181216),
    onSurface = Color(0xFFF2E6EB),
    surfaceVariant = Color(0xFF30262B),
    onSurfaceVariant = Color(0xFFC9B4BE),
    surfaceContainerLow = Color(0xFF1F171B),
    surfaceContainer = Color(0xFF251C21),
    surfaceContainerHigh = Color(0xFF2E2429),
    outline = Color(0xFF9A8690),
    outlineVariant = Color(0xFF43363D),
  )

@Composable
fun PinkieTheme(content: @Composable () -> Unit) {
  val dark = isSystemInDarkTheme()
  val scheme = if (dark) night else day
  // The Markdown renderer reads these tokens.
  val base = if (dark) darkMobileColors() else lightMobileColors()
  val tokens =
    base.copy(
      surface = scheme.surface,
      surfaceStrong = scheme.surfaceVariant,
      cardSurface = scheme.surfaceContainerLow,
      border = scheme.outlineVariant,
      text = scheme.onSurface,
      textSecondary = scheme.onSurfaceVariant,
      accent = scheme.primary,
      accentSoft = scheme.primaryContainer,
    )
  OpenClawSystemBarAppearance(lightAppearance = !dark)
  CompositionLocalProvider(LocalMobileColors provides tokens) {
    MaterialTheme(colorScheme = scheme, content = content)
  }
}
