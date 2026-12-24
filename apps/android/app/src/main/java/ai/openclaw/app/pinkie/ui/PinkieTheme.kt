package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.ui.LocalMobileColors
import ai.openclaw.app.ui.OpenClawSystemBarAppearance
import ai.openclaw.app.ui.darkMobileColors
import ai.openclaw.app.ui.lightMobileColors
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color

private val day =
  lightColorScheme(
    primary = Color(0xFFCF3A7B),
    onPrimary = Color.White,
    background = dayGlass.sky[1],
    onBackground = dayGlass.ink,
    surface = dayGlass.sky[1],
    onSurface = dayGlass.ink,
    onSurfaceVariant = dayGlass.inkSoft,
    outline = Color(0xFF9B838D),
    outlineVariant = Color(0xFFECDCE3),
    error = Color(0xFFB3261E),
  )

private val night =
  darkColorScheme(
    primary = Color(0xFFFF93C0),
    onPrimary = Color(0xFF4A0D2A),
    background = nightGlass.sky[1],
    onBackground = nightGlass.ink,
    surface = nightGlass.sky[1],
    onSurface = nightGlass.ink,
    onSurfaceVariant = nightGlass.inkSoft,
    outline = Color(0xFF9A8690),
    outlineVariant = Color(0xFF43363D),
    error = Color(0xFFFFB4AB),
  )

@Composable
fun PinkieTheme(content: @Composable () -> Unit) {
  val dark = isSystemInDarkTheme()
  val glass = if (dark) nightGlass else dayGlass
  val scheme = if (dark) night else day
  // The Markdown renderer reads these tokens.
  val base = if (dark) darkMobileColors() else lightMobileColors()
  val tokens =
    base.copy(
      surface = glass.sky[1],
      surfaceStrong = glass.cell,
      cardSurface = glass.cell,
      border = scheme.outlineVariant,
      text = glass.ink,
      textSecondary = glass.inkSoft,
      accent = scheme.primary,
    )
  OpenClawSystemBarAppearance(lightAppearance = !dark)
  CompositionLocalProvider(LocalMobileColors provides tokens, LocalGlass provides glass, LocalContentColor provides glass.ink) {
    MaterialTheme(colorScheme = scheme, content = content)
  }
}
