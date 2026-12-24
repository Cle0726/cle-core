package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.NodeApp
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

/** The name, written by Pinkie's own pointer, over a small card with the two fields. */
@Composable
internal fun SignInScreen(app: NodeApp) {
  var name by rememberSaveable { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  val action = rememberAction()
  val submit = { action.run { app.pinkie.signIn(name, password, Build.MODEL, BuildConfig.VERSION_NAME) } }
  val behind = rememberHazeState()
  val card = RoundedCornerShape(34.dp)
  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop(modifier = Modifier.hazeSource(behind))
    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .safeDrawingPadding()
          .imePadding()
          .padding(start = 20.dp, end = 20.dp, bottom = 16.dp),
    ) {
      // Takes what the card and the keyboard leave, and shrinks with it.
      Wordmark(night = isSystemInDarkTheme(), modifier = Modifier.weight(1f).fillMaxWidth())
      Column(
        modifier =
          Modifier
            .fillMaxWidth()
            .glass(behind, card, elevation = 16.dp)
            .padding(start = 22.dp, end = 22.dp, top = 8.dp, bottom = 20.dp),
      ) {
        FieldRow(
          label = "账号",
          value = name,
          onValueChange = { name = it },
          keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        )
        GroupLine()
        FieldRow(
          label = "密码",
          value = password,
          onValueChange = { password = it },
          visualTransformation = PasswordVisualTransformation(),
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
          keyboardActions = KeyboardActions(onDone = { submit() }),
        )
        // The line for a problem is always there, so the fields do not jump when one appears.
        Box(modifier = Modifier.fillMaxWidth().height(40.dp), contentAlignment = Alignment.Center) { Problem(action.problem) }
        MainPill(text = if (action.busy) "登录中…" else "登录", enabled = !action.busy, modifier = Modifier.fillMaxWidth().height(58.dp), onClick = submit)
      }
    }
  }
}

/** A line of the card: the label on the left, what is typed on the right. */
@Composable
private fun FieldRow(
  label: String,
  value: String,
  onValueChange: (String) -> Unit,
  keyboardOptions: KeyboardOptions,
  keyboardActions: KeyboardActions = KeyboardActions.Default,
  visualTransformation: VisualTransformation = VisualTransformation.None,
) {
  val colors = LocalGlass.current
  BasicTextField(
    value = value,
    onValueChange = onValueChange,
    singleLine = true,
    textStyle = TextStyle(color = colors.ink, fontSize = 19.sp, textAlign = TextAlign.End),
    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
    keyboardOptions = keyboardOptions,
    keyboardActions = keyboardActions,
    visualTransformation = visualTransformation,
    modifier = Modifier.fillMaxWidth(),
    // The label is part of the field, so tapping it starts typing.
    decorationBox = { field ->
      Row(modifier = Modifier.height(60.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Medium, color = colors.inkSoft)
        Spacer(Modifier.width(16.dp))
        Box(modifier = Modifier.weight(1f), propagateMinConstraints = true) { field() }
      }
    },
  )
}
