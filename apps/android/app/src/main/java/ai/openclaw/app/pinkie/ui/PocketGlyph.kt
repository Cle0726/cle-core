package ai.openclaw.app.pinkie.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/** Same 24-unit artwork as the Pocket-* SVG catalog. Rounded copperplate lines, tapered turns. */
internal object PocketGlyph {
  private fun glyph(
    data: String,
    filled: Boolean = false,
    mirrored: Boolean = false,
  ) = ImageVector
    .Builder(
      defaultWidth = 24.dp,
      defaultHeight = 24.dp,
      viewportWidth = 24f,
      viewportHeight = 24f,
      autoMirror = mirrored,
    ).addPath(
      pathData = PathParser().parsePathString(data).toNodes(),
      fill = if (filled) SolidColor(Color.Black) else null,
      stroke = if (filled) null else SolidColor(Color.Black),
      strokeLineWidth = 1.7f,
      strokeLineCap = StrokeCap.Round,
      strokeLineJoin = StrokeJoin.Round,
    ).build()

  val Menu by lazy { glyph("M2.6 6.5H16C19 6.5 20 5.5 20 4.3M2.6 12H17.4M2.6 17.5H11C13.1 17.5 14.4 18.6 14.4 20") }
  val DesktopWindows by lazy { glyph("M7 3.7H17Q22 3.7 22 8.7V12Q22 17 17 17H7Q2 17 2 12V8.7Q2 3.7 7 3.7ZM12 17V18Q12 20.5 7.5 20.5H16.5M6 13.5H8") }
  val KeyboardArrowDown by lazy { glyph("M4.7 9L10.4 14.3Q12 16 13.6 14.3L19.3 9") }
  val KeyboardArrowUp by lazy { glyph("M4.7 15L10.4 9.7Q12 8 13.6 9.7L19.3 15") }
  val KeyboardArrowRight by lazy { glyph("M9 4.7L14.3 10.4Q16 12 14.3 13.6L9 19.3", mirrored = true) }
  val KeyboardArrowLeft by lazy { glyph("M15 4.7L9.7 10.4Q8 12 9.7 13.6L15 19.3", mirrored = true) }
  val CalendarMonth by lazy { glyph("M8 5H7Q3 5 3 9V17Q3 21 7 21H14.5C18.5 21 21 19 21 15V9Q21 5 17 5H11M8 2.5V7M16 2.5V7M3 10H21M7.5 14H9.5M13.5 14H15M7.5 17.5H9.5") }
  val Hand by lazy { glyph("M6.8 13.5V6.3C6.8 4 10 4 10 6.3V10M10 6.5V4.1C10 1.5 13.3 1.5 13.3 4.1V10M13.3 6C13.3 3.5 16.6 3.5 16.6 6V11M16.6 8.6C16.6 6.1 20 6.1 20 8.6V14C20 24 9.2 23.3 6.6 18.8L3 13.4C1.7 11.2 4.1 9.7 5.5 11.6L7 13.8C9 13.4 11.7 14 12.2 16.5") }
  val Add by lazy { glyph("M12 3.5V20.5M3.5 12H20.5") }
  val Close by lazy { glyph("M5.2 5.2L18.8 18.8M5.2 18.8L18.8 5.2") }
  val AutoAwesome by lazy { glyph("M9.7 10C3 4 1.5 5 2.1 10.1C1.5 15.5 5 15.5 9.7 12.5M14.3 10C21 4 22.5 5 21.9 10.1C22.5 15.5 19 15.5 14.3 12.5M9.6 11.1C9.6 6.7 14.4 6.7 14.4 11.1C14.4 15.5 9.6 15.5 9.6 11.1ZM10 13Q8 18 4.8 19L8.9 19.5L10.5 17.1M14 13Q16 18 19.2 19L15.1 19.5L13.5 17.1") }
  val NorthEast by lazy { glyph("M5 19L18.5 5.5M7.5 5.5H16Q18.5 5.5 18.5 8V16.5") }
  val ArrowUpward by lazy { glyph("M12 20V4M4.5 11C7 10 10 7 12 3.7C14 7 17 10 19.5 11") }
  val Stop by lazy { glyph("M9 5.5H15Q18.5 5.5 18.5 9V15Q18.5 18.5 15 18.5H9Q5.5 18.5 5.5 15V9Q5.5 5.5 9 5.5Z", filled = true) }
  val Forum by lazy { glyph("M6.6 16.8Q3 15.2 2.8 11C2.8 1 21.2 1 21.2 11C21.2 16.5 16.2 19 11 18Q8.6 20 4.5 20Q6.5 18.3 6.6 16.8ZM7.5 10.8H12.5M16.2 10.8H16.5") }
  val MailOutline by lazy { glyph("M6.5 5H17.5Q22 5 22 9.5V14.5Q22 19 17.5 19H6.5Q2 19 2 14.5V9.5Q2 5 6.5 5ZM3 7L10 12Q12 13.3 14 12L21 7M18 15.5H15") }
  val Check by lazy { glyph("M3.8 12.2L8.8 17.3Q9.4 18 10 17.2C13.1 12.4 17.1 7.5 20.7 5.6") }
  val MenuBook by lazy { glyph("M12 6.5Q7 3 2.5 5.3V19Q7.1 16.8 12 20C15.5 17.8 17 17.4 21.5 19V5.3Q17 3 12 6.5V20M16 8V11.7L17.5 10.6L19 11.7V8", mirrored = true) }
  val FolderOpen by lazy { glyph("M2.5 14V7Q2.5 4 5.5 4H8L11 6.6H18Q21 6.6 21 9.6M4.4 11H19Q22.5 11 21.8 14L21.1 17.2Q20.5 20 17.5 20H6.5Q3.5 20 3 17L2.3 13Q2 11 4.4 11Z") }
  val FactCheck by lazy { glyph("M15 4H16Q20 4 20 8V17Q20 21 16 21H8Q4 21 4 17V8Q4 4 8 4H9M10 2.5H14Q16 2.5 16 4.5Q16 6.5 14 6.5H10Q8 6.5 8 4.5Q8 2.5 10 2.5ZM8 13L11 16Q13 12 16 10.5", mirrored = true) }
  val AttachFile by lazy { glyph("M9 12L14 7C17.5 3.5 20 7 17.3 9.7L10.7 16.3C6 21 1 15.5 5.5 11L12 4.5C18.5 -2 25 6 19 12L11.5 19.5Q8 23 4.5 20.8") }
  val ArrowDownward by lazy { glyph("M12 3.5V20M5 13C8 14.5 10.5 17.6 12 20.3C13.5 17.6 16 14.5 19 13") }
  val MoreHoriz by lazy { glyph("M3 12L4.4 10.6L5.8 12L4.4 13.4ZM10.6 12L12 10.6L13.4 12L12 13.4ZM18.2 12L19.6 10.6L21 12L19.6 13.4Z", filled = true) }
  val PhoneAndroid by lazy { glyph("M9 2H15Q19 2 19 6V18Q19 22 15 22H9Q5 22 5 18V6Q5 2 9 2ZM10 18.5H14M11 5H13") }
  val Remove by lazy { glyph("M3.5 12H20.5") }
  val Send by lazy { glyph("M3.3 10.5L20.5 3.2L14.4 20.4Q14 21.5 13.1 20L10 14L3.6 12Q2 11.3 3.3 10.5ZM10 14L20.5 3.2", mirrored = true) }
}
