import XCTest

/// No credentials, gateway, or live desktop: these gestures must work before sign-in.
@MainActor
final class WelcomeFlowTests: XCTestCase {
    private let app = XCUIApplication()

    private func record(_ label: String) {
        let shot = XCTAttachment(screenshot: self.app.screenshot())
        shot.name = "welcome-" + label
        shot.lifetime = .keepAlways
        self.add(shot)
    }

    private func waitFor(_ item: XCUIElement, _ name: String) {
        XCTAssertTrue(item.waitForExistence(timeout: 40), "没有显示：" + name)
        self.record(name)
    }

    func testWelcomeToSignIn() {
        self.continueAfterFailure = false
        self.app.terminate()
        self.app.launch()
        let headline = self.app.staticTexts["让自己的电脑，随身走。"]
        XCTAssertTrue(headline.waitForExistence(timeout: 60))
        self.record("intro")
        let start = headline.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
        let end = headline.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.5))
        start.press(forDuration: 0.12, thenDragTo: end)
        // A tap during the page turn is lost, and a slow simulator takes seconds to turn it.
        let turned = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: headline)
        XCTAssertEqual(XCTWaiter().wait(for: [turned], timeout: 40), .completed, "第一页没翻过去")
        for (note, frame) in [("试试轻点画面", "full"), ("向外甩或轻点，收成拉手", "small"), ("轻点拉手，回到大画面", "edge")] {
            let button = self.app.buttons[note]
            self.waitFor(button, frame)
            button.tap()
        }
        self.waitFor(self.app.buttons["试试轻点画面"], "restored")
        self.app.buttons["下一步"].tap()
        let control = self.app.buttons["练习模式 · 不操作电脑"]
        XCTAssertTrue(control.waitForExistence(timeout: 40))
        control.tap()
        let giveBack = self.app.buttons["练习模式 · 你正在操作"]
        self.waitFor(giveBack, "manual")
        giveBack.tap()
        self.waitFor(control, "returned")
        self.app.buttons["前往登录"].tap()
        self.waitFor(self.app.textFields["账号或邮箱"], "login")
    }
}
