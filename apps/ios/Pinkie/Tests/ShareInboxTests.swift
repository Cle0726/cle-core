import Foundation
import Testing
import UIKit
@testable import Pinkie

struct ShareInboxTests {
    private let inbox = ShareInbox(folder: FileManager.default.temporaryDirectory.appending(path: "shares-\(UUID().uuidString)"))

    @Test func theSharedFolderFollowsTheSigningName() {
        #expect(ShareInbox.groupName(for: "com.example.pinkie") == "group.com.example.pinkie")
        #expect(ShareInbox.groupName(for: "com.example.pinkie.share") == "group.com.example.pinkie")
        // The code and the signed permission must name the same folder.
        #expect(ShareInbox() != nil)
    }

    @Test func titleIsNotSaidTwice() {
        #expect(sharedText(title: nil, body: "  https://example.com ") == "https://example.com")
        #expect(sharedText(title: "文章标题", body: "https://example.com") == "文章标题\nhttps://example.com")
        #expect(sharedText(title: "文章标题", body: "文章标题：详情") == "文章标题：详情")
        #expect(sharedText(title: "仅标题", body: " ") == "仅标题")
        #expect(sharedText(title: " ", body: nil).isEmpty)
    }

    @Test func sharesArriveOnceInOrder() throws {
        #expect(self.inbox.take().isEmpty)
        try self.inbox.put(.init(text: "第二条", pictures: [Data([2])]), at: Date(timeIntervalSince1970: 2000))
        try self.inbox.put(.init(text: "第一条", pictures: [Data([1])]), at: Date(timeIntervalSince1970: 1000))
        #expect(self.inbox.take() == .init(text: "第一条\n第二条", pictures: [Data([1]), Data([2])]))
        #expect(self.inbox.take().isEmpty)
    }

    @Test func aShareStillBeingWrittenStays() throws {
        let half = self.inbox.folder.appending(path: ".half")
        try FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)
        try Data("一半".utf8).write(to: half.appending(path: "text"))
        #expect(self.inbox.take().isEmpty)
        #expect(FileManager.default.fileExists(atPath: half.path))
    }

    @Test func atMostEightPictures() throws {
        try self.inbox.put(.init(pictures: (0 ..< 12).map { Data([UInt8($0)]) }))
        #expect(self.inbox.take().pictures == (0 ..< 8).map { Data([UInt8($0)]) })
    }

    @Test @MainActor func largePicturesShrinkToJpeg() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let png = UIGraphicsImageRenderer(size: CGSize(width: 3200, height: 800), format: format).pngData { $0.cgContext.fill(CGRect(x: 0, y: 0, width: 900, height: 700)) }
        let small = try #require(ShareInbox.shrink(png)), image = try #require(UIImage(data: small))
        #expect(image.size == CGSize(width: 1600, height: 400))
        #expect(small.starts(with: [0xFF, 0xD8]))
        #expect(ShareInbox.shrink(Data("不是图".utf8)) == nil)
    }
}
