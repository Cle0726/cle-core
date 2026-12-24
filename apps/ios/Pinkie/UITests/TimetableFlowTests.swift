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

    private func see(_ text: String, _ seconds: TimeInterval = 30, line: UInt = #line) -> XCUIElement {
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
        XCTAssertTrue(search.waitForExistence(timeout: 20))
        search.tap()
        search.typeText("zhengfang")
        self.see("正方教务").tap()
        let address = self.app.textFields["教务网址"]
        XCTAssertTrue(address.waitForExistence(timeout: 20))
        address.tap()
        address.typeText("http://127.0.0.1:8765/kb\n")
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
        self.see("登录教务").tap()
        _ = self.see("学生课表查询")
        self.app.buttons["导入课表"].tap()
        let start = self.app.buttons["好的，开始导入"]
        XCTAssertTrue(start.waitForExistence(timeout: 20))
        self.shot("t3-question")
        start.tap()
        _ = self.see("时间和提醒")
        self.allowReminders()
        self.shot("t4-setup")
        self.app.buttons["保存"].tap()
        _ = self.see("高等数学")
        _ = self.see("教三-201")
        self.allowReminders()
        self.shot("t5-week")

        // The school's sign-in has no expiry, yet outlives the app.
        self.open()
        self.app.buttons["更多"].tap()
        XCTAssertTrue(self.app.buttons["从学校导入"].waitForExistence(timeout: 20))
        self.openSchool()
        _ = self.see("学生课表查询")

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
