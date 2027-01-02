import Foundation
import Observation
import OpenClawChatUI
import OpenClawKit
import OpenClawProtocol
import UIKit

struct DispatchedComputerTask: Equatable, Identifiable, Sendable {
    var id: UUID
    var title: String
    var startedAt: Date
    var status: String
}

/// Signed in, connected to one computer, talking to Pinkie on it.
@MainActor
@Observable
final class PinkieModel {
    enum Connection { case off, connecting, on }

    private(set) var session: PinkieSession?
    private(set) var computers: [PinkieDevice]?
    /// Nil until the service says; the menu, the plans page and the notice read the same answer.
    private(set) var membership: PinkieMembership?
    /// Why there are no tiers to show: the account was not made with an invitation.
    private(set) var uninvited: String?
    /// The computer in use; kept so the next launch goes straight back to it.
    private(set) var computerId: String?
    private(set) var connection = Connection.off
    private(set) var chat: OpenClawChatViewModel?
    private(set) var activeComputerTask: DispatchedComputerTask?
    @ObservationIgnored private var receiptCheck: Task<Void, Never>?
    @ObservationIgnored private var worker: PhoneWorker?
    private(set) var taskPlan: PinkieWorkPlanStore?
    private(set) var mainKey = "agent:main:main"
    let cards: PinkieCards
    let chats: PinkieChats
    /// The side chats of the connected computer.
    let rooms: PinkieRooms
    let front = RoomFront()
    let memory: PinkieMemory
    let plan: PinkieWorkPlanStore
    let live: PinkieLive
    let workbench: PocketWorkClient
    let directChat: PinkieDirectChat
    let todos = PhoneTodos()
    let memories = LocalMemory()
    let briefing = PhoneBriefing()
    @ObservationIgnored weak var timetable: TimetableStore?
    @ObservationIgnored private let localRequest: PinkieRequest
    @ObservationIgnored private var localSync: Task<Void, Never>?
    @ObservationIgnored private var directory: URL?

    @ObservationIgnored private let api: PinkieAccountAPI
    /// Making an account and asking for a new password need no sign-in.
    var accounts: PinkieAccountAPI { self.api }
    @ObservationIgnored private let vault: PinkieVault
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let gateway: GatewayNodeSession
    @ObservationIgnored private let e2eSession: WebSocketSessionBox
    @ObservationIgnored private var link: Task<Void, Never>?

    private static let computerKey = "pinkie.computer"
    private static let cursorKey = "pinkie.events.after"

    init(api: PinkieAccountAPI = .init(), vault: PinkieVault = .init(), defaults: UserDefaults = .standard) {
        self.api = api
        self.vault = vault
        self.defaults = defaults
        self.e2eSession = WebSocketSessionBox(session: PinkieE2EWebSocketSession(vault: vault))
        let gateway = GatewayNodeSession()
        self.gateway = gateway
        let request: PinkieRequest = { method, params, timeout in
            do {
                return try await gateway.request(method: method, paramsJSON: params, timeoutSeconds: timeout)
            } catch let error as GatewayResponseError {
                throw PinkieProblem(text: error.message, code: error.code)
            } catch let error as URLError where method == "pinkie.phone.chunk" {
                try Task.checkCancellation()
                throw error
            } catch {
                try Task.checkCancellation()
                throw PinkieProblem(text: "电脑没有连上，请稍后再试。")
            }
        }
        self.localRequest = request
        self.cards = PinkieCards(request: request)
        self.chats = PinkieChats(request: request)
        self.rooms = PinkieRooms(request: request)
        self.memory = PinkieMemory(request: request)
        self.plan = PinkieWorkPlanStore(request: request)
        self.workbench = PocketWorkClient(request: request)
        self.live = PinkieLive(request: request)
        self.directChat = PinkieDirectChat()
        self.session = vault.load()
        self.computerId = self.session == nil ? nil : defaults.string(forKey: Self.computerKey)
        self.directChat.setTransport { [weak self] turns, onDelta in
            guard let self else { throw PinkieProblem.signInFirst }
            return try await self.chatStream(turns, onDelta: onDelta)
        }
        self.directChat.setComputerBridge(
            availability: { [weak self] in self?.directComputer ?? .offline },
            onDispatch: { [weak self] task in self?.dispatchComputerTask(task) ?? false }
        )
        self.cards.todos = self.todos
        self.directChat.todos = self.todos
        self.directChat.memories = self.memories
        self.briefing.todos = self.todos
        self.briefing.memories = self.memories
        self.cards.localBriefing = self.briefing
        self.briefing.onChange = { [weak self] in self?.cards.localStatus($0) }
        self.todos.onChange = { [weak self] in
            TodoNotifications.schedule($0)
            self?.briefing.schedule()
        }
        self.bindLocal()
        if let session, let computerId { self.keepConnected(session, computerId) }
    }

    private func bindLocal() {
        let next = self.session.map { PhoneLocal.directory($0.username, self.computerId, defaults: self.defaults) }
        let old = self.directory
        self.directory = next
        self.todos.bind(next)
        self.memories.bind(next)
        self.briefing.bind(next)
        if old != next { TodoNotifications.schedule(self.todos.items, switched: old != nil) }
        if let username = self.session?.username {
            self.directChat.bind(username: username)
        } else {
            self.directChat.clear()
        }
    }

    private var directComputer: DirectComputer {
        guard self.connection == .on, let chat = self.chat, chat.healthOK else { return .offline }
        return self.activeComputerTask == nil ? .ready : .busy
    }

    @discardableResult
    func dispatchComputerTask(_ task: ComputerTaskRequest, resume: DshTicket? = nil) -> Bool {
        guard self.activeComputerTask == nil, self.connection == .on,
              let chat = self.chat, resume != nil || self.directComputer == .ready else { return false }
        let computer = self.computerId
        let request = self.localRequest
        let checked: PinkieRequest = { [weak self] method, params, timeout in
            try Task.checkCancellation()
            let connected = await MainActor.run { [weak self] in
                self?.computerId == computer && self?.connection == .on
            }
            guard connected else { throw CancellationError() }
            return try await request(method, params, timeout)
        }
        let child = PhoneWorker(parent: chat.sessionKey, request: checked)
        let document: DshJob?
        if resume != nil || task.engine != nil {
            guard let computer, !computer.isEmpty else { return false }
            if let resume {
                guard self.directChat.pendingDsh(computer) == resume else { return false }
                document = DshJob(ticket: resume, resume: true)
            } else {
                let ticket = DshTicket(id: child.id.uuidString.lowercased(), host: computer, title: task.title)
                guard self.directChat.reserveDsh(ticket) else { return false }
                document = DshJob(ticket: ticket, resume: false)
            }
        } else {
            document = nil
        }
        let started = Date()
        let plans = PinkieWorkPlanStore(request: checked)
        plans.beginDirectTask(sessionKey: child.key, id: child.id.uuidString, startedAt: Int64(started.timeIntervalSince1970 * 1000))
        self.taskPlan = plans
        self.worker = child
        self.activeComputerTask = DispatchedComputerTask(id: child.id, title: task.title, startedAt: started, status: "正在派发")
        self.receiptCheck = Task { @MainActor [weak self] in
            let receipt: WorkReceipt?
            if let document {
                receipt = try? await document.run(child: child, task: task, request: checked) { [weak self] status in
                    guard self?.worker === child else { return }
                    self?.activeComputerTask?.status = status
                }
            } else {
                receipt = try? await child.run(task.prompt) { [weak self] status in
                    guard self?.worker === child else { return }
                    self?.activeComputerTask?.status = status
                    if !child.stopping && (status == "电脑处理中" || status == "正在收取结果") {
                        await plans.refresh(sessionKey: child.key)
                    }
                }
            }
            guard let self, self.worker === child else { return }
            self.worker = nil
            self.activeComputerTask = nil
            self.receiptCheck = nil
            guard self.computerId == computer, let receipt, !Task.isCancelled else { return }
            if let document {
                if self.directChat.receiveDsh(document.ticket, receipt), receipt.archived {
                    await document.acknowledge(checked)
                }
                return
            }
            self.directChat.appendComputerResult(
                title: task.title, text: receipt.text, runKey: "\(child.id.uuidString):worker", result: receipt.result
            )
        }
        return true
    }

    func stopComputerTask() {
        self.worker?.stop()
        self.activeComputerTask?.status = "正在请求停止"
    }

    func detachComputerTask() {
        self.receiptCheck?.cancel()
        self.receiptCheck = nil
        self.activeComputerTask = nil
        self.worker = nil
        self.taskPlan = nil
    }

    private func startLocalSync() {
        self.localSync?.cancel()
        guard self.connection == .on, let computer = self.computerId else { return }
        self.localSync = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.connection == .on, self.computerId == computer else { return }
                if let table = self.timetable?.timetable {
                    try? await self.cards.syncTimetable(table)
                }
                try? await self.briefing.sync(self.localRequest)
                await self.todos.sync(self.localRequest)
                try? await self.memories.sync(self.localRequest)
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    // MARK: Account

    func signIn(username: String, password: String) async throws {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        let next = try await self.api.signIn(username: username, password: password, deviceName: UIDevice.current.name, version: version)
        self.vault.save(next)
        self.memory.clear()
        self.membership = nil
        self.uninvited = nil
        self.session = next
        self.bindLocal()
    }

    func syncProfile(_ changes: DesktopProfile? = nil) async throws {
        let api = self.api
        try await self.memory.syncCloudProfile(
            changes,
            connected: self.connection == .on,
            fetchCloud: { [weak self] in
                guard let self else { throw PinkieProblem.signInFirst }
                return try await self.signedIn { try await api.profile($0) }
            },
            saveCloud: { [weak self] draft in
                guard let self else { throw PinkieProblem.signInFirst }
                return try await self.signedIn { try await api.saveProfile($0, draft) }
            }
        )
    }

    func signOut() async {
        let old = self.session
        await self.forget()
        if let old { await self.api.signOut(old) }
    }

    private var membershipVersion = 0

    func refreshMembership() async {
        if let session = self.session {
            Task { _ = await self.api.discoverUpstreamModels(session) }
        }
        try? await self.keepMembership(refresh: true) { try await self.api.membership($0) }
    }

    @discardableResult
    func ackGift(_ id: String, dismiss: Bool = false) async throws -> Bool {
        let owner = self.session
        let receipt = try await self.signedIn { try await self.api.ackGift($0, id: id, dismiss: dismiss) }
        guard self.session == owner, receipt.id == id, var member = self.membership,
              var gifts = member.gifts, let i = gifts.firstIndex(where: { $0.id == id }) else { return false }
        self.membershipVersion += 1
        gifts[i].seenAt = receipt.seenAt
        if let dismissedAt = receipt.dismissedAt { gifts[i].dismissedAt = dismissedAt }
        member.gifts = gifts
        self.membership = member
        return receipt.first != false
    }

    func useGift(_ id: String) async throws {
        try await self.keepMembership { try await self.api.useGift($0, id: id) }
    }

    func previewCode(_ code: String) async throws -> PinkieCodePreview? {
        try await self.signedIn { try await self.api.previewCode($0, code: code) }
    }

    func redeem(_ code: String) async throws { try await self.keepMembership { try await self.api.redeem($0, code: code) } }

    private func keepMembership(refresh: Bool = false, _ ask: (PinkieSession) async throws -> PinkieMembership) async throws {
        let before = self.session
        let version = self.membershipVersion
        do {
            let next = try await self.signedIn(ask)
            // An answer for an account that has since signed out belongs to nobody.
            if self.session == before, !refresh || version == self.membershipVersion {
                if !refresh { self.membershipVersion += 1 }
                self.membership = next
                self.uninvited = nil
            }
        } catch let problem as PinkieProblem where problem.code == "NEED_INVITE" {
            if self.session == before {
                self.membership = nil
                self.uninvited = problem.text
            }
            throw problem
        }
    }

    /// One question to the model that comes with the account, without the computer.
    func ask(_ system: String, _ user: String) async throws -> String { try await self.signedIn { try await self.api.ask($0, system: system, user: user) } }

    /// Multi-turn streaming chat with the official phone model, without requiring a computer.
    func chatStream(_ messages: [DirectChatTurn], onDelta: @Sendable (String) async -> Void) async throws -> String {
        try await self.signedIn { try await self.api.chatStream($0, messages: messages, onDelta: onDelta) }
    }

    /// Quietly connects when exactly one computer is already online after sign-in, without blocking phone use.
    func autoConnectIfSingleOnline() async {
        guard self.session != nil, self.computerId == nil else { return }
        try? await self.refreshComputers()
        let online = (self.computers ?? []).filter { $0.online == true }
        if online.count == 1 {
            try? await self.connect(online[0])
        }
    }

    func refreshComputers() async throws { self.computers = try await self.signedIn { try await self.api.computers($0) } }

    /// Reminders not seen on this phone yet. The first call after signing in only sets the starting point.
    func newEvents() async throws -> [PinkieEvent] {
        let stored = self.defaults.object(forKey: Self.cursorKey) as? Int
        let events = try await self.signedIn { try await self.api.events($0, after: Int64(stored ?? 0)) }
        self.defaults.set(events.last.map { Int($0.seq) } ?? stored ?? 0, forKey: Self.cursorKey)
        let delivered = await TodoNotifications.delivered()
        let unseen = events.filter { self.briefing.accept($0, computer: self.computerId, delivered: delivered) }
        return stored == nil ? [] : unseen
    }

    /// What happens while the app is on screen is in the conversations already, so it needs no reminder.
    /// The first look after signing in only sets the starting point; doing that here keeps the first look
    /// from the background from dropping what arrived in between.
    func markEventsSeen() async { _ = try? await self.newEvents() }

    private func signedIn<T: Sendable>(_ work: (PinkieSession) async throws -> T) async throws -> T {
        guard let session else { throw PinkieProblem.signInFirst }
        do {
            return try await work(session)
        } catch let problem as PinkieProblem where problem.signedOut && self.session == session {
            // The phone was removed elsewhere: its credentials are dead, so go back to signing in.
            await self.forget()
            throw problem
        }
    }

    private func forget() async {
        self.link?.cancel()
        self.link = nil
        if let computerId { self.vault.saveHostPin(computerId, idPk: nil) }
        _ = ShareInbox()?.take()
        self.vault.save(nil)
        self.defaults.removeObject(forKey: Self.computerKey)
        self.defaults.removeObject(forKey: Self.cursorKey)
        DeviceAuthStore.clearAll()
        self.session = nil
        self.membership = nil
        self.uninvited = nil
        self.computers = nil
        self.computerId = nil
        self.bindLocal()
        self.lost(.off)
        self.memory.clear()
        self.chat = nil
        await self.gateway.disconnect()
    }

    // MARK: Computer

    static func isIdentityMismatch(_ error: Error) -> Bool {
        if let e2e = error as? PinkieE2EError, e2e == .identityMismatch { return true }
        if let problem = error as? PinkieProblem, problem.code == PinkieProblem.hostIdentityChanged.code { return true }
        let ns = error as NSError
        if let underlying = ns.userInfo[NSUnderlyingErrorKey] as? Error, Self.isIdentityMismatch(underlying) { return true }
        return ns.localizedDescription.contains("identityMismatch")
    }

    static func classifyConnectError(_ error: Error) -> PinkieProblem {
        if Self.isIdentityMismatch(error) { return .hostIdentityChanged }
        if let problem = error as? PinkieProblem { return problem }
        return .offline
    }

    static func shouldRefreshAccess(hasAccess: Bool, failures: Int, error: Error) -> Bool {
        if Self.isIdentityMismatch(error) { return false }
        if !hasAccess { return true }
        if error is GatewayConnectAuthError { return true }
        return failures >= 2
    }

    /// Explicitly clears the pinned E2E host key and stored device token for one computer when the user
    /// confirms re-trusting a reinstalled computer. Never called automatically.
    func resetHostTrust(_ computerId: String) {
        self.vault.saveHostPin(computerId, idPk: nil)
        let device = DeviceIdentityStore.loadOrCreate(profile: .primary)
        DeviceAuthStore.clearToken(deviceId: device.deviceId, role: "operator", gatewayID: self.gatewayID(computerId))
    }

    /// Connects to one of the user's computers. The first time, or when the kept access no longer works
    /// (the computer was reinstalled), fresh access is fetched from the computer itself.
    func connect(_ computer: PinkieDevice) async throws {
        guard let session else { throw PinkieProblem.signInFirst }
        guard computer.online != false else { throw PinkieProblem.offline }
        self.link?.cancel()
        self.link = nil
        self.lost(.connecting)
        if computer.id != self.computerId {
            self.chat = nil
            self.mainKey = "agent:main:main"
        }
        await self.gateway.disconnect()
        do {
            if !self.hasAccess(computer.id) { try await self.fetchAccess(session, computer.id) }
            do {
                try await self.open(session, computer.id)
            } catch {
                try Task.checkCancellation()
                if Self.isIdentityMismatch(error) { throw PinkieProblem.hostIdentityChanged }
                // Never drop the remembered identity key here: a failed connection must not make the phone
                // trust a new key. A reinstalled computer gets a new id, or explicit user re-trust.
                await self.gateway.disconnect()
                try await self.fetchAccess(session, computer.id)
                try await self.open(session, computer.id)
            }
        } catch {
            self.lost(.off)
            await self.gateway.disconnect()
            throw Self.classifyConnectError(error)
        }
        self.computerId = computer.id
        self.bindLocal()
        self.startLocalSync()
        self.defaults.set(computer.id, forKey: Self.computerKey)
        self.keepConnected(session, computer.id)
    }

    /// iOS drops sockets while the app sleeps; coming back should not wait for a timeout to notice.
    func wake() {
        self.briefing.schedule()
        TodoNotifications.schedule(self.todos.items)
        guard let session, let computerId, self.connection != .connecting else { return }
        self.keepConnected(session, computerId)
        self.chat?.resumeFromForeground()
    }

    private func keepConnected(_ session: PinkieSession, _ computer: String) {
        self.link?.cancel()
        self.link = Task { [weak self] in
            var wait = 1.0
            var failures = 0
            while !Task.isCancelled {
                guard let self else { return }
                do {
                    if !self.hasAccess(computer) {
                        try await self.fetchAccess(session, computer)
                    }
                    // Returns at once while the socket is healthy.
                    try await self.open(session, computer)
                    wait = 1
                    failures = 0
                    try await Task.sleep(for: .seconds(2))
                } catch {
                    if Task.isCancelled { return }
                    failures += 1
                    self.lost(.connecting)
                    if Self.isIdentityMismatch(error) {
                        await self.gateway.disconnect()
                        try? await Task.sleep(for: .seconds(15))
                        continue
                    }
                    if Self.shouldRefreshAccess(hasAccess: self.hasAccess(computer), failures: failures, error: error) {
                        await self.gateway.disconnect()
                        if (try? await self.fetchAccess(session, computer)) != nil {
                            failures = 0
                            wait = 1
                            continue
                        }
                    }
                    try? await Task.sleep(for: .seconds(wait))
                    wait = min(8, wait * 1.7)
                }
            }
        }
    }

    private func gatewayID(_ computer: String) -> String { "linked|\(computer)" }

    private func hasAccess(_ computer: String) -> Bool {
        let device = DeviceIdentityStore.loadOrCreate(profile: .primary)
        return DeviceAuthStore.loadToken(deviceId: device.deviceId, role: "operator", gatewayID: self.gatewayID(computer)) != nil
    }

    private func options(_ computer: String, role: String, scopes: [String], stored: Bool) -> GatewayConnectOptions {
        GatewayConnectOptions(
            role: role, scopes: scopes, caps: [], commands: [], permissions: [:],
            clientId: "openclaw-ios", clientMode: role == "node" ? "node" : "ui", clientDisplayName: UIDevice.current.name,
            allowStoredDeviceAuth: stored, deviceAuthGatewayID: self.gatewayID(computer))
    }

    /// Trades the one-time access for this phone's own lasting access to that computer.
    private func fetchAccess(_ session: PinkieSession, _ computer: String) async throws {
        let vault = self.vault
        let token = try await self.signedIn {
            try await self.api.join($0, computer: computer, pinnedIdPk: vault.loadHostPin(computer)) { idPk in
                vault.saveHostPin(computer, idPk: idPk)
            }
        }
        let headers = PinkieAccountAPI.headers(session, computer: computer)
        let once = GatewayNodeSession()
        do {
            try await once.connect(
                url: self.api.socketURL, token: nil, bootstrapToken: token, password: nil,
                connectOptions: self.options(computer, role: "node", scopes: [], stored: false), sessionBox: self.e2eSession,
                extraHeadersProvider: { headers }, onConnected: {}, onDisconnected: { _ in },
                onInvoke: { BridgeInvokeResponse(id: $0.id, ok: false, error: OpenClawNodeError(code: .invalidRequest, message: "not supported")) })
        } catch {
            await once.disconnect()
            throw error
        }
        let roles = await once.currentIssuedDeviceAuthRoles()
        await once.disconnect()
        guard roles.contains("operator") else { throw PinkieProblem.offline }
    }

    private func open(_ session: PinkieSession, _ computer: String) async throws {
        let headers = PinkieAccountAPI.headers(session, computer: computer)
        try await self.gateway.connect(
            url: self.api.socketURL, token: nil, bootstrapToken: nil, password: nil,
            connectOptions: self.options(computer, role: "operator", scopes: ["operator.read", "operator.write", "operator.approvals", "operator.talk.secrets"], stored: true),
            sessionBox: self.e2eSession, extraHeadersProvider: { headers }, onConnected: {},
            onDisconnected: { [weak self] _ in await self?.dropped(computer) },
            onInvoke: { BridgeInvokeResponse(id: $0.id, ok: false, error: OpenClawNodeError(code: .invalidRequest, message: "not supported")) })
        try Task.checkCancellation()
        if self.connection != .on {
            await self.arrived()
            if self.computerId == computer { self.startLocalSync() }
        }
    }

    private func arrived() async {
        if let data = try? await self.gateway.request(method: "agents.list", paramsJSON: "{}", timeoutSeconds: 15), let agents = try? JSONDecoder().decode(AgentsListResult.self, from: data) {
            self.mainKey = "agent:\(agents.defaultid):\(agents.mainkey)"
        }
        guard !Task.isCancelled else { return }
        self.connection = .on
        self.briefing.connection(true)
        if let chat {
            chat.refresh()
        } else {
            let chat = OpenClawChatViewModel(sessionKey: phoneMain(self.mainKey), transport: IOSGatewayChatTransport(gateway: self.gateway, sendsThinkingLevel: false), keepsUnsentDraft: true)
            self.chat = chat
            chat.load()
        }
        self.recoverDshReceipt()
    }

    /// A background timeout can leave a ticket even when the socket never disconnected.
    func recoverDshReceipt() {
        guard self.connection == .on, self.activeComputerTask == nil,
              let computer = self.computerId, let ticket = self.directChat.pendingDsh(computer) else { return }
        self.dispatchComputerTask(ComputerTaskRequest(title: ticket.title, prompt: ""), resume: ticket)
    }

    private func dropped(_ computer: String) {
        guard self.connection == .on, computer == self.computerId else { return }
        self.lost(.connecting)
    }

    private func lost(_ next: Connection) {
        self.localSync?.cancel()
        self.briefing.connection(false)
        self.connection = next
        if next != .on, let task = self.activeComputerTask {
            self.detachComputerTask()
            self.directChat.appendComputerResult(
                title: task.title,
                text: "电脑连接断开了，任务暂未拿到结果，等电脑重新连上后再试。",
                runKey: "\(task.id.uuidString):offline",
                result: .offline
            )
        }
        self.cards.clear()
        self.memory.clearComputer()
        self.taskPlan = nil
        self.plan.clear()
        self.live.clear()
    }

    // MARK: Chats

    func startNewChat() {
        self.openRoom(phoneMain(self.mainKey) + "-" + UUID().uuidString.lowercased())
    }

    func renameChat(_ key: String, to name: String) async throws {
        try await self.chats.rename(key, to: name)
        self.chat?.refreshSessions()
    }

    func deleteChat(_ key: String) async throws {
        try await self.chats.delete(key)
        guard let chat else { return }
        if chat.sessionKey == key {
            // Pictures still being written belong to the deleted chat, and would hold the page on it.
            chat.attachments = []
            chat.switchSession(to: phoneMain(self.mainKey))
        }
        chat.refreshSessions()
    }
}

/// Chats the user started or can continue; machine-made ones stay out of the way.
func visibleSessions(_ sessions: [OpenClawChatSessionEntry], mainKey: String) -> [OpenClawChatSessionEntry] {
    let hidden = [":subagent:", ":cron:", ":heartbeat", ":acp:", ":internal-session-effects"]
    return sessions
        .filter { entry in !entry.isArchived && !hidden.contains { "\(entry.key):".contains($0) } && entry.key.hasPrefix("agent:") }
        .sorted { a, b in
            if (a.key == mainKey) != (b.key == mainKey) { return a.key == mainKey }
            if a.isPinned != b.isPinned { return a.isPinned }
            return (a.updatedAt ?? 0) > (b.updatedAt ?? 0)
        }
}

/// The chats whose shown name contains the words; `found` is what the computer adds to the rows already here.
func searchSessions(_ known: [OpenClawChatSessionEntry], found: [OpenClawChatSessionEntry], query: String, mainKey: String) -> [OpenClawChatSessionEntry] {
    let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty else { return visibleSessions(known, mainKey: mainKey) }
    let here = Set(known.map(\.key))
    // The computer also matches keys and model names, which nobody sees on the rows.
    return visibleSessions(known + found.filter { !here.contains($0.key) }, mainKey: mainKey)
        .filter { sessionTitle($0.key, mainKey: mainKey, sessions: [$0]).localizedCaseInsensitiveContains(words) }
}

/// The computer keeps every main conversation.
func canDeleteSession(_ key: String, mainKey: String) -> Bool { key != mainKey && !key.hasSuffix(":pinkie-phone") && key != "global" && !":\(key)".hasSuffix(":main") }

func sessionTitle(_ key: String, mainKey: String, sessions: [OpenClawChatSessionEntry]) -> String {
    let entry = sessions.first { $0.key == key }
    if let name = [entry?.displayName, entry?.label].compactMap({ $0 }).first(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty && !$0.hasPrefix("agent:") }) { return name }
    return key == mainKey ? "Pinkie" : "新对话"
}

func phoneMain(_ main: String) -> String {
    let agent = main.split(separator: ":").dropFirst().first.map(String.init) ?? "main"
    return "agent:\(agent):pinkie-phone"
}

func phoneChat(_ key: String) -> Bool {
    key.range(of: "^agent:[a-z0-9_-]+:pinkie-phone(?:-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?$", options: [.regularExpression, .caseInsensitive]) != nil
}

func chatScope(_ key: String) -> String { phoneChat(key) ? "手机记忆" : "电脑记忆" }
