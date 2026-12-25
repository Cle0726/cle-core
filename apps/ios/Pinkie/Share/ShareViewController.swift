import UIKit
import UniformTypeIdentifiers

/// Pinkie in the share sheet: puts what was shared into the app's next message, says so and closes.
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        let plate = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
        plate.layer.cornerRadius = 22
        plate.layer.cornerCurve = .continuous
        plate.clipsToBounds = true
        self.label.font = .preferredFont(forTextStyle: .headline)
        self.label.adjustsFontForContentSizeCategory = true
        self.label.textAlignment = .center
        self.label.numberOfLines = 0
        self.label.text = "正在放进 Pinkie"
        plate.contentView.addSubview(self.label)
        self.view.addSubview(plate)
        plate.translatesAutoresizingMaskIntoConstraints = false
        self.label.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            plate.centerXAnchor.constraint(equalTo: self.view.centerXAnchor),
            plate.centerYAnchor.constraint(equalTo: self.view.centerYAnchor),
            plate.widthAnchor.constraint(lessThanOrEqualTo: self.view.widthAnchor, constant: -48),
            self.label.topAnchor.constraint(equalTo: plate.contentView.topAnchor, constant: 22),
            self.label.bottomAnchor.constraint(equalTo: plate.contentView.bottomAnchor, constant: -22),
            self.label.leadingAnchor.constraint(equalTo: plate.contentView.leadingAnchor, constant: 28),
            self.label.trailingAnchor.constraint(equalTo: plate.contentView.trailingAnchor, constant: -28),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !self.started else { return }
        self.started = true
        Task {
            self.label.text = await self.save()
            UIAccessibility.post(notification: .announcement, argument: self.label.text)
            try? await Task.sleep(for: .seconds(1.4))
            self.extensionContext?.completeRequest(returningItems: nil)
        }
    }

    private func save() async -> String {
        let draft = await self.collect()
        guard !draft.isEmpty else { return "没有能放进来的文字或图片" }
        guard let inbox = ShareInbox() else { return "没放进去，请重试" }
        do { try inbox.put(draft) } catch { return "没放进去，请重试" }
        return "放好了，打开 Pinkie 接着说"
    }

    private func collect() async -> ShareInbox.Draft {
        var draft = ShareInbox.Draft()
        for item in self.extensionContext?.inputItems.compactMap({ $0 as? NSExtensionItem }) ?? [] {
            var body = ""
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    if draft.pictures.count < ShareInbox.mostPictures, let picture = await Self.picture(provider) { draft.pictures.append(picture) }
                } else if let words = await Self.words(provider) {
                    body = sharedText(title: body, body: words)
                }
            }
            draft.text = joinLines(draft.text, sharedText(title: item.attributedContentText?.string ?? item.attributedTitle?.string, body: body))
        }
        return draft
    }

    private static func picture(_ provider: NSItemProvider) async -> Data? {
        await withCheckedContinuation { done in
            _ = provider.loadDataRepresentation(for: .image) { data, _ in done.resume(returning: data.flatMap { ShareInbox.shrink($0) }) }
        }
    }

    private static func words(_ provider: NSItemProvider) async -> String? {
        if provider.canLoadObject(ofClass: URL.self) {
            let url: URL? = await withCheckedContinuation { done in
                _ = provider.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) }
            }
            // A file's own address means nothing on the computer.
            return url.flatMap { $0.isFileURL ? nil : $0.absoluteString }
        }
        guard provider.canLoadObject(ofClass: String.self) else { return nil }
        return await withCheckedContinuation { done in
            _ = provider.loadObject(ofClass: String.self) { text, _ in done.resume(returning: text) }
        }
    }
}
