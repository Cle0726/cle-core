import Foundation
import Testing
@testable import Pinkie

private func manifest(version: String = "2.5.60", file: String = "super-pinkie-ios-2.5.60.ipa") -> Data {
    Data(#"{"schema":1,"version":"\#(version)","notes":["换了新的首页"," ","课表会自己刷新"],"ios":{"file":"\#(file)"}}"#.utf8)
}

private final class Stub: UpdateChecking, @unchecked Sendable {
    var answer: UpdateAnswer
    var asked = 0

    init(_ answer: UpdateAnswer) { self.answer = answer }

    func check() async -> UpdateAnswer {
        self.asked += 1
        return self.answer
    }
}

private let newer = UpdateAnswer.read(PhoneRelease(version: "2.5.60", notes: []), manifest())

private func fresh() -> UserDefaults { UserDefaults(suiteName: "update-\(UUID().uuidString)")! }

@MainActor
private func updates(_ client: Stub, _ defaults: UserDefaults, installed: String = "2.5.59", now: @escaping () -> Date = { Date() }) -> PhoneUpdates {
    PhoneUpdates(client: client, routes: .from(), defaults: defaults, installed: installed, automatic: true, now: now)
}

@Test func theManifestGivesAVersionAndNotesAndNeverAnAddress() throws {
    let release = try #require(try PhoneRelease.parse(manifest()))
    #expect(release == PhoneRelease(version: "2.5.60", notes: ["换了新的首页", "课表会自己刷新"]))
    #expect(try PhoneRelease.parse(Data(#"{"schema":1,"version":"2.5.60","android":{}}"#.utf8)) == nil)
}

@Test func brokenManifestsAreRefused() {
    for bad in [
        "<html>blocked</html>", "[]", "",
        String(decoding: manifest(version: "2.5.60/../.."), as: UTF8.self),
        String(decoding: manifest(file: "../../evil.ipa"), as: UTF8.self),
        String(decoding: manifest(), as: UTF8.self).replacingOccurrences(of: "\"schema\":1", with: "\"schema\":2"),
    ] {
        #expect(throws: UpdateProblem.self) { _ = try PhoneRelease.parse(Data(bad.utf8)) }
    }
}

@Test func versionsCompareByNumber() {
    #expect(PhoneRelease.isNewer("2.5.10", than: "2.5.9"))
    #expect(PhoneRelease.isNewer("2.6", than: "2.5.60"))
    #expect(PhoneRelease.isNewer("2.5.59", than: "0.1.0"))
    #expect(!PhoneRelease.isNewer("2.5.9", than: "2.5.9"))
    #expect(!PhoneRelease.isNewer("2.5", than: "2.5.0"))
}

@Test func onlyTheReleaseHostsAndTheirAcceleratorsAreAllowed() {
    let real = UpdateRoutes.from()
    #expect(real.routes[0].manifest?.absoluteString == "https://github.com/Cle0726/super-pinkie/releases/latest/download/phone-latest.json")
    #expect(real.routes.count > 1)
    #expect(real.page("2.5.60").absoluteString == "https://cle0726.cv/ios/?v=2.5.60")
    #expect(UpdateRoutes.from("http://127.0.0.1:1/releases").page("2.5.60").absoluteString == "http://127.0.0.1:1/releases/tag/v2.5.60")
    #expect(real.allows(URL(string: "https://release-assets.githubusercontent.com/x")!))
    for bad in ["http://github.com/x", "https://github.com.evil.example/x", "https://api.cle0726.cv/x"] {
        #expect(!real.allows(URL(string: bad)!))
    }
    #expect(UpdateRoutes.from("http://127.0.0.1:1/releases").allows(URL(string: "http://127.0.0.1:1/x")!))
}

@MainActor
@Test func aNewVersionShowsUntilPutOffAndStaysPutOff() async {
    let defaults = fresh()
    let client = Stub(newer)
    let first = updates(client, defaults)
    await first.check(manual: false)
    #expect(first.banner)
    #expect(first.status == .idle)
    first.later()
    #expect(!first.banner)

    let again = updates(client, defaults)
    #expect(again.available?.version == "2.5.60")
    #expect(!again.banner)
    // Once it is installed, nothing is left to offer.
    #expect(updates(client, defaults, installed: "2.5.60").available == nil)
}

@MainActor
@Test func automaticChecksAreSpacedOutAndSilent() async {
    var time = Date(timeIntervalSince1970: 1_800_000_000)
    let client = Stub(.failed(.offline))
    let model = updates(client, fresh(), now: { time })
    await model.checkIfDue()
    await model.checkIfDue()
    #expect(client.asked == 1)
    #expect(model.status == .idle)
    time += 16 * 60
    await model.checkIfDue()
    #expect(client.asked == 2)
    client.answer = newer
    time += 16 * 60
    await model.checkIfDue()
    time += 60 * 60
    await model.checkIfDue()
    #expect(client.asked == 3)
}

@MainActor
@Test func aManualCheckAlwaysAnswers() async {
    let client = Stub(.failed(.busy))
    let model = updates(client, fresh(), installed: "2.5.60")
    await model.check(manual: true)
    #expect(model.status == .failed(.busy))
    client.answer = newer
    await model.check(manual: true)
    #expect(model.status == .upToDate)
    #expect(model.available == nil)
}
