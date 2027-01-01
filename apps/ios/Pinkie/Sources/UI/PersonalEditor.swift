import PhotosUI
import SwiftUI
import UIKit

struct ProfilePreset: Identifiable, Equatable, Sendable {
    let id: String
    let label: String
    let symbol: String
}

let profilePresets: [ProfilePreset] = [
    .init(id: "pinkie", label: "派对气球", symbol: "balloon.2.fill"),
    .init(id: "star", label: "星辰封蜡", symbol: "star.fill"),
    .init(id: "cupcake", label: "纸杯蛋糕", symbol: "birthday.cake.fill"),
    .init(id: "cat", label: "黑猫守花", symbol: "cat.fill"),
    .init(id: "leaf", label: "松雨枝叶", symbol: "leaf.fill"),
    .init(id: "wave", label: "海风浪花", symbol: "water.waves"),
    .init(id: "ribbon", label: "丝带蝴蝶结", symbol: "gift.fill"),
    .init(id: "spark", label: "灵感星芒", symbol: "sparkles"),
]

struct ProfileAccent: Identifiable, Equatable, Sendable {
    let id: String
    let label: String
    let hex: String
}

let profileAccents: [ProfileAccent] = [
    .init(id: "rose", label: "玫瑰封蜡", hex: "#822744"),
    .init(id: "sakura", label: "丝带柔粉", hex: "#c95484"),
    .init(id: "cobalt", label: "晴空钴蓝", hex: "#2f4bb0"),
    .init(id: "sage", label: "松雨青绿", hex: "#2f6f55"),
    .init(id: "amber", label: "暖纸琥珀", hex: "#a66321"),
    .init(id: "plum", label: "暮色鸢尾", hex: "#6b4596"),
]

func profileAccentHex(_ value: String?) -> String? {
    let clean = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if let match = profileAccents.first(where: { $0.id == clean }) { return match.hex }
    if clean.range(of: "^#[0-9a-f]{6}$", options: .regularExpression) != nil { return clean }
    return nil
}

func profileAccentColor(_ value: String?) -> Color {
    let clean = (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if clean.isEmpty || clean == "rose" { return Glass.accent }
    guard let hex = profileAccentHex(clean), let rgb = UInt32(hex.dropFirst(), radix: 16) else { return Glass.accent }
    let r = Double((rgb >> 16) & 0xff) / 255.0
    let g = Double((rgb >> 8) & 0xff) / 255.0
    let b = Double(rgb & 0xff) / 255.0
    return Color(red: r, green: g, blue: b)
}

private func hexString(from color: Color) -> String {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a)
    let ri = Int(round(max(0, min(1, r)) * 255))
    let gi = Int(round(max(0, min(1, g)) * 255))
    let bi = Int(round(max(0, min(1, b)) * 255))
    return String(format: "#%02x%02x%02x", ri, gi, bi)
}

private let maxAvatarBase64Bytes = 196_608

/// The typographic monogram, official stamp preset, or cropped square photo on a toothed stamp.
struct UserPortrait: View {
    let name: String
    let avatar: String
    var accent: String = "rose"
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let paper = self.scheme == .dark ? Glass.paper.mix(with: .white, by: 0.14) : Glass.paper
        let tint = profileAccentColor(self.accent)
        let inset = self.size * 0.12
        ZStack {
            if self.avatar.hasPrefix("preset:"),
               let preset = profilePresets.first(where: { $0.id == String(self.avatar.dropFirst(7)) }) {
                Image(systemName: preset.symbol)
                    .font(.system(size: self.size * 0.42, weight: .medium))
                    .foregroundStyle(tint)
                    .accessibilityLabel(preset.label)
            } else if !self.avatar.isEmpty, self.avatar.utf8.count <= maxAvatarBase64Bytes,
                      let data = Data(base64Encoded: self.avatar), let image = UIImage(data: data),
                      let pxW = image.cgImage?.width, let pxH = image.cgImage?.height,
                      pxW == pxH, (64...512).contains(pxW) {
                Image(uiImage: image).resizable().scaledToFill()
                    .accessibilityLabel("我的头像")
            } else {
                Text(profileMonogram(self.name))
                    .font(.cormorant(self.size * 0.56))
                    .foregroundStyle(tint)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(tint.opacity(0.11))
        .clipped()
        .overlay(Rectangle().stroke(Glass.gold.opacity(0.5), lineWidth: 1))
        .padding(inset)
        .frame(width: self.size, height: self.size * 1.17)
        .stamp(paper)
    }
}

private func normalizeImageForCrop(_ raw: UIImage) -> UIImage {
    let maxSide: CGFloat = 1024
    let size = raw.size
    guard size.width > 0, size.height > 0 else { return raw }
    let ratio = min(1, maxSide / max(size.width, size.height))
    let target = CGSize(width: max(1, round(size.width * ratio)), height: max(1, round(size.height * ratio)))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = false
    return UIGraphicsImageRenderer(size: target, format: format).image { _ in
        raw.draw(in: CGRect(origin: .zero, size: target))
    }
}

private func renderCroppedAvatar(
    _ image: UIImage,
    zoom: CGFloat,
    offset: CGSize,
    rotateDegrees: Int,
    stageSize: CGFloat
) throws -> String {
    let outSize: CGFloat = 256
    let swapped = abs(rotateDegrees % 180) == 90
    let srcW = swapped ? image.size.height : image.size.width
    let srcH = swapped ? image.size.width : image.size.height
    guard srcW > 0, srcH > 0, stageSize > 0 else { throw CocoaError(.fileReadCorruptFile) }
    let baseScale = outSize / min(srcW, srcH)
    let totalScale = baseScale * zoom
    let ratio = outSize / stageSize

    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let rendered = UIGraphicsImageRenderer(size: CGSize(width: outSize, height: outSize), format: format).image { ctx in
        let cg = ctx.cgContext
        UIColor(red: 0.984, green: 0.973, blue: 0.945, alpha: 1).setFill()
        cg.fill(CGRect(x: 0, y: 0, width: outSize, height: outSize))
        cg.interpolationQuality = .high
        cg.translateBy(x: outSize / 2 + offset.width * ratio, y: outSize / 2 + offset.height * ratio)
        cg.rotate(by: CGFloat(rotateDegrees) * .pi / 180)
        cg.scaleBy(x: totalScale, y: totalScale)
        image.draw(in: CGRect(x: -image.size.width / 2, y: -image.size.height / 2, width: image.size.width, height: image.size.height))
    }
    for quality: CGFloat in [0.86, 0.78, 0.70, 0.60] {
        if let bytes = rendered.jpegData(compressionQuality: quality) {
            let encoded = bytes.base64EncodedString()
            if encoded.utf8.count <= maxAvatarBase64Bytes { return encoded }
        }
    }
    throw CocoaError(.fileWriteUnknown)
}

private struct CropCandidate: Identifiable {
    let id = UUID()
    let image: UIImage
}

private struct AvatarCropSheet: View {
    let image: UIImage
    let onApply: (String) -> Void
    let onCancel: () -> Void

    @State private var zoom: CGFloat = 1.0
    @State private var gestureZoom: CGFloat = 1.0
    @State private var offset: CGSize = .zero
    @State private var dragStart: CGSize = .zero
    @State private var rotateDegrees: Int = 0
    @State private var errorNote = ""

    private let stageSize: CGFloat = 260

    private var activeZoom: CGFloat {
        max(1.0, min(3.5, self.zoom * self.gestureZoom))
    }

    private func clamped(_ proposed: CGSize, zoom z: CGFloat) -> CGSize {
        let swapped = abs(self.rotateDegrees % 180) == 90
        let srcW = swapped ? self.image.size.height : self.image.size.width
        let srcH = swapped ? self.image.size.width : self.image.size.height
        let baseScale = self.stageSize / max(1, min(srcW, srcH))
        let maxX = max(0, (srcW * baseScale * z - self.stageSize) / 2)
        let maxY = max(0, (srcH * baseScale * z - self.stageSize) / 2)
        return CGSize(
            width: max(-maxX, min(maxX, proposed.width)),
            height: max(-maxY, min(maxY, proposed.height))
        )
    }

    var body: some View {
        let swapped = abs(self.rotateDegrees % 180) == 90
        let srcW = swapped ? self.image.size.height : self.image.size.width
        let srcH = swapped ? self.image.size.width : self.image.size.height
        let baseScale = self.stageSize / max(1, min(srcW, srcH))
        let liveOffset = self.clamped(self.offset, zoom: self.activeZoom)

        NavigationStack {
            VStack(spacing: Glass.Space.l) {
                Text("拖动调整位置，双指或滑块缩放")
                    .font(.subheadline)
                    .foregroundStyle(Glass.inkSoft)

                ZStack {
                    Color.black.opacity(0.08)
                    Image(uiImage: self.image)
                        .resizable()
                        .frame(width: self.image.size.width * baseScale, height: self.image.size.height * baseScale)
                        .rotationEffect(.degrees(Double(self.rotateDegrees)))
                        .scaleEffect(self.activeZoom)
                        .offset(liveOffset)
                }
                .frame(width: self.stageSize, height: self.stageSize)
                .clipped()
                .overlay {
                    Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.5)
                        .padding(3)
                }
                .overlay {
                    RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
                        .stroke(Glass.gold, lineWidth: 1.5)
                }
                .clipShape(RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous))
                .contentShape(.rect)
                .gesture(
                    DragGesture()
                        .onChanged { value in
                            let candidate = CGSize(
                                width: self.dragStart.width + value.translation.width,
                                height: self.dragStart.height + value.translation.height
                            )
                            self.offset = self.clamped(candidate, zoom: self.activeZoom)
                        }
                        .onEnded { _ in
                            self.offset = self.clamped(self.offset, zoom: self.zoom)
                            self.dragStart = self.offset
                        }
                )
                .simultaneousGesture(
                    MagnifyGesture()
                        .onChanged { value in
                            self.gestureZoom = value.magnification
                        }
                        .onEnded { value in
                            self.zoom = max(1.0, min(3.5, self.zoom * value.magnification))
                            self.gestureZoom = 1.0
                            self.offset = self.clamped(self.offset, zoom: self.zoom)
                            self.dragStart = self.offset
                        }
                )

                VStack(spacing: Glass.Space.m) {
                    HStack(spacing: Glass.Space.m) {
                        Text("缩放").font(.footnote).foregroundStyle(Glass.inkSoft)
                        Slider(value: self.$zoom, in: 1.0...3.5)
                            .tint(Glass.accent)
                            .onChange(of: self.zoom) { _, next in
                                self.offset = self.clamped(self.offset, zoom: next)
                                self.dragStart = self.offset
                            }
                    }
                    HStack(spacing: Glass.Space.m) {
                        Button {
                            self.rotateDegrees = (self.rotateDegrees + 90) % 360
                            self.offset = self.clamped(self.offset, zoom: self.zoom)
                            self.dragStart = self.offset
                        } label: {
                            Label("旋转 90°", systemImage: "rotate.right").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(QuietPill())

                        Button {
                            self.zoom = 1.0
                            self.offset = .zero
                            self.dragStart = .zero
                            self.rotateDegrees = 0
                        } label: {
                            Text("居中重置").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(QuietPill())
                    }
                }
                .padding(.horizontal, Glass.Space.l)

                if !self.errorNote.isEmpty {
                    Text(self.errorNote).font(.footnote).foregroundStyle(Glass.danger)
                }

                Spacer()
            }
            .padding(.top, Glass.Space.l)
            .background(Glass.base.ignoresSafeArea())
            .navigationTitle("裁剪头像")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { self.onCancel() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("使用头像") {
                        do {
                            let encoded = try renderCroppedAvatar(
                                self.image,
                                zoom: self.zoom,
                                offset: self.clamped(self.offset, zoom: self.zoom),
                                rotateDegrees: self.rotateDegrees,
                                stageSize: self.stageSize
                            )
                            self.onApply(encoded)
                        } catch {
                            self.errorNote = "照片压缩失败，请换一张试试"
                        }
                    }
                    .fontWeight(.semibold)
                }
            }
        }
    }
}

private struct CameraImagePicker: UIViewControllerRepresentable {
    let onPicked: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onPicked: self.onPicked) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_: UIImagePickerController, context _: Context) {}

    @MainActor
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onPicked: (UIImage?) -> Void
        init(onPicked: @escaping (UIImage?) -> Void) { self.onPicked = onPicked }

        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            self.onPicked(image)
        }

        func imagePickerControllerDidCancel(_: UIImagePickerController) {
            self.onPicked(nil)
        }
    }
}

private struct StyleChoice: Identifiable {
    let id: String
    let label: String
}

private let replyStyleChoices = [
    StyleChoice(id: "auto", label: "自动"),
    StyleChoice(id: "short", label: "简洁"),
    StyleChoice(id: "steps", label: "分步"),
]

func canSaveProfile(_ draft: DesktopProfile?, current: DesktopProfile?) -> Bool {
    guard let current, let draft, draft != current else { return false }
    let clean = draft.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, clean.count <= 40 else { return false }
    guard draft.callName.trimmingCharacters(in: .whitespacesAndNewlines).count <= 24 else { return false }
    guard draft.bio.trimmingCharacters(in: .whitespacesAndNewlines).count <= 120 else { return false }
    return true
}

/// Who the user is: cloud-synced profile editable anywhere, plus computer connection & usage telemetry.
struct ProfileSheet: View {
    let model: PinkieModel
    let pull: PagePull
    let onConnect: @MainActor () -> Void
    let onClose: @MainActor () -> Void
    @State private var showUsage = false
    @Environment(\.accessibilityReduceMotion) private var still

    private var connected: Bool { self.model.connection == .on }
    private var signedIn: Bool { self.model.session != nil }
    private var hostName: String { self.model.computers?.first { $0.id == self.model.computerId }?.name ?? "当前电脑" }
    private var username: String {
        let raw = self.model.session?.username.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return raw.isEmpty ? "我的账号" : raw
    }

    var body: some View {
        ZStack {
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                LetterHeader(title: "资料", english: "Profile", pull: self.pull, onClose: self.onClose)
                ScrollView {
                    VStack(alignment: .leading, spacing: Glass.Space.l) {
                        PersonalEditor(
                            memory: self.model.memory,
                            connected: self.connected,
                            canSync: self.signedIn,
                            username: self.username,
                            syncAction: { try await self.model.syncProfile($0) }
                        ) {
                            self.accountCard
                        }
                        .id("\(self.model.session?.deviceId ?? "")")
                    }
                    .padding(.horizontal, Glass.Space.l)
                    .padding(.vertical, Glass.Space.m)
                }
                .scrollDismissesKeyboard(.interactively)
                .onScrollGeometryChange(for: CGFloat.self, of: { max(0, -($0.contentOffset.y + $0.contentInsets.top)) }) { _, over in
                    self.pull.overscrolled(over)
                }
                .onScrollPhaseChange { old, new in if old == .interacting, new != .interacting { self.pull.letGo() } }
            }
        }
        .foregroundStyle(Glass.ink)
    }

    private var accountCard: some View {
        VStack(alignment: .leading, spacing: Glass.Space.m) {
            HStack(spacing: Glass.Space.m) {
                Text("登录账号").font(.song(16)).foregroundStyle(Glass.ink)
                Text(self.username).font(.subheadline).foregroundStyle(Glass.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .lineLimit(1)
            }
            if let id = self.model.session?.deviceId, !id.isEmpty {
                HStack(spacing: Glass.Space.m) {
                    Text("本机设备").font(.song(15)).foregroundStyle(Glass.inkSoft)
                    Text("#\(String(id.suffix(6)))").font(.footnote).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            StitchLine()
            if self.connected {
                Text("已连接 · " + self.hostName).font(.subheadline).foregroundStyle(Glass.inkSoft)
            } else {
                Button { self.onConnect() } label: { Text("电脑未连接 · 去连接").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
            }
            if self.connected, let usage = self.model.memory.profile?.latestUsage {
                StitchLine()
                Button {
                    withAnimation(self.still ? .easeOut(duration: 0.16) : .spring(response: 0.32, dampingFraction: 0.86)) {
                        self.showUsage.toggle()
                    }
                } label: {
                    Text(self.showUsage ? "收起详情" : "上次回复用了多少 ›")
                        .font(.song(16))
                        .foregroundStyle(Glass.accent)
                        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(RowPress())
                if self.showUsage {
                    UsageCell(usage: usage)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Glass.Space.l)
        .letterPaper()
    }
}

struct PersonalEditor<Account: View>: View {
    let memory: PinkieMemory
    let connected: Bool
    let canSync: Bool
    let username: String
    let syncAction: (@MainActor (DesktopProfile?) async throws -> Void)?
    @ViewBuilder let account: () -> Account
    @State private var draft: DesktopProfile?
    @State private var selection: PhotosPickerItem?
    @State private var cropCandidate: CropCandidate?
    @State private var takingPhoto = false
    @State private var progress = ""
    @State private var note = ""

    private var busy: Bool { !self.progress.isEmpty }
    private var current: DesktopProfile? { self.canSync ? self.memory.profile : nil }
    private var record: DesktopProfile? { self.draft ?? self.current }
    private var canEdit: Bool { self.canSync && !self.busy }
    private var cameraAvailable: Bool {
        UIImagePickerController.isSourceTypeAvailable(.camera)
            && Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") != nil
    }

    var body: some View {
        let day = Calendar.current.dateComponents([.month, .day], from: Date())
        let activeTint = profileAccentColor(self.record?.accent)
        VStack(alignment: .leading, spacing: Glass.Space.l) {
            VStack(alignment: .leading, spacing: Glass.Space.m) {
                HStack(alignment: .center, spacing: Glass.Space.m) {
                    UserPortrait(
                        name: self.record?.displayName ?? self.username,
                        avatar: self.record?.avatar ?? "",
                        accent: self.record?.accent ?? "rose",
                        size: 86
                    )
                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        HStack {
                            Text("显示昵称").font(.caption).foregroundStyle(Glass.inkSoft)
                            Spacer()
                            Text("\((self.record?.displayName ?? self.username).count)/40")
                                .font(.caption2).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        }
                        TextField("昵称", text: self.nameBinding)
                            .font(.song(22, .bold, relativeTo: .title2))
                            .foregroundStyle(Glass.ink)
                            .tint(activeTint)
                            .disabled(self.record == nil || !self.canEdit)
                            .padding(.vertical, Glass.Space.xs)
                            .accessibilityLabel("昵称")
                        Rectangle().fill(Glass.gold).frame(height: 1)
                        if let record = self.record, self.canSync {
                            HStack(spacing: Glass.Space.m) {
                                PhotosPicker(selection: self.$selection, matching: .images) {
                                    Text("相册选图").font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(activeTint)
                                        .frame(minHeight: 34)
                                }
                                .disabled(!self.canEdit)
                                if self.cameraAvailable {
                                    Button("拍照") { self.takingPhoto = true }
                                        .font(.song(14, .semibold, relativeTo: .subheadline))
                                        .foregroundStyle(activeTint)
                                        .disabled(!self.canEdit)
                                }
                                if !record.avatar.isEmpty {
                                    Button("用首字") {
                                        var next = record
                                        next.avatar = ""
                                        self.draft = next
                                        self.note = ""
                                    }
                                    .font(.song(14, .semibold, relativeTo: .subheadline))
                                    .foregroundStyle(Glass.inkSoft)
                                    .disabled(!self.canEdit)
                                }
                            }
                            .padding(.top, Glass.Space.xs)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                if let record = self.record, self.canSync {
                    StitchLine()
                    VStack(alignment: .leading, spacing: Glass.Space.s) {
                        Text("官方印章头像").font(.caption).foregroundStyle(Glass.inkSoft)
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                            ForEach(profilePresets) { preset in
                                let selected = record.avatar == "preset:\(preset.id)"
                                Button {
                                    var next = record
                                    next.avatar = "preset:\(preset.id)"
                                    self.draft = next
                                    self.note = ""
                                } label: {
                                    VStack(spacing: 3) {
                                        Image(systemName: preset.symbol)
                                            .font(.system(size: 18, weight: .medium))
                                            .foregroundStyle(selected ? activeTint : Glass.ink)
                                        Text(preset.label)
                                            .font(.system(size: 10))
                                            .foregroundStyle(selected ? activeTint : Glass.inkSoft)
                                            .lineLimit(1)
                                    }
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(
                                        selected ? activeTint.opacity(0.12) : Glass.cell,
                                        in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    )
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .stroke(selected ? activeTint : Glass.gold.opacity(0.35), lineWidth: selected ? 1.5 : 1)
                                    )
                                }
                                .buttonStyle(.plain)
                                .disabled(!self.canEdit)
                                .accessibilityLabel(preset.label)
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: Glass.Space.s) {
                        Text("印章配色").font(.caption).foregroundStyle(Glass.inkSoft)
                        HStack(spacing: 12) {
                            ForEach(profileAccents) { item in
                                let selected = record.accent == item.id
                                let color = profileAccentColor(item.id)
                                Button {
                                    var next = record
                                    next.accent = item.id
                                    self.draft = next
                                    self.note = ""
                                } label: {
                                    Circle()
                                        .fill(color)
                                        .frame(width: 26, height: 26)
                                        .overlay {
                                            if selected {
                                                Circle().stroke(Glass.paper, lineWidth: 2).padding(2)
                                            }
                                        }
                                        .overlay {
                                            if selected {
                                                Circle().stroke(Glass.ink, lineWidth: 1.5)
                                            }
                                        }
                                }
                                .buttonStyle(.plain)
                                .disabled(!self.canEdit)
                                .accessibilityLabel(item.label)
                            }
                            Spacer()
                            ColorPicker("自选色", selection: self.customColorBinding, supportsOpacity: false)
                                .labelsHidden()
                                .disabled(!self.canEdit)
                                .accessibilityLabel("自定义印章颜色")
                        }
                    }
                }

                Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: "资料")
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Glass.Space.l)
            .letterPaper()

            if let record = self.record {
                VStack(alignment: .leading, spacing: Glass.Space.m) {
                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        HStack {
                            Text("碧琪怎么称呼你（选填）").font(.song(15, .semibold)).foregroundStyle(Glass.ink)
                            Spacer()
                            Text("\(record.callName.count)/24")
                                .font(.caption2).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        }
                        TextField("例如：小陈、老板、宝子", text: self.callNameBinding)
                            .font(.body)
                            .foregroundStyle(Glass.ink)
                            .tint(activeTint)
                            .disabled(!self.canEdit)
                            .padding(.vertical, 6)
                        Rectangle().fill(Glass.gold.opacity(0.6)).frame(height: 1)
                    }

                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        HStack {
                            Text("个性签名 / 简介（选填）").font(.song(15, .semibold)).foregroundStyle(Glass.ink)
                            Spacer()
                            Text("\(record.bio.count)/120")
                                .font(.caption2).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        }
                        TextField("写一句介绍或最近状态…", text: self.bioBinding, axis: .vertical)
                            .lineLimit(2...4)
                            .font(.body)
                            .foregroundStyle(Glass.ink)
                            .tint(activeTint)
                            .disabled(!self.canEdit)
                            .padding(.vertical, 6)
                        Rectangle().fill(Glass.gold.opacity(0.6)).frame(height: 1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Glass.Space.l)
                .letterPaper()

                VStack(alignment: .leading, spacing: Glass.Space.s) {
                    Text("回复风格").font(.song(16, .bold)).foregroundStyle(Glass.ink)
                    HStack(spacing: Glass.Space.s) {
                        ForEach(replyStyleChoices) { choice in
                            StampChip(words: choice.label, on: record.style == choice.id, enabled: self.canEdit) {
                                var next = record
                                next.style = choice.id
                                self.draft = next
                                self.note = ""
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                }
            }

            self.account()

            if self.busy || !self.note.isEmpty {
                HStack(spacing: Glass.Space.s) {
                    if self.busy { ProgressView().controlSize(.small) }
                    Text(self.busy ? self.progress : self.note)
                        .font(.subheadline)
                        .foregroundStyle(self.note.hasPrefix("没") || self.note.hasPrefix("未") || self.note.contains("失败") ? Glass.danger : Glass.inkSoft)
                }
            }

            if self.canSync, self.draft == nil, self.note == "没读到资料" {
                Button { Task { await self.sync(nil) } } label: { Text("重新读取").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .disabled(self.busy)
            }

            if self.canSync, let draft = self.draft {
                HStack(spacing: Glass.Space.m) {
                    Button {
                        self.draft = nil
                        self.note = ""
                    } label: { Text("放弃更改").frame(maxWidth: .infinity) }
                        .buttonStyle(QuietPill())
                        .disabled(self.busy)
                    SealButton(
                        text: self.note == "没存上" ? "重试" : "保存",
                        label: "保存资料",
                        enabled: !self.busy && canSaveProfile(draft, current: self.current)
                    ) {
                        Task { await self.sync(draft) }
                    }
                }
            }
        }
        .task(id: "\(self.canSync):\(self.connected)") { if self.canSync { await self.sync(nil) } }
        .task(id: self.selection) {
            guard let selection = self.selection, self.record != nil else { return }
            self.progress = "正在打开照片…"
            self.note = ""
            defer { self.progress = ""; self.selection = nil }
            do {
                guard let data = try await selection.loadTransferable(type: Data.self),
                      let image = UIImage(data: data) else { throw CocoaError(.fileReadCorruptFile) }
                let normalized = normalizeImageForCrop(image)
                try Task.checkCancellation()
                self.cropCandidate = CropCandidate(image: normalized)
            } catch is CancellationError {
            } catch {
                self.note = "照片无法读取，请换一张"
            }
        }
        .sheet(isPresented: self.$takingPhoto) {
            CameraImagePicker { image in
                self.takingPhoto = false
                if let image {
                    self.cropCandidate = CropCandidate(image: normalizeImageForCrop(image))
                }
            }
            .ignoresSafeArea()
        }
        .sheet(item: self.$cropCandidate) { item in
            AvatarCropSheet(
                image: item.image,
                onApply: { encoded in
                    if var target = self.record {
                        target.avatar = encoded
                        self.draft = target
                        self.note = ""
                    }
                    self.cropCandidate = nil
                },
                onCancel: { self.cropCandidate = nil }
            )
        }
    }

    private var nameBinding: Binding<String> {
        Binding(
            get: { self.record?.displayName ?? self.username },
            set: { value in
                let clean = value.replacingOccurrences(of: "\n", with: "").replacingOccurrences(of: "\r", with: "")
                guard var target = self.record, clean.count <= 40 else { return }
                target.displayName = clean
                self.draft = target
                self.note = ""
            }
        )
    }

    private var callNameBinding: Binding<String> {
        Binding(
            get: { self.record?.callName ?? "" },
            set: { value in
                let clean = value.replacingOccurrences(of: "\n", with: "").replacingOccurrences(of: "\r", with: "")
                guard var target = self.record, clean.count <= 24 else { return }
                target.callName = clean
                self.draft = target
                self.note = ""
            }
        )
    }

    private var bioBinding: Binding<String> {
        Binding(
            get: { self.record?.bio ?? "" },
            set: { value in
                guard var target = self.record, value.count <= 120 else { return }
                target.bio = value
                self.draft = target
                self.note = ""
            }
        )
    }

    private var customColorBinding: Binding<Color> {
        Binding(
            get: { profileAccentColor(self.record?.accent) },
            set: { color in
                guard var target = self.record else { return }
                target.accent = hexString(from: color)
                self.draft = target
                self.note = ""
            }
        )
    }

    private func sync(_ changes: DesktopProfile?) async {
        guard !self.busy else { return }
        self.progress = changes == nil ? "正在读取云端资料…" : "正在保存并同步资料…"
        self.note = ""
        defer { self.progress = "" }
        do {
            if let syncAction = self.syncAction {
                try await syncAction(changes)
            } else {
                try await self.memory.syncProfile(changes)
            }
            if changes != nil { self.draft = nil }
            self.note = changes == nil ? "" : (self.connected ? "已保存到云端与这台电脑" : "资料已保存并同步到云端")
        } catch is CancellationError {
        } catch {
            self.note = changes == nil ? "没读到资料" : "没存上"
        }
    }
}

extension PersonalEditor {
    init(memory: PinkieMemory, connected: Bool, username: String, @ViewBuilder account: @escaping () -> Account) {
        self.memory = memory
        self.connected = connected
        self.canSync = connected
        self.username = username
        self.syncAction = nil
        self.account = account
    }
}

extension PersonalEditor where Account == EmptyView {
    init(memory: PinkieMemory, connected: Bool, username: String) {
        self.memory = memory
        self.connected = connected
        self.canSync = connected
        self.username = username
        self.syncAction = nil
        self.account = { EmptyView() }
    }
}

struct UsageCell: View {
    let usage: PhoneUsage

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let task = self.usage.taskUsage {
                Text("最近发起的手机任务").font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
                Text(task.caption).font(.song(21, .semibold, relativeTo: .title3))
                if let parts = task.parts, parts.count > 1 {
                    ForEach(parts.indices, id: \.self) { index in
                        Text(parts[index].caption).font(.song(14, .regular, relativeTo: .footnote))
                    }
                }
                if let today = self.usage.today {
                    Text("今天 · " + today.caption).font(.song(14, .regular, relativeTo: .footnote))
                }
                if let week = self.usage.last7Days {
                    Text("近 7 天 · " + week.caption).font(.song(14, .regular, relativeTo: .footnote))
                }
                StitchLine()
            }
            Text("手机对话 · 上一轮").font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
            Text("模型 \(self.usage.calls ?? 0) 次  ·  工具 \(self.usage.tools ?? 0) 次").font(.song(19, .semibold, relativeTo: .title3))
            if let tokenLine = formatTokenUsage(self.usage) {
                Text(tokenLine)
            }
            Text("60 秒内最多 \(self.usage.peak60s ?? 0) 次模型调用 · 报错 \(self.usage.errors ?? 0) 次")
            Text("电脑工具 \(self.usage.computer ?? 0) 次 · 命令 \(self.usage.commands ?? 0) 次 · 批量计划 \(self.usage.batchSteps ?? 0) 步")
            if let reads = self.usage.reads, reads > 0 {
                Text("状态读取 \(reads) 次，其中连续相同请求 \(self.usage.repeats ?? 0) 次")
            }
            if (self.usage.toolErrors ?? 0) + (self.usage.unconfirmed ?? 0) + (self.usage.unfinished ?? 0) > 0 {
                Text("工具报错 \(self.usage.toolErrors ?? 0) 次 · 待核实 \(self.usage.unconfirmed ?? 0) 次 · 模型缺少结束记录 \(self.usage.unfinished ?? 0) 次")
            }
            if let recent = self.usage.recent {
                StitchLine()
                Text("近 \(recent.turns ?? 0) 轮共 \(recent.calls ?? 0) 次模型调用").font(.song(16, .semibold, relativeTo: .headline))
                if let turns = recent.computerTurns, turns > 0 {
                    Text("含电脑操作的 \(turns) 轮共调用模型 \(recent.computerCalls ?? 0) 次")
                }
            }
            Text("不代表账号实际扣额").font(.footnote).foregroundStyle(Glass.inkSoft)
        }
        .font(.footnote).monospacedDigit()
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Glass.Space.m)
        .background(Glass.cell, in: RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous))
    }
}
