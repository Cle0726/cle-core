import OpenClawChatUI
import SwiftUI

/// The drawer lies to the left of the page: opening pushes the whole page aside, rounded and dimmed.
/// It follows the finger both ways and can be caught halfway. With less motion it only fades in over the page.
struct RoomDrawerHost<Page: View, Drawer: View>: View {
    let isOpen: Bool
    /// Whether a pull from the left edge opens it; inside a side chat that pull means going back.
    let canPull: Bool
    let onOpen: () -> Void
    let onClose: () -> Void
    @ViewBuilder let drawer: Drawer
    @ViewBuilder let page: Page
    @GestureState(resetTransaction: Transaction(animation: Motion.travel)) private var pulled: CGFloat = 0
    @State private var width: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.covered) private var covered

    var body: some View {
        let wide = min(self.width * 0.84, 340)
        let base: CGFloat = self.isOpen ? 1 : 0
        let shown = max(0, min(1, base + self.pulled / wide))
        ZStack(alignment: .leading) {
            if !self.still { self.side(wide, shown: shown) }
            self.page
                .receded(self.still ? 0 : shown, shift: wide)
                .overlay {
                    if self.isOpen {
                        // What is left of the page: a tap or a pull there brings it back.
                        Color.clear.contentShape(.rect).ignoresSafeArea()
                            .offset(x: self.still ? wide : wide * shown)
                            .onTapGesture(perform: self.onClose)
                            .gesture(self.close(wide))
                            .accessibilityLabel("关闭子聊天列表")
                            .accessibilityAddTraits(.isButton)
                            .accessibilityAction(.default, self.onClose)
                    }
                }
                .accessibilityHidden(self.isOpen)
            if self.still { self.side(wide, shown: shown) }
        }
        .overlay(alignment: .leading) {
            if !self.isOpen, self.canPull, !self.covered {
                Color.clear.frame(width: 32).contentShape(.rect).padding(.vertical, 90)
                    .gesture(self.open(wide))
                    .accessibilityHidden(true)
            }
        }
        .onGeometryChange(for: CGFloat.self) { max($0.size.width, 1) } action: { self.width = $0 }
        .animation(self.still ? Motion.fade : Motion.travel, value: self.isOpen)
        .sensoryFeedback(.impact(weight: .light), trigger: self.isOpen)
    }

    @ViewBuilder private func side(_ wide: CGFloat, shown: CGFloat) -> some View {
        if shown > 0 {
            self.drawer
                .frame(width: wide)
                .frame(maxHeight: .infinity)
                .background(Glass.base.ignoresSafeArea())
                // Comes a little slower than the page leaves, so it reads as lying underneath.
                .offset(x: self.still ? 0 : -wide * 0.3 * (1 - shown))
                .opacity(self.still ? shown : min(1, shown * 2))
                .simultaneousGesture(self.close(wide))
                .transition(self.still ? .opacity : .offset(x: -wide * 0.3).combined(with: .opacity))
        }
    }

    private func open(_ wide: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in pulled = max(0, value.translation.width) }
            .onEnded { value in
                if value.predictedEndTranslation.width > wide * 0.5 { self.onOpen() }
            }
    }

    private func close(_ wide: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 16, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in
                if abs(value.translation.width) > abs(value.translation.height) { pulled = min(0, value.translation.width) }
            }
            .onEnded { value in
                if value.predictedEndTranslation.width < -wide * 0.4 { self.onClose() }
            }
    }
}

/// The main conversation on top, the side chats under it, the archived ones folded at the bottom.
struct RoomDrawer<Footer: View>: View {
    private enum Edit: Equatable {
        case choose(String), rename(String), delete(String)
        var key: String {
            switch self {
            case let .choose(key), let .rename(key), let .delete(key): key
            }
        }
    }

    let store: PinkieRooms
    let directMode: Bool
    let mainKey: String
    let current: String
    let sessions: [OpenClawChatSessionEntry]
    /// Makes the chat and goes into it.
    let onCreate: @MainActor (String) async throws -> Void
    /// Deletes the conversation itself, then takes it off the list.
    let onDelete: @MainActor (String) async throws -> Void
    let onOpen: (String) -> Void
    @ViewBuilder let footer: Footer

    @State private var query = ""
    @State private var adding = false
    @State private var title = ""
    @State private var folded = true
    @State private var edit: Edit?
    @State private var name = ""
    @State private var problem: String?
    @State private var doing = Doing()
    @State private var picked = 0
    @FocusState private var typing: Bool
    @Environment(\.accessibilityReduceMotion) private var still

    private var move: Animation { self.still ? Motion.fade : Motion.travel }
    private func label(_ room: PinkieRoom) -> String { roomName(room.key, mainKey: self.mainKey, rooms: self.store.rooms, sessions: self.sessions) }

    var body: some View {
        let main = phoneMain(self.mainKey)
        VStack(alignment: .leading, spacing: 4) {
            Text("Pinkie").font(.title2.weight(.semibold)).padding(.leading, 8).padding(.bottom, 6)
            self.row(name: "主对话", selected: self.current == main) { self.onOpen(main) }
            if self.directMode {
                Text("连上电脑后可用子聊天").font(.subheadline).foregroundStyle(Glass.inkSoft).padding(.horizontal, 12).padding(.vertical, 10)
                Spacer(minLength: 0)
            } else {
                self.list
            }
            self.footer
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .foregroundStyle(Glass.ink)
        .sensoryFeedback(.selection, trigger: self.picked)
        .task(id: self.directMode) {
            while !self.directMode, !Task.isCancelled {
                do {
                    try await self.store.refresh()
                    self.problem = nil
                } catch is CancellationError {
                } catch {
                    self.problem = (error as? PinkieProblem)?.text ?? "电脑没有连上。"
                }
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    @ViewBuilder private var list: some View {
        let live = roomRows(self.store.rooms, archived: false, query: self.query) { self.label($0) }
        let kept = roomRows(self.store.rooms, archived: true, query: self.query) { self.label($0) }
        if !self.store.rooms.isEmpty || !self.query.isEmpty { Field(label: "搜索", text: self.$query).padding(.top, 4) }
        Problem(text: self.problem ?? self.doing.problem)
        ScrollView {
            LazyVStack(spacing: 2) {
                ForEach(live) { self.entry($0) }
                if self.store.support == .yes { self.add }
                if !kept.isEmpty {
                    Button {
                        withAnimation(self.move) { self.folded.toggle() }
                    } label: {
                        Text("已归档 · \(kept.count)" + (self.folded && self.query.isEmpty ? "  ›" : "  ⌄"))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.horizontal, 14)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    if !self.folded || !self.query.isEmpty { ForEach(kept) { self.entry($0) } }
                }
                if !self.query.isEmpty, live.isEmpty, kept.isEmpty { Text("没有找到").foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, alignment: .leading).padding(14) }
            }
            .animation(self.move, value: self.store.rooms)
        }
    }

    /// A name is all it takes; the keyboard is up at once.
    @ViewBuilder private var add: some View {
        if self.adding {
            let trimmed = self.title.trimmingCharacters(in: .whitespacesAndNewlines)
            VStack(spacing: 8) {
                Field(label: "名字", text: self.$title)
                    .focused(self.$typing)
                    .submitLabel(.done)
                    .onSubmit { self.create() }
                    .onChange(of: self.title) { _, value in if value.count > roomTitleMax { self.title = String(value.prefix(roomTitleMax)) } }
                HStack(spacing: 8) {
                    Button { withAnimation(self.move) { self.adding = false } } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    Button { self.create() } label: { PillFace(text: "创建", busy: self.doing.busy).frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill(working: self.doing.busy))
                        .disabled(trimmed.isEmpty)
                }
                .disabled(self.doing.busy)
            }
            .padding(.vertical, 8)
            .onAppear { self.typing = true }
            .transition(.opacity)
        } else {
            Button {
                self.picked += 1
                self.doing.clear()
                self.title = ""
                withAnimation(self.move) { self.adding = true }
            } label: {
                Text("＋ 新开子聊天").frame(maxWidth: .infinity, minHeight: 50, alignment: .leading).padding(.horizontal, 14).contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.97))
            .transition(.opacity)
        }
    }

    private func create() {
        let name = self.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        self.doing.run {
            try await self.onCreate(name)
            self.adding = false
        }
    }

    @ViewBuilder private func entry(_ room: PinkieRoom) -> some View {
        let name = self.label(room)
        VStack(spacing: 0) {
            self.row(name: name, selected: self.current == room.key, room: room, onLong: {
                self.picked += 1
                self.doing.clear()
                withAnimation(self.move) { self.edit = self.edit?.key == room.key ? nil : .choose(room.key) }
            }) { self.onOpen(room.key) }
            if let edit = self.edit, edit.key == room.key {
                self.editor(edit, room: room, title: name)
                    .padding(.vertical, 6)
                    .transition(self.still ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
        }
        .clipped()
    }

    private func row(name: String, selected: Bool, room: PinkieRoom? = nil, onLong: (() -> Void)? = nil, action: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(name).fontWeight(selected || room?.unread == true ? .semibold : .regular).lineLimit(1)
                if room?.unread == true { Circle().fill(Glass.accent).frame(width: 8, height: 8) }
                Spacer(minLength: 4)
                if let room { Text(roomTime(room.updatedAt)).font(.caption2).foregroundStyle(Glass.inkSoft) }
            }
            if let room, room.stateLabel != nil || !room.last.isEmpty {
                HStack(spacing: 6) {
                    if let state = room.stateLabel {
                        HStack(spacing: 5) {
                            StateDot(room: room)
                            Text(state).font(.caption.weight(.medium)).foregroundStyle(room.failed ? Glass.danger : Glass.ink)
                        }
                        .transition(.opacity)
                    }
                    Text(room.last).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(selected ? Glass.picked : .clear, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
        .contentShape(.rect)
        .onTapGesture(perform: action)
        .onLongPressGesture { onLong?() }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, action)
        .accessibilityAction(named: "改名、归档或删除") { onLong?() }
        .accessibilityValue(room?.unread == true ? "有新回答" : "")
    }

    @ViewBuilder private func editor(_ edit: Edit, room: PinkieRoom, title: String) -> some View {
        switch edit {
        case .choose:
            HStack(spacing: 8) {
                Button {
                    self.name = String(title.prefix(roomTitleMax))
                    withAnimation(self.move) { self.edit = .rename(room.key) }
                } label: { Text("改名").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                Button {
                    self.picked += 1
                    self.finish { if room.archived { try await self.store.restore(room.key) } else { try await self.store.archive(room.key) } }
                } label: { Text(room.archived ? "恢复" : "归档").frame(maxWidth: .infinity) }.buttonStyle(QuietPill(working: self.doing.busy))
                Button { withAnimation(self.move) { self.edit = .delete(room.key) } } label: { Text("删除").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            }
            .disabled(self.doing.busy)
        case .rename:
            let next = self.name.trimmingCharacters(in: .whitespacesAndNewlines)
            VStack(spacing: 8) {
                Field(label: "名字", text: self.$name)
                    .focused(self.$typing)
                    .onAppear { self.typing = true }
                    .onChange(of: self.name) { _, value in if value.count > roomTitleMax { self.name = String(value.prefix(roomTitleMax)) } }
                HStack(spacing: 8) {
                    Button { withAnimation(self.move) { self.edit = nil } } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    Button { self.finish { try await self.store.rename(room.key, to: next) } } label: { PillFace(text: "保存", busy: self.doing.busy).frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill(working: self.doing.busy))
                        .disabled(next.isEmpty || next == title)
                }
                .disabled(self.doing.busy)
            }
        case .delete:
            VStack(alignment: .leading, spacing: 8) {
                Text("删除后找不回来，确定删除吗？").font(.subheadline)
                HStack(spacing: 8) {
                    Button { withAnimation(self.move) { self.edit = nil } } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    Button {
                        self.picked += 1
                        self.finish { try await self.onDelete(room.key) }
                    } label: { PillFace(text: "删除", busy: self.doing.busy).frame(maxWidth: .infinity) }.buttonStyle(MainPill(working: self.doing.busy))
                }
                .disabled(self.doing.busy)
            }
        }
    }

    private func finish(_ work: @escaping @MainActor () async throws -> Void) {
        self.doing.run {
            try await work()
            self.edit = nil
        }
    }
}

/// Breathes while the chat is at work; still otherwise.
private struct StateDot: View {
    let room: PinkieRoom
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var dim = false

    var body: some View {
        Circle()
            .fill(self.room.failed ? Glass.danger : (self.room.waiting ? Glass.accent : Glass.good))
            .frame(width: 7, height: 7)
            .opacity(self.dim ? 0.3 : 1)
            .task(id: self.room.working && !self.still) {
                self.dim = false
                if self.room.working, !self.still {
                    withAnimation(.easeInOut(duration: 0.8).repeatForever()) { self.dim = true }
                }
            }
    }
}
