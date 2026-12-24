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
import androidx.compose.ui.platform.LocalContext

private val day
  get() =
    lightColorScheme(
      primary = brand(0xFFCC2265, 0xFF0A635E),
      onPrimary = Color.White,
      background = dayGlass.base,
      onBackground = dayGlass.ink,
      surface = dayGlass.base,
      onSurface = dayGlass.ink,
      onSurfaceVariant = dayGlass.inkSoft,
      outline = dayGlass.inkSoft,
      outlineVariant = dayGlass.hairline,
      error = Color(0xFFA3211A),
    )

private val night
  get() =
    darkColorScheme(
      primary = brand(0xFFFF8FBA, 0xFF5FD4C8),
      onPrimary = nightGlass.base,
      background = nightGlass.base,
      onBackground = nightGlass.ink,
      surface = nightGlass.base,
      onSurface = nightGlass.ink,
      onSurfaceVariant = nightGlass.inkSoft,
      outline = nightGlass.inkSoft,
      outlineVariant = nightGlass.hairline,
      error = Color(0xFFFF8A80),
    )

@Composable
fun PinkieTheme(content: @Composable () -> Unit) {
  PinkieSkin.load(LocalContext.current)
  val dark = isSystemInDarkTheme()
  val glass = if (dark) nightGlass else dayGlass
  val scheme = if (dark) night else day
  // The Markdown renderer reads these tokens.
  val base = if (dark) darkMobileColors() else lightMobileColors()
  val tokens =
    base.copy(
      surface = glass.base,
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
