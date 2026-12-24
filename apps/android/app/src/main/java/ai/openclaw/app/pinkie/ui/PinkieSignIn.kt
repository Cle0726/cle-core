package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieException
import android.os.Build
import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay

/** What the card is asking for. The page stays; only the card changes. */
private enum class Step { SignIn, Email, Code, Forgot, Sent }

private val emailKeys = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false)

/** Invitation and mail codes are letters and digits: plain keys, nothing capitalised or corrected. */
private val codeKeys = KeyboardOptions(capitalization = KeyboardCapitalization.None, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false)

private val passwordKeys = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done)

/**
 * The name, written by Pinkie's own pointer, over a small card. Everything typed survives leaving for
 * the mail app (and the process being reclaimed meanwhile), except passwords, which are never saved.
 */
@Composable
internal fun SignInScreen(app: NodeApp) {
  val accounts = app.pinkie.accounts
  var step by rememberSaveable { mutableStateOf(Step.SignIn) }
  var account by rememberSaveable { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  var email by rememberSaveable { mutableStateOf("") }
  var invite by rememberSaveable { mutableStateOf("") }
  var code by rememberSaveable { mutableStateOf("") }
  var nickname by rememberSaveable { mutableStateOf("") }
  var newPassword by remember { mutableStateOf("") }
  var resendAt by rememberSaveable { mutableLongStateOf(0L) }
  var open by remember { mutableStateOf(false) }
  val action = rememberAction()
  val autofill = LocalAutofillManager.current
  LaunchedEffect(Unit) { open = accounts.signupOpen() }
  val wait = secondsUntil(resendAt)

  fun go(next: Step) {
    action.clear()
    step = next
  }

  val signIn = {
    action.run {
      app.pinkie.signIn(account, password, Build.MODEL, BuildConfig.VERSION_NAME)
      autofill?.commit()
    }
  }
  val sendCode = {
    if (email.isNotBlank() && invite.isNotBlank()) {
      action.run {
        val seconds = accounts.signupCode(email, invite)
        resendAt = SystemClock.elapsedRealtime() + seconds * 1000L
        code = ""
        step = Step.Code
      }
    }
  }
  val canRegister = code.length == 6 && newPassword.length in 8..64
  val register = {
    if (canRegister) {
      action.run {
        try {
          accounts.signup(email, code, newPassword, nickname, invite)
        } catch (err: PinkieException) {
          if (err.code == "EMAIL_TAKEN") {
            account = email.trim()
            step = Step.SignIn
          }
          throw err
        }
        // The account exists from here on, so a sign-in that fails must land on a filled-in card.
        account = email.trim()
        password = newPassword
        step = Step.SignIn
        app.pinkie.signIn(account, password, Build.MODEL, BuildConfig.VERSION_NAME)
        autofill?.commit()
      }
    }
  }
  val sendLink = {
    if (email.isNotBlank()) {
      action.run {
        accounts.passwordCode(email)
        step = Step.Sent
      }
    }
  }
  val previous = if (step == Step.Code) Step.Email else Step.SignIn
  BackHandler(enabled = step != Step.SignIn) { go(previous) }

  val heading =
    when (step) {
      Step.SignIn -> "登录"
      Step.Email, Step.Code -> "注册"
      Step.Forgot, Step.Sent -> "找回密码"
    }
  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop()
    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .safeDrawingPadding()
          .imePadding()
          .verticalScroll(rememberScrollState())
          .padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
    ) {
      Row(modifier = Modifier.fillMaxWidth().height(52.dp).padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (step != Step.SignIn) BarButton(Icons.AutoMirrored.Filled.ArrowBack, "上一步") { go(previous) }
      }
      Wordmark(night = isSystemInDarkTheme(), modifier = Modifier.padding(top = 20.dp).size(width = 128.dp, height = 104.dp))
      Text(heading, fontSize = 32.sp, fontWeight = FontWeight.Bold, color = LocalGlass.current.ink, modifier = Modifier.padding(top = 20.dp, bottom = 18.dp))
      GlassGroup {
        Column(modifier = Modifier.padding(horizontal = 16.dp)) {
          AnimatedContent(targetState = step, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "card") { shown ->
            Column {
              when (shown) {
                Step.SignIn -> {
                  FieldRow("账号或邮箱", account, { account = it }, ContentType.Username + ContentType.EmailAddress, emailKeys.copy(imeAction = ImeAction.Next))
                  GroupLine()
                  FieldRow("密码", password, { password = it }, ContentType.Password, passwordKeys, onDone = { signIn() }, secret = true)
                }
                Step.Email -> {
                  FieldRow("邮箱", email, { email = it }, ContentType.EmailAddress, emailKeys.copy(imeAction = ImeAction.Next))
                  GroupLine()
                  FieldRow("邀请码", invite, { invite = it }, null, codeKeys.copy(imeAction = ImeAction.Done), onDone = { sendCode() })
                }
                Step.Code -> {
                  FieldRow(
                    "验证码",
                    code,
                    { typed -> code = typed.filterNot(Char::isWhitespace).take(6) },
                    ContentType.SmsOtpCode,
                    codeKeys.copy(imeAction = ImeAction.Next),
                  ) {
                    Spacer(Modifier.width(8.dp))
                    TextLink(if (wait > 0) "$wait 秒" else "重发", enabled = wait == 0 && !action.busy) { sendCode() }
                  }
                  GroupLine()
                  FieldRow("名字", nickname, { nickname = it.take(20) }, null, KeyboardOptions(imeAction = ImeAction.Next), hint = "选填")
                  GroupLine()
                  FieldRow(
                    "密码",
                    newPassword,
                    { newPassword = it },
                    ContentType.NewPassword,
                    passwordKeys,
                    onDone = { register() },
                    secret = true,
                    hint = "8–64 位",
                  )
                }
                Step.Forgot -> {
                  FieldRow("邮箱", email, { email = it }, ContentType.EmailAddress, emailKeys.copy(imeAction = ImeAction.Done), onDone = { sendLink() })
                }
                Step.Sent -> {
                  Box(modifier = Modifier.fillMaxWidth().height(120.dp), contentAlignment = Alignment.Center) {
                    Text("去邮箱里点链接", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                  }
                }
              }
            }
          }
        }
      }
      // The line for a problem is always there, so the button does not jump when one appears.
      Box(modifier = Modifier.fillMaxWidth().height(40.dp), contentAlignment = Alignment.Center) { Problem(action.problem) }
      val (words, ready, press) =
        when (step) {
          Step.SignIn -> Triple(if (action.busy) "登录中…" else "登录", true, { signIn() })
          Step.Email -> Triple(if (action.busy) "发送中…" else "发验证码", email.isNotBlank() && invite.isNotBlank(), { sendCode() })
          Step.Code -> Triple(if (action.busy) "注册中…" else "注册并登录", canRegister, { register() })
          Step.Forgot -> Triple(if (action.busy) "发送中…" else "发邮件", email.isNotBlank(), { sendLink() })
          Step.Sent -> Triple("返回登录", true, { go(Step.SignIn) })
        }
      MainPill(text = words, enabled = ready && !action.busy, modifier = Modifier.fillMaxWidth().height(50.dp), onClick = press)
      Row(
        modifier = Modifier.fillMaxWidth().height(52.dp),
        horizontalArrangement = if (step == Step.SignIn) Arrangement.SpaceBetween else Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        when (step) {
          Step.SignIn -> {
            TextLink("忘记密码") {
              if (email.isBlank() && '@' in account) email = account.trim()
              go(Step.Forgot)
            }
            if (open) TextLink("注册") { go(Step.Email) }
          }
          Step.Code -> {
            Text("没收到？这个邮箱可能注册过", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
            TextLink("去登录") {
              account = email.trim()
              go(Step.SignIn)
            }
          }
          else -> Unit
        }
      }
    }
  }
}

/** Whole seconds left until [deadline] on the clock that keeps running while the app is away. */
@Composable
private fun secondsUntil(deadline: Long): Int {
  var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
  LaunchedEffect(deadline) {
    now = SystemClock.elapsedRealtime()
    while (now < deadline) {
      delay(500)
      now = SystemClock.elapsedRealtime()
    }
  }
  return ((deadline - now + 999) / 1000).coerceAtLeast(0).toInt()
}

/** Words that can be tapped, quieter than a button. */
@Composable
private fun TextLink(
  text: String,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  Text(
    text,
    style = MaterialTheme.typography.labelLarge,
    fontWeight = FontWeight.SemiBold,
    color = if (enabled) colors.ink else colors.inkSoft,
    modifier = Modifier.clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp),
  )
}

/** A line of the card: the label on the left, what is typed on the right. */
@Composable
private fun FieldRow(
  label: String,
  value: String,
  onValueChange: (String) -> Unit,
  autofill: ContentType?,
  keyboardOptions: KeyboardOptions,
  onDone: (() -> Unit)? = null,
  secret: Boolean = false,
  hint: String? = null,
  trailing: @Composable () -> Unit = {},
) {
  val colors = LocalGlass.current
  BasicTextField(
    value = value,
    onValueChange = onValueChange,
    singleLine = true,
    textStyle = TextStyle(color = colors.ink, fontSize = 19.sp, textAlign = TextAlign.End),
    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
    keyboardOptions = keyboardOptions,
    keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = { onDone() }),
    visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
    modifier = Modifier.fillMaxWidth().semantics { if (autofill != null) contentType = autofill },
    // The label is part of the field, so tapping it starts typing.
    decorationBox = { field ->
      Row(modifier = Modifier.height(60.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Medium, color = colors.inkSoft)
        Spacer(Modifier.width(16.dp))
        Box(modifier = Modifier.weight(1f), propagateMinConstraints = true, contentAlignment = Alignment.CenterEnd) {
          if (value.isEmpty() && hint != null) Text(hint, color = colors.inkSoft.copy(alpha = 0.7f), textAlign = TextAlign.End)
          field()
        }
        trailing()
      }
    },
  )
}
