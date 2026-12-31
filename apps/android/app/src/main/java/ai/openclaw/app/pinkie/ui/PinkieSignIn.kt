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
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** What the card is asking for. The page stays; only the card changes. */
private enum class Step { SignIn, Email, Code, Forgot, Sent }

private val emailKeys = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false)

/** Invitation and mail codes are letters and digits: plain keys, nothing capitalised or corrected. */
private val codeKeys = KeyboardOptions(capitalization = KeyboardCapitalization.None, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false)

private val passwordKeys = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done)

/**
 * The serif wordmark above the sign-in card. Everything typed survives leaving for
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
  var signupOpen by remember { mutableStateOf<Boolean?>(null) }
  var checkingSignup by remember { mutableStateOf(true) }
  val action = rememberAction()
  val autofill = LocalAutofillManager.current
  LaunchedEffect(checkingSignup) {
    if (checkingSignup) {
      signupOpen = accounts.signupOpen()
      checkingSignup = false
    }
  }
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

  val letter = LocalLetter.current
  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop()
    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .safeDrawingPadding()
          .imePadding()
          .padding(horizontal = 20.dp),
      verticalArrangement = Arrangement.Center,
    ) {
      // Takes what the card and the keyboard leave, and shrinks with it.
      BoxWithConstraints(modifier = Modifier.weight(1f, fill = false).fillMaxWidth().heightIn(max = 130.dp)) {
        val points = minOf(maxHeight.value * 0.5f, maxWidth.value / 4.6f, 58f)
        if (points > 14f) {
          Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Box(Modifier.onGloballyPositioned { letter.from = it.boundsInWindow() }) {
              RibbonTitle(cue = step.name, points = points, working = action.busy)
            }
          }
        }
      }
      // Scrolls only on a screen too short for the card and the keyboard together.
      Column(modifier = Modifier.verticalScroll(rememberScrollState()).padding(vertical = Space.M), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(
          modifier =
            Modifier
              .fillMaxWidth()
              .letterPaper(airmail = true)
              .padding(start = Space.L, end = Space.L, top = Space.L, bottom = 42.dp),
        ) {
          AnimatedContent(targetState = step, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "card") { shown ->
            Column {
              when (shown) {
                Step.SignIn -> {
                  Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("欢迎回来", Modifier.weight(1f), fontFamily = songti, fontSize = 24.sp, fontWeight = FontWeight.Bold, color = LocalGlass.current.ink)
                    Postmark(LocalDate.now().format(DateTimeFormatter.ofPattern("M·d")), "寄达")
                  }
                  FieldRow("账号或邮箱", account, { account = it }, ContentType.Username + ContentType.EmailAddress, emailKeys.copy(imeAction = ImeAction.Next))
                  FieldRow("密码", password, { password = it }, ContentType.Password, passwordKeys, onDone = { signIn() }, secret = true)
                }
                Step.Email -> {
                  CardTitle("注册") { go(Step.SignIn) }
                  FieldRow("邮箱", email, { email = it }, ContentType.EmailAddress, emailKeys.copy(imeAction = ImeAction.Next))
                  FieldRow("邀请码", invite, { invite = it }, null, codeKeys.copy(imeAction = ImeAction.Done), onDone = { sendCode() })
                }
                Step.Code -> {
                  CardTitle("注册") { go(Step.Email) }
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
                  FieldRow("名字", nickname, { nickname = it.take(20) }, null, KeyboardOptions(imeAction = ImeAction.Next), hint = "选填")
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
                  CardTitle("找回密码") { go(Step.SignIn) }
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
          Problem(action.problem, Modifier.padding(top = Space.S))
        }
        val (words, ready, press) =
          when (step) {
            Step.SignIn -> Triple(if (action.busy) "登录中…" else "登录", true, { signIn() })
            Step.Email -> Triple(if (action.busy) "发送中…" else "发验证码", email.isNotBlank() && invite.isNotBlank(), { sendCode() })
            Step.Code -> Triple(if (action.busy) "注册中…" else "注册并登录", canRegister, { register() })
            Step.Forgot -> Triple(if (action.busy) "发送中…" else "发邮件", email.isNotBlank(), { sendLink() })
            Step.Sent -> Triple("返回登录", true, { go(Step.SignIn) })
          }
        Box(Modifier.offset(y = (-34).dp)) {
          when (step) {
            Step.SignIn -> SealButton(if (action.busy) "…" else "登录", "登录", !action.busy, onClick = press)
            Step.Code -> SealButton(if (action.busy) "…" else "注册", "注册并登录", ready && !action.busy, onClick = press)
            else -> MainPill(text = words, enabled = ready && !action.busy, busy = action.busy, onClick = press)
          }
        }
        Row(
          // The sentence under the register key goes on its own slip: with the keyboard up it lies over the flowers.
          modifier =
            Modifier
              .fillMaxWidth()
              .offset(y = (-22).dp)
              .heightIn(min = 48.dp)
              .then(if (step == Step.Code) Modifier.background(sheetPaper(), Radii.paper).padding(start = Space.L, end = Space.S) else Modifier),
          horizontalArrangement = Arrangement.Center,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          when (step) {
            Step.SignIn -> {
              if (signupOpen == true) {
                TextLink("注册") { go(Step.Email) }
              } else if (signupOpen == null && !checkingSignup) {
                TextLink("重查注册状态") { checkingSignup = true }
              }
              TextLink("忘记密码") {
                if (email.isBlank() && '@' in account) email = account.trim()
                go(Step.Forgot)
              }
            }
            Step.Code -> {
              Text("没收到？这个邮箱可能注册过", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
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

/** The head of the steps that are not signing in: back, and what this is. */
@Composable
private fun CardTitle(
  title: String,
  onBack: () -> Unit,
) {
  Row(modifier = Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
    Box(
      modifier = Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClickLabel = "上一步", onClick = onBack),
      contentAlignment = Alignment.CenterStart,
    ) {
      Icon(PocketGlyph.KeyboardArrowLeft, contentDescription = "上一步", modifier = Modifier.size(20.dp), tint = LocalGlass.current.ink)
    }
    PageTitle(title, if (title == "注册") "Join" else "Reset", Modifier.weight(1f))
  }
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
    textStyle = TextStyle(color = colors.ink, fontFamily = songti, fontSize = 19.sp),
    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
    keyboardOptions = keyboardOptions,
    keyboardActions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = { onDone() }),
    visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
    modifier = Modifier.fillMaxWidth().semantics { if (autofill != null) contentType = autofill },
    // The label is part of the field, so tapping it starts typing.
    decorationBox = { field ->
      Column(Modifier.fillMaxWidth().padding(top = Space.M)) {
        Text(label, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, color = colors.inkSoft)
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
          Box(modifier = Modifier.weight(1f), propagateMinConstraints = true) {
            if (value.isEmpty() && hint != null) Text(hint, color = colors.inkSoft)
            field()
          }
          trailing()
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(stationeryGold()))
      }
    },
  )
}
