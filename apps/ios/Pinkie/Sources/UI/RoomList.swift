import OpenClawChatUI
import SwiftUI

/// The main conversation on top, the side chats under it, the archived ones folded at the bottom.
/// Only the list: whatever panel holds it gives the edges, the title and the foot.
struct RoomList: View {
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
    /// Why the list could not be read just now.
    let problem: String?
    /// Makes the chat and goes into it.
    let onCreate: @MainActor (String) async throws -> Void
    /// Deletes the conversation itself, then takes it off the list.
    let onDelete: @MainActor (String) async throws -> Void
    let onOpen: (String) -> Void

    @State private var query = ""
    @State private var adding = false
    @State private var title = ""
    @State private var folded = true
    @State private var edit: Edit?
    @State private var name = ""
    @State private var doing = Doing()
    @State private var picked = 0
    @FocusState private var typing: Bool
    @Environment(\.accessibilityReduceMotion) private var still

    private var move: Animation { self.still ? Motion.fade : Motion.travel }
    private func label(_ room: PinkieRoom) -> String { roomName(room.key, mainKey: self.mainKey, rooms: self.store.rooms, sessions: self.sessions) }

    var body: some View {
        let main = phoneMain(self.mainKey)
        VStack(alignment: .leading, spacing: Glass.Space.s) {
            self.mainSheet(selected: self.current == main) { self.onOpen(main) }
            if self.directMode {
                Text("连上电脑后可用子聊天")
                    .font(.song(14, .semibold, relativeTo: .subheadline))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .letterPaper()
                Spacer(minLength: 0)
            } else {
                self.list
            }
        }
        .foregroundStyle(Glass.ink)
        .sensoryFeedback(.selection, trigger: self.picked)
    }

    private func mainSheet(selected: Bool, action: @escaping () -> Void) -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        return Button(action: action) {
            HStack(spacing: Glass.Space.s) {
                Text("主对话")
                    .font(.song(19, .bold, relativeTo: .headline))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if selected {
                    Circle().fill(Glass.accent).frame(width: 7, height: 7).accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 14)
            .background { shape.fill(Glass.paper).lift(.raised) }
            .clipShape(shape)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.97))
        .accessibilityLabel(selected ? "主对话，正在看" : "主对话")
    }

    @ViewBuilder private var list: some View {
        let live = roomRows(self.store.rooms, archived: false, query: self.query) { self.label($0) }
        let kept = roomRows(self.store.rooms, archived: true, query: self.query) { self.label($0) }
        RuleHead(text: "子聊天")
        if !self.store.rooms.isEmpty || !self.query.isEmpty {
            SearchLine(text: self.$query, hint: "搜索", label: "搜索")
        }
        Problem(text: self.problem ?? self.doing.problem)
        ScrollView {
            LazyVStack(spacing: Glass.Space.xs) {
                ForEach(live) { self.entry($0) }
                if self.store.support == .yes { self.add }
                if !kept.isEmpty {
                    Button {
                        withAnimation(self.move) { self.folded.toggle() }
                    } label: {
                        HStack(spacing: Glass.Space.s) {
                            Text("已归档 · \(kept.count)" + (self.folded && self.query.isEmpty ? "  ›" : "  ⌄"))
                                .font(.song(14, .bold, relativeTo: .subheadline))
                                .foregroundStyle(Glass.inkSoft)
                            Rectangle().fill(Glass.gold.opacity(0.45)).frame(height: 1).accessibilityHidden(true)
                        }
                        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                        .padding(.top, Glass.Space.s)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    if !self.folded || !self.query.isEmpty {
                        ForEach(kept) { self.entry($0).opacity(0.72) }
                    }
                }
                if !self.query.isEmpty, live.isEmpty, kept.isEmpty {
                    Text("没有找到")
                        .font(.song(14, .semibold, relativeTo: .subheadline))
                        .foregroundStyle(Glass.inkSoft)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 24)
                }
            }
            .padding(.bottom, Glass.Space.l)
            .animation(self.move, value: self.store.rooms)
        }
    }

    /// A name is all it takes; the keyboard is up at once.
    @ViewBuilder private var add: some View {
        if self.adding {
            let trimmed = self.title.trimmingCharacters(in: .whitespacesAndNewlines)
            VStack(spacing: Glass.Space.m) {
                RoomField(label: "名字", text: self.$title)
                    .focused(self.$typing)
                    .submitLabel(.done)
                    .onSubmit { self.create() }
                    .onChange(of: self.title) { _, value in if value.count > roomTitleMax { self.title = String(value.prefix(roomTitleMax)) } }
                HStack(spacing: Glass.Space.s) {
                    Button { withAnimation(self.move) { self.adding = false } } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    Button { self.create() } label: { PillFace(text: "创建", busy: self.doing.busy).frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill(working: self.doing.busy))
                        .disabled(trimmed.isEmpty)
                }
                .disabled(self.doing.busy)
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 12)
            .letterPaper()
            .padding(.vertical, 6)
            .onAppear { self.typing = true }
            .transition(.opacity)
        } else {
            Button {
                self.picked += 1
                self.doing.clear()
                self.title = ""
                withAnimation(self.move) { self.adding = true }
            } label: {
                Text("＋ 新开子聊天")
                    .font(.song(15, .semibold, relativeTo: .body))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .padding(.horizontal, 14)
                    .letterPaper()
                    .contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.97))
            .padding(.top, 10)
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
        let editing = self.edit?.key == room.key
        VStack(spacing: 0) {
            self.row(name: name, selected: self.current == room.key, room: room, inSlip: editing, onLong: {
                self.picked += 1
                self.doing.clear()
                withAnimation(self.move) { self.edit = editing ? nil : .choose(room.key) }
            }) { self.onOpen(room.key) }
            if let edit = self.edit, edit.key == room.key {
                self.editor(edit, room: room, title: name)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 8)
                    .transition(self.still ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
            if !editing { StitchLine().opacity(0.65) }
        }
        .background {
            if editing {
                RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous).fill(Glass.paper).lift(.resting)
            }
        }
        .padding(.vertical, editing ? 4 : 0)
        .clipped()
    }

    private func row(name: String, selected: Bool, room: PinkieRoom? = nil, inSlip: Bool = false, onLong: (() -> Void)? = nil, action: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                Text(name)
                    .songLine(name, 16, selected || room?.unread == true ? .bold : .semibold, relativeTo: .body)
                    .foregroundStyle(Glass.ink)
                    .lineLimit(1)
                if room?.unread == true { Circle().fill(Glass.accent).frame(width: 8, height: 8) }
                Spacer(minLength: 4)
                if let room { Text(roomTime(room.updatedAt)).font(.caption2).foregroundStyle(Glass.inkSoft) }
            }
            if let room, room.stateLabel != nil || !room.last.isEmpty {
                HStack(spacing: 6) {
                    if let state = room.stateLabel {
                        HStack(spacing: 5) {
                            StateDot(room: room)
                            Text(state).font(.caption.weight(.medium)).foregroundStyle(room.failed ? Glass.danger : Glass.accent)
                        }
                        .transition(.opacity)
                    }
                    Text(room.last).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1)
                }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
        .padding(.horizontal, inSlip ? 13 : 10)
        .padding(.vertical, 10)
        .background(selected && !inSlip ? Glass.paper : .clear, in: .rect(cornerRadius: Glass.Radius.paper, style: .continuous))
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
                RoomField(label: "名字", text: self.$name)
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

/// Name written on a gold line, as on Android's NameLine.
private struct RoomField: View {
    let label: String
    @Binding var text: String

    var body: some View {
        TextField(self.label, text: self.$text)
            .font(.song(17, .bold, relativeTo: .headline))
            .foregroundStyle(Glass.ink)
            .tint(Glass.accent)
            .frame(minHeight: 40)
            .overlay(alignment: .bottom) { Rectangle().fill(Glass.gold).frame(height: 1.5) }
            .accessibilityLabel(self.label)
    }
}
