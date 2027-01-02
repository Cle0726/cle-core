import Network
import XCTest

/// The timetable on its own: sign in to a stand-in school site (apps/shared/PinkieTimetable/fake_school.py on
/// port 28765), import, come back later, get reminded.
@MainActor
final class TimetableFlowTests: XCTestCase {
    private let app = XCUIApplication()
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws { self.continueAfterFailure = false }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    /// The hosted Intel simulator can take half a minute to answer a single look at the screen.
    private func see(_ text: String, _ seconds: TimeInterval = 120, line: UInt = #line) -> XCUIElement {
        let found = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        let there = found.waitForExistence(timeout: seconds)
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到：\(text)", line: line)
        return found
    }

    private var night = false
    private var light: String?

    private func open(_ arguments: String...) {
        self.app.terminate()
        // A colour set other than the saved one, for this launch only.
        let worn = self.light.map { ["-pinkie.light", $0] } ?? []
        self.app.launchArguments = worn + ["--timetable"] + arguments + (self.night ? ["--dark"] : [])
        self.app.launch()
    }

    /// The simulator can drop a tap that arrives just as a page appears, without a word. Taps again only
    /// while the page has not moved on; what has to show up is still asserted by the caller.
    private func tap(_ element: XCUIElement, until done: () -> Bool) {
        for attempt in 0..<3 {
            if attempt == 0 || (element.exists && element.isHittable) { element.tap() }
            if done() { return }
        }
    }

    private func element(_ text: String) -> XCUIElement {
        self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
    }

    /// Letters typed before the field has the cursor fail the test.
    private func focus(_ field: XCUIElement) {
        for _ in 0..<5 {
            field.tap()
            self.dismissKeyboardTip()
            let cursor = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
            if XCTWaiter.wait(for: [cursor], timeout: 10) == .completed { return }
        }
    }

    /// The simulator's keyboard tip would cover the page under it.
    private func dismissKeyboardTip() {
        let tip = self.app.buttons["Continue"]
        if tip.exists, tip.isHittable { tip.tap() }
    }

    private func openSchool(at url: String = "http://127.0.0.1:28765/jwglxt/xtgl/index_initMenu.html") {
        let search = self.app.textFields["搜学校"]
        self.tap(self.app.buttons["从学校导入"]) { search.waitForExistence(timeout: 20) }
        XCTAssertTrue(search.waitForExistence(timeout: 120))
        self.focus(search)
        // Not on the list: the general systems are.
        search.typeText("nosuchschool")
        let address = self.app.textFields["教务网址"]
        self.tap(self.see("正方教务")) { address.waitForExistence(timeout: 20) }
        XCTAssertTrue(address.waitForExistence(timeout: 120))
        self.focus(address)
        address.typeText(url + "\n")
    }

    /// Tells the stand-in school to do something, past the app.
    private func school(_ path: String) {
        let sent = self.expectation(description: path)
        let line = NWConnection(host: "127.0.0.1", port: 28765, using: .tcp)
        line.start(queue: .global())
        line.send(content: Data("GET \(path) HTTP/1.0\r\n\r\n".utf8), completion: .contentProcessed { _ in })
        line.receive(minimumIncompleteLength: 12, maximumLength: 4096) { _, _, _, _ in sent.fulfill() }
        self.wait(for: [sent], timeout: 20)
        line.cancel()
    }

    private func fill(_ label: String, _ text: String) {
        let box = { self.app.webViews.textFields[label].exists ? self.app.webViews.textFields[label] : self.app.webViews.secureTextFields[label] }
        // WKWebView can publish its accessibility tree before accepting input.
        // A visible keyboard alone can also belong to the address bar.
        let focused = self.app.descendants(matching: .any)
            .matching(NSPredicate(format: "hasKeyboardFocus == true")).firstMatch
        for _ in 0..<3 {
            let field = box()
            guard field.waitForExistence(timeout: 10), field.isHittable else { continue }
            field.tap()
            self.dismissKeyboardTip()
            guard focused.waitForExistence(timeout: 6) else { continue }
            // The password element changes type on focus, so resolve it again.
            guard box().exists else { continue }
            if focused.elementType == .textField || focused.elementType == .secureTextField {
                guard focused.label == label else { continue }
            }
            self.app.typeText(text)
            return
        }
        self.shot("failed-focus")
        XCTFail("教务登录框未获得输入焦点：\(label)")
    }

    /// Signs in at the school. A tap the simulator drops leaves a half-filled form or a refusal, so the
    /// page gets another go; the caller still asserts that the terms arrive.
    private func signIn(until: String = "2026-2027") {
        for attempt in 0..<3 {
            // Signed in but slow: there is no form left to fill.
            if attempt > 0, !self.app.webViews.textFields["学号"].exists { return }
            self.fill("学号", "20230001")
            self.fill("密码", "pinkie-test")
            self.dismissKeyboardTip()
            self.see("登 录").tap()
            if self.element(until).waitForExistence(timeout: 40) { return }
        }
    }

    private func allowReminders() {
        for label in ["允许", "Allow"] where self.system.buttons[label].waitForExistence(timeout: 4) { return self.system.buttons[label].tap() }
    }

    private func banner(_ text: String, _ name: String, _ seconds: TimeInterval = 90) {
        let found = self.system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        let there = found.waitForExistence(timeout: seconds)
        self.shot(there ? name : "failed")
        XCTAssertTrue(there, "没有提醒：\(text)")
    }

    /// How often the stand-in model has been asked. A request the stand-in drops is asked again.
    private func asked() -> Int {
        for _ in 0..<3 {
            let count = self.askedOnce()
            if count >= 0 { return count }
            sleep(2)
        }
        return -1
    }

    private func askedOnce() -> Int {
        let sent = self.expectation(description: "count")
        let line = NWConnection(host: "127.0.0.1", port: 28765, using: .tcp)
        line.start(queue: .global())
        line.send(content: Data("GET /model/count HTTP/1.0\r\n\r\n".utf8), completion: .contentProcessed { _ in })
        nonisolated(unsafe) var heard = Data()
        @Sendable func read() {
            line.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, done, error in
                heard.append(data ?? Data())
                // The Content-Type header also contains a semicolon. A split response needs another read.
                let complete = String(decoding: heard, as: UTF8.self).range(of: #"asked=[0-9]+;"#, options: .regularExpression) != nil
                if done || error != nil || complete { sent.fulfill() } else { read() }
            }
        }
        read()
        self.wait(for: [sent], timeout: 20)
        line.cancel()
        let answer = String(decoding: heard, as: UTF8.self)
        return Int(answer.components(separatedBy: "asked=").last?.components(separatedBy: ";").first ?? "") ?? -1
    }

    /// Polls a targeted element gently so waiting across WKWebView navigation or sheet presentation
    /// does not starve the simulator's main run loop.
    private func waitFor(_ element: XCUIElement, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if element.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        }
        return element.exists
    }

    private func waitForGone(_ element: XCUIElement, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if !element.exists { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        }
        return !element.exists
    }

    /// Reads the browser status bar by accessibility identifier so waiting across WKWebView navigation
    /// does not repeatedly snapshot the entire cross-process web DOM accessibility tree.
    private func seeStatus(_ text: String, _ seconds: TimeInterval = 120, line: UInt = #line) {
        let status = self.app.staticTexts["school-import-status"]
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if status.exists, status.label.contains(text) { return }
            RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        }
        self.shot("failed")
        XCTFail("没等到：\(text)", line: line)
    }

    /// Checks a review sheet row by identifier without walking the WKWebView DOM behind the sheet.
    private func seeReview(_ text: String, _ seconds: TimeInterval = 60, line: UInt = #line) {
        let row = self.app.staticTexts.matching(identifier: "question-review-row")
            .matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        if self.waitFor(row, timeout: seconds) { return }
        self.shot("failed")
        XCTFail("没等到：\(text)", line: line)
    }

    private func signInAtOtherSchool() {
        for attempt in 0..<3 {
            let userField = self.app.webViews.textFields["学号"]
            if attempt > 0, !userField.exists { return }
            if attempt == 0 { XCTAssertTrue(userField.waitForExistence(timeout: 120), "没等到：学号") }
            let needsFill = attempt == 0 || (userField.value as? String ?? "") != "20230001"
            if needsFill {
                self.fill("学号", "20230001")
                self.fill("密码", "pinkie-test")
            }
            self.dismissKeyboardTip()
            let submit = self.app.webViews.buttons["登 录"]
            XCTAssertTrue(submit.waitForExistence(timeout: 30), "没等到：登 录")
            submit.tap()
            if userField.waitForNonExistence(timeout: 20) { return }
        }
    }

    /// A school with no script of its own: found and read on its own, checked by the user, and watched.
    func testAnotherSchool() throws {
        XCUIDevice.shared.appearance = .light
        self.open("--no-classes", "--forget-school", "--stand-in-model")
        XCTAssertTrue(self.app.buttons["从学校导入"].waitForExistence(timeout: 60))
        let search = self.app.textFields["搜学校"]
        self.tap(self.app.buttons["从学校导入"]) { search.waitForExistence(timeout: 20) }
        XCTAssertTrue(search.waitForExistence(timeout: 120))
        self.focus(search)
        search.typeText("nosuchschool")
        let address = self.app.textFields["教务网址"]
        self.tap(self.see("其他学校")) { address.waitForExistence(timeout: 20) }
        XCTAssertTrue(address.waitForExistence(timeout: 120))
        self.focus(address)
        self.school("/model/slow")
        self.school("/model/refuse")
        address.typeText("http://127.0.0.1:28765/other/\n")
        self.signInAtOtherSchool()
        self.seeStatus("找到课表")
        self.shot("a1-reading")
        self.seeStatus("本周额度已用完")
        self.shot("a2-refused")
        let keepButton = self.app.buttons["存下来"]
        self.tap(self.app.buttons["重试"]) { self.waitFor(keepButton, timeout: 40) }
        XCTAssertTrue(self.waitFor(keepButton, timeout: 120), "没等到：核对一下")
        self.shot("a3-review")
        let saveButton = self.app.buttons["保存"]
        self.tap(keepButton) { self.waitFor(saveButton, timeout: 20) }
        XCTAssertTrue(self.waitFor(saveButton, timeout: 120), "没等到：时间和提醒")
        self.allowReminders()
        self.shot("a4-setup")
        self.tap(saveButton) { self.element("高等数学").waitForExistence(timeout: 20) }
        _ = self.see("教三-201")
        self.allowReminders()
        self.shot("a5-week")
        XCTAssertEqual(self.asked(), 2)

        // The page has not changed: the model is left alone.
        self.open("--look-now", "--stand-in-model")
        _ = self.see("高等数学")
        sleep(30)
        XCTAssertEqual(self.asked(), 2, "课表没变却调了模型")

        XCUIDevice.shared.appearance = .dark
        self.night = true
        self.school("/other/move")
        self.open("--look-now", "--stand-in-model")
        self.banner("课表有变动", "a6-changed")
        _ = self.see("点这里核对")
        self.shot("a7-changed-header")
        self.tap(self.app.buttons["课表有变动，点这里核对"]) { self.waitFor(keepButton, timeout: 60) }
        XCTAssertTrue(self.waitFor(keepButton, timeout: 120), "没等到：核对一下")
        self.seeReview("实验楼105")
        self.shot("a8-review-dark")
        self.tap(keepButton) { self.waitForGone(keepButton, timeout: 20) }
        let thisWeek = self.app.buttons.matching(NSPredicate(format: "label CONTAINS '本周'")).firstMatch
        self.tap(self.app.buttons["下一周"]) { thisWeek.waitForNonExistence(timeout: 20) }
        _ = self.see("实验楼105")
        self.shot("a9-week-moved-dark")

        self.open("--week-over", "--stand-in-model")
        self.banner("下周课表", "a10-week-ahead")

        self.school("/other/lock")
        self.open("--look-now", "--stand-in-model")
        self.banner("重新登录", "a11-signed-out")
        _ = self.see("教务系统要重新登录")
        self.shot("a12-signed-out-header")
        self.school("/other/unlock")
        XCUIDevice.shared.appearance = .light
    }

    func testImportAndReminder() throws {
        self.open("--no-classes", "--forget-school")
        XCTAssertTrue(self.app.buttons["从学校导入"].waitForExistence(timeout: 60))
        self.shot("t1-empty")

        // Nobody is at this address: said in Chinese, with a way to try again.
        self.openSchool(at: "http://127.0.0.1:8799/")
        _ = self.see("网页打不开")
        XCTAssertTrue(self.app.buttons["重试"].waitForExistence(timeout: 20))
        self.shot("t1b-unreachable")

        self.open("--no-classes", "--forget-school")
        XCTAssertTrue(self.app.buttons["从学校导入"].waitForExistence(timeout: 60))
        self.openSchool()
        _ = self.see("教务系统登录")
        self.shot("t2-school-sign-in")
        // The network drops while the classes are being read.
        self.school("/down")
        self.signIn(until: "网络不通")
        _ = self.see("网络不通，没有读到课表")
        self.shot("t2b-offline")
        self.school("/up")
        self.tap(self.app.buttons["重试"]) { self.element("2026-2027").waitForExistence(timeout: 30) }
        // Nothing to press: signed in is enough.
        self.tap(self.see("2026-2027")) { self.element("第一学期").waitForExistence(timeout: 20) }
        let term = self.see("第一学期")
        self.shot("t3-question")
        self.tap(term) { self.element("时间和提醒").waitForExistence(timeout: 20) }
        _ = self.see("时间和提醒")
        self.allowReminders()
        self.shot("t4-setup")
        self.tap(self.app.buttons["保存"]) { self.element("高等数学").waitForExistence(timeout: 20) }
        _ = self.see("高等数学")
        _ = self.see("教三-201")
        self.allowReminders()
        self.shot("t5-week")

        // The other colour sets: the section numbers still have to read over each picture.
        for light in ["pine", "mist", "iris"] {
            self.light = light
            for night in [false, true] {
                self.night = night
                self.open()
                _ = self.see("教三-201")
                self.shot("t5-week-\(light)" + (night ? "-night" : ""))
            }
        }
        self.night = false
        self.light = nil

        // The school moves a class and forgets the user: nobody types, and the change is announced.
        self.school("/move")
        self.school("/forget")
        self.open("--look-now")
        let moved = self.system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "实验楼105", "实验楼105")).firstMatch
        let told = moved.waitForExistence(timeout: 90)
        self.shot(told ? "t8-moved" : "failed")
        XCTAssertTrue(told, "调课没有提醒")
        _ = self.see("更新")
        // The header stops saying this week once the tap has landed; a second tap would skip a week.
        let thisWeek = self.app.buttons.matching(NSPredicate(format: "label CONTAINS '本周'")).firstMatch
        self.tap(self.app.buttons["下一周"]) { thisWeek.waitForNonExistence(timeout: 20) }
        _ = self.see("实验楼105")
        self.shot("t9-week-moved")

        self.open("--class-soon")
        self.tap(self.see("数据结构")) { self.element("周敏").waitForExistence(timeout: 20) }
        _ = self.see("周敏")
        self.shot("t6-class")
        XCUIDevice.shared.press(.home)
        let banner = self.system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "教四-308", "教四-308")).firstMatch
        let arrived = banner.waitForExistence(timeout: 260)
        if !arrived { self.shot("failed") }
        XCTAssertTrue(arrived, "上课提醒没有弹出")
        self.shot("t7-reminder")
    }
}
