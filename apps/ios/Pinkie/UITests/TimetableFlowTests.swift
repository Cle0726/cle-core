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

    private func openSchool() {
        self.app.buttons["从学校导入"].tap()
        let search = self.app.textFields["搜学校"]
        XCTAssertTrue(search.waitForExistence(timeout: 120))
        search.tap()
        // Not on the list: the general systems are.
        search.typeText("nosuchschool")
        self.see("正方教务").tap()
        let address = self.app.textFields["教务网址"]
        XCTAssertTrue(address.waitForExistence(timeout: 120))
        address.tap()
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
        let field = self.app.webViews.textFields[label].exists ? self.app.webViews.textFields[label] : self.app.webViews.secureTextFields[label]
        field.tap()
        // The password field turns into a hidden one when touched.
        self.app.typeText(text)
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
        self.fill("学号", "20230001")
        self.fill("密码", "pinkie-test")
        self.see("登 录").tap()
        // Nothing to press: signed in is enough.
        self.see("2026-2027").tap()
        let term = self.see("第一学期")
        self.shot("t3-question")
        term.tap()
        _ = self.see("时间和提醒")
        self.allowReminders()
        self.shot("t4-setup")
        self.app.buttons["保存"].tap()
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
        self.app.buttons["下一周"].tap()
        _ = self.see("实验楼105")
        self.shot("t9-week-moved")

        self.open("--class-soon")
        self.see("数据结构").tap()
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
