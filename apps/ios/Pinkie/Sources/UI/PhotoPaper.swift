import ImageIO
import PhotosUI
import SwiftUI

// Decode straight into a bounded, orientation-correct image. Never keep the picker URL.
func paperJPEG(_ data: Data) -> Data? {
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1920,
    ]
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    return UIImage(cgImage: image).jpegData(compressionQuality: 0.90)
}

@MainActor @Observable
private final class PaperStore {
    static let shared = PaperStore()
    private(set) var photo: UIImage?
    private(set) var busy = false
    private var loaded = false
    private let file = URL.applicationSupportDirectory.appending(path: "HomePaper/paper.jpg")

    func restore() async {
        guard !self.loaded, !self.busy else { return }
        self.busy = true
        let url = self.file
        if let data = await Task.detached(operation: { try? Data(contentsOf: url) }).value {
            self.photo = UIImage(data: data)
        }
        self.loaded = true
        self.busy = false
    }

    func update(_ selection: PhotosPickerItem?) async throws {
        guard !self.busy else { return }
        self.busy = true
        defer { self.busy = false }
        let url = self.file
        if let selection {
            guard let data = try await selection.loadTransferable(type: Data.self) else { throw CocoaError(.fileReadCorruptFile) }
            let jpeg = try await Task.detached {
                guard let jpeg = paperJPEG(data) else { throw CocoaError(.fileReadCorruptFile) }
                var folder = url.deletingLastPathComponent()
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try folder.setResourceValues(values)
                try jpeg.write(to: url, options: [.atomic, .completeFileProtection])
                return jpeg
            }.value
            self.photo = UIImage(data: jpeg)
        } else {
            if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
            self.photo = nil
        }
        self.loaded = true
    }
}

struct HomePaper: View {
    /// The wallpaper's little ornament; off on pages with a title in the upper left.
    var charm = true
    @Environment(\.colorScheme) private var scheme
    @AppStorage("pinkie.fog") private var fog = 0.42
    private let store = PaperStore.shared

    var body: some View {
        GeometryReader { box in
            if let photo = self.store.photo {
                let dark = self.scheme == .dark
                let tint = Glass.both(0xFCF8F4, 0x131723)
                let opacity = (dark ? 0.36 : 0.18) + self.fog * 0.54
                Image(uiImage: photo)
                    .resizable().scaledToFill()
                    .frame(width: box.size.width, height: box.size.height)
                    .clipped()
                    .overlay {
                        LinearGradient(colors: [tint.opacity(max(0.64, opacity)), tint.opacity(opacity), tint.opacity(max(0.46, opacity))],
                                       startPoint: .top, endPoint: .bottom)
                    }
            } else {
                Backdrop(charm: self.charm)
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
        .task { await self.store.restore() }
    }
}

struct PhotoRow: View {
    @State private var selection: PhotosPickerItem?
    @State private var failed = false
    @AppStorage("pinkie.fog") private var fog = 0.42
    private let store = PaperStore.shared

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                if let photo = self.store.photo {
                    Image(uiImage: photo).resizable().scaledToFill().frame(width: 32, height: 42)
                        .clipShape(.rect(cornerRadius: Glass.Radius.tag)).accessibilityHidden(true)
                }
                Text("首页背景").font(.body)
                Spacer(minLength: 0)
                if self.store.busy { ProgressView().controlSize(.small) }
                if self.store.photo != nil {
                    Button { self.update(nil) } label: {
                        Text("移除").font(.subheadline).foregroundStyle(Glass.inkSoft).frame(minHeight: 44)
                    }
                }
                PhotosPicker(selection: self.$selection, matching: .images) {
                    Text(self.store.photo == nil ? "选取照片" : "更换").font(.subheadline).foregroundStyle(.tint).frame(minHeight: 44)
                }
            }
            .disabled(self.store.busy)
            .onChange(of: self.selection) { _, choice in
                if let choice { self.update(choice) }
            }
            if self.failed { Text("无法更新背景，请重试。").font(.footnote).foregroundStyle(Glass.danger) }
            if self.store.photo != nil {
                HStack {
                    Text("雾感").font(.subheadline).foregroundStyle(Glass.inkSoft)
                    Slider(value: self.$fog, in: 0...1).accessibilityLabel("背景雾感")
                    Text(self.fog, format: .percent.precision(.fractionLength(0))).font(.footnote.monospacedDigit())
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 6)
    }

    private func update(_ item: PhotosPickerItem?) {
        Task {
            self.failed = false
            do { try await self.store.update(item) } catch { self.failed = true }
            self.selection = nil
        }
    }
}
