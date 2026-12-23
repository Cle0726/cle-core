package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieDevice
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.ui.QrCameraPreview
import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

private const val CONNECT_WAIT_MS = 40_000L

@Composable
internal fun ComputersScreen(
  app: NodeApp,
  viewModel: MainViewModel,
  onBack: (() -> Unit)?,
  onConnected: () -> Unit,
) {
  var computers by remember { mutableStateOf<List<PinkieDevice>?>(null) }
  var scanning by rememberSaveable { mutableStateOf(false) }
  var typing by rememberSaveable { mutableStateOf(false) }
  var code by rememberSaveable { mutableStateOf("") }
  val action = rememberAction()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val connection by viewModel.gatewayConnectionDisplay.collectAsState()

  LaunchedEffect(Unit) { action.run { computers = app.pinkie.computers() } }

  fun connect(block: suspend () -> Unit) =
    action.run {
      block()
      val runtime = app.ensureRuntime()
      withTimeoutOrNull(CONNECT_WAIT_MS) { runtime.gatewayConnectionDisplay.first { it.isConnected } }
        ?: throw PinkieException("没有连上，请确认电脑开着，碧琪正在运行。")
      onConnected()
    }

  if (scanning) {
    ScanScreen(onClose = { scanning = false }) { scanned ->
      scanning = false
      connect { app.pinkie.pair(scanned) }
    }
    return
  }
  Column(
    modifier =
      Modifier
        .fillMaxSize()
        .safeDrawingPadding()
        .imePadding()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 20.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Row(modifier = Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
      if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回") }
      Text("我的电脑", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
      IconButton(onClick = { action.run { computers = app.pinkie.computers() } }) { Icon(Icons.Default.Refresh, contentDescription = "刷新") }
    }
    computers?.forEach { computer ->
      val paired = app.pinkie.isPaired(computer.id)
      val current = paired && active?.endsWith(computer.id) == true && connection.isConnected
      ComputerRow(
        computer = computer,
        label =
          when {
            current -> "已连接"
            paired -> "连接"
            else -> null
          },
        enabled = !action.busy,
      ) { if (current) onConnected() else connect { app.pinkie.connect(computer) } }
    }
    if (computers?.isEmpty() == true) {
      Text("还没有电脑。在电脑的碧琪里登录同一个账号，并打开「手机连接」。", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = 12.dp))
    }
    Problem(action.problem)
    if (action.busy) Text("请稍候…", color = MaterialTheme.colorScheme.onSurfaceVariant)
    Button(onClick = { scanning = true }, enabled = !action.busy, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth().height(50.dp)) {
      Icon(Icons.Default.QrCodeScanner, contentDescription = null, modifier = Modifier.size(20.dp))
      Text("扫码配对", modifier = Modifier.padding(start = 8.dp))
    }
    if (typing) {
      OutlinedTextField(value = code, onValueChange = { code = it }, label = { Text("配对码") }, singleLine = true, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
      Button(onClick = { connect { app.pinkie.pair(code) } }, enabled = !action.busy && code.isNotBlank(), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text("配对") }
    } else {
      TextButton(onClick = { typing = true }, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("输入配对码") }
    }
    if (onBack == null) {
      TextButton(onClick = { action.run { app.pinkie.signOut() } }, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("退出登录") }
    }
    Spacer(Modifier.height(24.dp))
  }
}

@Composable
private fun ComputerRow(
  computer: PinkieDevice,
  label: String?,
  enabled: Boolean,
  onClick: () -> Unit,
) {
  val online = computer.online == true
  Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainer, modifier = Modifier.fillMaxWidth()) {
    Row(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      StatusDot(online)
      Column(modifier = Modifier.weight(1f)) {
        Text(computer.name, style = MaterialTheme.typography.titleMedium)
        Text(if (online) "在线" else "离线", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
      if (label != null) TextButton(onClick = onClick, enabled = enabled && online) { Text(label) }
    }
  }
}

@Composable
internal fun StatusDot(on: Boolean) {
  Box(Modifier.size(9.dp).background(if (on) Color(0xFF35A96B) else MaterialTheme.colorScheme.outline, CircleShape))
}

@Composable
private fun ScanScreen(
  onClose: () -> Unit,
  onCode: (String) -> Unit,
) {
  val context = LocalContext.current
  var allowed by remember { mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
  var broken by remember { mutableStateOf(false) }
  val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed = it }
  LaunchedEffect(Unit) { if (!allowed) ask.launch(Manifest.permission.CAMERA) }
  BackHandler(onBack = onClose)
  Box(modifier = Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
    if (allowed && !broken) {
      val scanner = remember { BarcodeScanning.getClient(BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()) }
      DisposableEffect(scanner) { onDispose { scanner.close() } }
      QrCameraPreview(scanner = scanner, onCodeScanned = onCode, onCameraError = { broken = true }, modifier = Modifier.fillMaxSize())
    } else {
      Text(if (broken) "相机打不开，请改用配对码。" else "没有相机权限，请改用配对码。", color = Color.White)
    }
    Row(modifier = Modifier.align(Alignment.TopStart).safeDrawingPadding().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
      IconButton(onClick = onClose) { Icon(Icons.Default.Close, contentDescription = "关闭", tint = Color.White) }
      Text("对准电脑上的配对码", color = Color.White)
    }
  }
}
