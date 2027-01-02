package ai.openclaw.app

import ai.openclaw.app.chat.ChatCacheDatabase
import ai.openclaw.app.gateway.DeviceAuthStore
import ai.openclaw.app.gateway.DeviceIdentityStore
import ai.openclaw.app.pinkie.LocalMemory
import ai.openclaw.app.pinkie.PhoneBriefing
import ai.openclaw.app.pinkie.PinkieCards
import ai.openclaw.app.pinkie.PinkieChats
import ai.openclaw.app.pinkie.PinkieDirectChat
import ai.openclaw.app.pinkie.PinkieDraft
import ai.openclaw.app.pinkie.PinkieLink
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieMemory
import ai.openclaw.app.pinkie.PinkieRooms
import ai.openclaw.app.pinkie.PinkieShareInbox
import ai.openclaw.app.pinkie.PinkieWorkPlanStore
import ai.openclaw.app.pinkie.phoneChatFile
import ai.openclaw.app.pinkie.phoneDirectory
import ai.openclaw.app.pinkie.timetable.ClassReminders
import ai.openclaw.app.pinkie.timetable.NoticeReader
import ai.openclaw.app.pinkie.timetable.SchoolMemory
import ai.openclaw.app.pinkie.timetable.SchoolWatch
import ai.openclaw.app.pinkie.timetable.SchoolWatchJob
import ai.openclaw.app.pinkie.timetable.TimetableStore
import ai.openclaw.app.pinkie.todo.PhoneTodos
import ai.openclaw.app.pinkie.todo.TodoReminders
import ai.openclaw.app.pinkie.ui.RoomDrafts
import ai.openclaw.app.pinkie.ui.RoomPlaces
import android.app.Application
import android.os.StrictMode
import androidx.room.withTransaction
import kotlinx.coroutines.runBlocking
import java.io.File

/**
 * Android Application singleton that owns process-wide secure prefs and lazy NodeRuntime startup.
 */
class NodeApp : Application() {
  val prefs: SecurePrefs by lazy { SecurePrefs(this) }

  /** The user's account and computers. */
  val pinkie: PinkieLink by lazy { PinkieLink(prefs, runtime = ::ensureRuntime).also { it.acceptEvent = { event -> phoneData.briefing.accept(event) } } }

  /** The connected computer's screen. */
  val liveScreen: PinkieLiveScreen by lazy { PinkieLiveScreen { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) } }

  /** What the connected computer wants a yes for. */
  val pinkieCards: PinkieCards by lazy { PinkieCards { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) }.also { it.filterNotice = { card -> todoReminders.filter(card) } } }

  /** Renames and deletes conversations on the connected computer. */
  val pinkieChats: PinkieChats by lazy { PinkieChats { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) } }

  /** The side chats of the connected computer, and what each keeps on this phone. */
  val pinkieRooms: PinkieRooms by lazy { PinkieRooms { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) } }
  internal val roomDrafts: RoomDrafts by lazy { RoomDrafts(pinkieDraft) }
  internal val roomPlaces = RoomPlaces()
  var roomComputer: String? = null

  /** Isolated phone-only long-term memory and saved computer playbooks on the connected computer. */
  val pinkieMemory: PinkieMemory by lazy { PinkieMemory { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) } }

  /** Live work plan for the active conversation on the connected computer. */
  val pinkiePlan: PinkieWorkPlanStore by lazy { PinkieWorkPlanStore { method, params, timeoutMs -> ensureRuntime().operatorRequest(method, params, timeoutMs) } }

  /** Text or pictures shared into Pinkie from other apps. */
  val pinkieShare: PinkieShareInbox = PinkieShareInbox()

  /** The composer's words and pictures, so leaving the chat page loses neither. */
  val pinkieDraft: PinkieDraft = PinkieDraft()

  inner class PhoneData(
    val directory: File,
  ) {
    val todos = PhoneTodos(File(directory, "todos.json"), onChange = { todoReminders.schedule() })
    val briefing = PhoneBriefing(this@NodeApp, directory)
    val memories = LocalMemory(File(directory, "memory.json"))
  }

  @Volatile
  private var activeData: PhoneData? = null

  @Volatile
  private var activeChatUser: String? = null

  @Volatile
  private var accountChat: PinkieDirectChat? = null
  val phoneData: PhoneData get() = activeData ?: selectPhone(null)
  val directChat: PinkieDirectChat get() = accountChat ?: selectChatFor(pinkie.session.value?.username)
  val todos: PhoneTodos get() = phoneData.todos
  val todoReminders: TodoReminders by lazy { TodoReminders(this) { if (pinkie.session.value == null) emptyList() else todos.all() } }

  @Synchronized
  private fun selectChatFor(user: String?): PinkieDirectChat {
    val clean = user?.trim().orEmpty()
    val existing = accountChat
    if (existing != null && activeChatUser == clean) return existing
    existing?.stop()
    val chatFile = if (clean.isEmpty()) File(filesDir, "signed-out/direct-chat.json") else phoneChatFile(this, clean)
    if (clean.isNotEmpty() && !chatFile.isFile) {
      val candidates =
        listOfNotNull(
          activeData?.directory?.let { File(it, "direct-chat.json") },
          File(phoneDirectory(this, clean, null), "direct-chat.json"),
          File(filesDir, "direct-chat.json"),
        )
      candidates.firstOrNull { it.isFile }?.let { legacy ->
        chatFile.parentFile?.mkdirs()
        runCatching { legacy.copyTo(chatFile, overwrite = false) }
      }
    }
    return PinkieDirectChat(
      file = chatFile,
      stream = pinkie::chatStream,
      todosProvider = { activeData?.todos },
      memoriesProvider = { activeData?.memories },
    ).also {
      it.bind(clean.ifEmpty { null })
      activeChatUser = clean
      accountChat = it
    }
  }

  @Synchronized
  fun selectPhone(computer: String?): PhoneData {
    val user = pinkie.session.value?.username
    val directory = if (user == null) File(filesDir, "signed-out") else phoneDirectory(this, user, computer)
    activeData?.let {
      if (it.directory == directory) {
        selectChatFor(user)
        return it
      }
      it.briefing.dismiss()
      todoReminders.dismiss()
    }
    return PhoneData(directory).also {
      activeData = it
      pinkieCards.bindBriefing(it.briefing)
      selectChatFor(user)
    }
  }

  /** The user's classes, kept on this phone. */
  val schools: SchoolMemory by lazy { SchoolMemory(read = { prefs.getString("pinkie.schools") }, write = { prefs.putString("pinkie.schools", it) }) }
  val timetable: TimetableStore by lazy { TimetableStore(File(filesDir, "timetable.json"), onChange = { classReminders.schedule() }) }

  /** Keeps the classes as the school has them. */
  val schoolWatch: SchoolWatch by lazy { SchoolWatch(this, schools, timetable, NoticeReader(pinkie::ask)) }

  /** Stopping the app by hand takes its alarms and jobs away; opening it brings them back. */
  fun resumeTimetable() {
    if (schools.last != null) SchoolWatchJob.keep(this)
    val classes = timetable.state.value.courses
    if (classes.isNotEmpty()) classReminders.schedule()
  }

  val classReminders: ClassReminders by lazy { ClassReminders(this) { timetable.state.value } }

  private val runtimeLock = Any()
  private var runtimeInstance: NodeRuntime? = null

  /**
   * Returns the single NodeRuntime for this process, creating it on first use.
   */
  fun ensureRuntime(): NodeRuntime =
    synchronized(runtimeLock) {
      runtimeInstance ?: NodeRuntime(this, prefs).also { runtimeInstance = it }
    }

  /**
   * Reads the runtime without forcing startup, used by lifecycle probes and services.
   */
  fun peekRuntime(): NodeRuntime? = synchronized(runtimeLock) { runtimeInstance }

  /** Clears pairing auth without racing lazy process-runtime construction. */
  suspend fun resetGatewaySetupAuth(stableId: String): Boolean {
    val runtime =
      synchronized(runtimeLock) {
        runtimeInstance?.let { return@synchronized it }
        // Keep runtime construction blocked through the direct purge: a runtime built from the old
        // credentials could otherwise reconnect and rewrite device auth after this reset returns.
        return runCatching { resetGatewaySetupAuthBeforeRuntime(stableId) }.getOrDefault(false)
      }
    return runtime.resetGatewaySetupAuth(stableId)
  }

  private fun resetGatewaySetupAuthBeforeRuntime(stableId: String): Boolean {
    val gatewayId = stableId.trim().takeIf { it.isNotEmpty() } ?: return false
    val database = ChatCacheDatabase.open(this)
    try {
      runBlocking {
        database.withTransaction {
          database.dao().deleteMessages(gatewayId)
          database.dao().deleteSessions(gatewayId)
          database.outboxDao().deleteGateway(gatewayId)
        }
      }
    } finally {
      database.close()
    }
    prefs.clearGatewayCredentials(gatewayId)
    val deviceId = DeviceIdentityStore(this).loadOrCreate().deviceId
    val deviceAuthStore = DeviceAuthStore(prefs)
    deviceAuthStore.clearToken(gatewayId, deviceId, "node")
    deviceAuthStore.clearToken(gatewayId, deviceId, "operator")
    return true
  }

  override fun onCreate() {
    super.onCreate()
    if (BuildConfig.DEBUG) {
      StrictMode.setThreadPolicy(
        StrictMode.ThreadPolicy
          .Builder()
          .detectAll()
          .penaltyLog()
          .build(),
      )
      StrictMode.setVmPolicy(
        StrictMode.VmPolicy
          .Builder()
          .detectAll()
          .penaltyLog()
          .build(),
      )
    }
  }
}
