import XCTest

/// From signing in to operating the computer, against the real core started by super-pinkie's
/// tools/phone-e2e/stack.mjs on the same Mac.
@MainActor
final class PinkieFlowTests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        self.continueAfterFailure = false
        self.addUIInterruptionMonitor(withDescription: "system prompts") { alert in
            for label in ["Not Now", "以后", "允许", "Allow"] where alert.buttons[label].exists {
                alert.buttons[label].tap()
                return true
            }
            return false
        }
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    private func see(_ text: String, _ seconds: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let found = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        let there = found.waitForExistence(timeout: seconds)
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到：\(text)", file: file, line: line)
        return found
    }

    private func say(_ text: String) {
        let box = self.app.textViews.firstMatch.exists ? self.app.textViews.firstMatch : self.app.textFields["让 Pinkie 做点什么"]
        box.tap()
        box.typeText(text)
        self.app.buttons["发送"].tap()
    }

    private func dismissSavePassword(_ seconds: TimeInterval = 5) {
        let button = self.app.buttons.matching(NSPredicate(format: "label == 'Not Now' OR label == '以后'")).firstMatch
        if button.waitForExistence(timeout: seconds), button.isHittable { button.tap() }
    }

    /// Four tiers and the code field; a wrong code says why. Ends back on the open menu.
    private func plans(_ upgrade: XCUIElement) {
        upgrade.tap()
        _ = self.see("四种档位")
        self.shot("7-plans")
        let code = self.app.textFields["输入兑换码"]
        code.tap()
        code.typeText("not-a-code\n")
        _ = self.see("兑换码不对")
        self.shot("8-wrong-code")
        self.app.buttons["关闭"].tap()
        self.app.buttons["菜单"].tap()
    }

    func testSignInCardsAndTakingOver() throws {
        self.app.launch()
        let name = self.app.textFields["账号"], password = self.app.secureTextFields["密码"]
        XCTAssertTrue(name.waitForExistence(timeout: 60))
        self.shot("0-signin")
        name.tap()
        name.typeText("studio")
        password.tap()
        password.typeText("e2e-password\n")
        self.dismissSavePassword(5)
        _ = self.see("电脑在线", 90)
        self.dismissSavePassword(2)
        self.app.tap()
        self.shot("1-home")

        self.say("submit my work")
        _ = self.see("等你确认", 120)
        self.shot("2-card")
        self.app.buttons["查看"].tap()
        _ = self.see("contest@example.com")
        self.shot("3-card-open")
        self.app.buttons.matching(identifier: "发送").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        _ = self.see("作品已经发出去了", 120)
        self.shot("4-approved")

        self.app.buttons["看电脑"].tap()
        _ = self.see("接管")
        self.shot("5-screen")
        self.app.buttons["返回"].tap()
        self.app.buttons["菜单"].tap()
        _ = self.see("退出登录")
        // Only a test stack that serves membership shows the usage cell.
        let upgrade = self.app.buttons["升级"]
        let member = upgrade.waitForExistence(timeout: 15)
        self.shot("6-menu")
        if member { self.plans(upgrade) }
        self.app.buttons["退出登录"].tap()
        XCTAssertTrue(name.waitForExistence(timeout: 30))
    }
}
