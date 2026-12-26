import Network
import XCTest

/// The timetable on its own: sign in to a stand-in school site (apps/shared/PinkieTimetable/fake_school.py on
/// port 8765), import, come back later, get reminded.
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

    private func open(_ arguments: String...) {
        self.app.terminate()
        self.app.launchArguments = ["--timetable"] + arguments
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
        for _ in 0..<3 {
            field.tap()
            let cursor = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
            if XCTWaiter.wait(for: [cursor], timeout: 10) == .completed { return }
        }
    }

    /// The simulator's keyboard tip would cover the page under it.
    private func dismissKeyboardTip() {
        let tip = self.app.buttons["Continue"]
        if tip.exists, tip.isHittable { tip.tap() }
    }

    private func openSchool() {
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
        address.typeText("http://127.0.0.1:8765/jwglxt/xtgl/index_initMenu.html\n")
    }

    /// Tells the stand-in school to do something, past the app.
    private func school(_ path: String) {
        let sent = self.expectation(description: path)
        let line = NWConnection(host: "127.0.0.1", port: 8765, using: .tcp)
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
    private func signIn() {
        for attempt in 0..<3 {
            // Signed in but slow: there is no form left to fill.
            if attempt > 0, !self.app.webViews.textFields["学号"].exists { return }
            self.fill("学号", "20230001")
            self.fill("密码", "pinkie-test")
            self.dismissKeyboardTip()
            self.see("登 录").tap()
            if self.element("2026-2027").waitForExistence(timeout: 40) { return }
        }
    }

    private func allowReminders() {
        for label in ["允许", "Allow"] where self.system.buttons[label].waitForExistence(timeout: 4) { return self.system.buttons[label].tap() }
    }

    func testImportAndReminder() throws {
        self.open("--no-classes")
        XCTAssertTrue(self.app.buttons["从学校导入"].waitForExistence(timeout: 60))
        self.shot("t1-empty")
        self.openSchool()
        _ = self.see("教务系统登录")
        self.shot("t2-school-sign-in")
        self.signIn()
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
