import XCTest

/// The reminder on a phone, against the stand-in of apps/shared/PinkieUpdate/stand_in.py on port 8766
/// (the app is built to sign in there too), and a second one on 8767 whose release is no newer than the app.
/// Only the update workflow runs this.
@MainActor
final class UpdateFlowTests: XCTestCase {
    private let app = XCUIApplication()

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    private func launch(reset: Bool, port: Int = 8766) {
        self.app.terminate()
        self.app.launchArguments = [
            "--update-url", "http://127.0.0.1:\(port)/releases",
            "-pinkie.noStrongPassword", "YES", "-pinkie.letter.read", "YES",
        ] + (reset ? ["--update-reset"] : [])
        self.app.launch()
    }

    /// The offer to keep the password and the question about notifications, which would cover the reminder.
    private func dismissSystemOffers() {
        let answers = NSPredicate(format: "label == 'Not Now' OR label == '以后' OR label == 'Allow' OR label == '允许'")
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 {
            let inside = self.app.buttons.matching(answers).firstMatch
            if inside.waitForExistence(timeout: 4), inside.isHittable {
                inside.tap()
                continue
            }
            let outside = system.buttons.matching(answers).firstMatch
            if outside.exists { outside.tap() }
        }
    }

    /// A tap made while the page is still settling is sometimes lost on a slow Mac: tap until the field has it.
    private func write(_ text: String, into field: XCUIElement) {
        let focused = NSPredicate(format: "hasKeyboardFocus == true")
        for _ in 0..<3 {
            field.tap()
            if XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: focused, object: field)], timeout: 5) == .completed {
                break
            }
        }
        field.typeText(text)
    }

    /// Signs in when the sign-in page is up; the session outlives restarts and the second run.
    private func signIn(_ title: XCUIElement) {
        let name = self.app.textFields["账号或邮箱"]
        guard name.waitForExistence(timeout: 20) else { return }
        // The name is written by hand when the page opens; wait for it to finish.
        Thread.sleep(forTimeInterval: 3)
        XCTAssertFalse(title.exists, "登录页上不该有提醒")
        self.write("studio", into: name)
        self.write("pinkie-test\n", into: self.app.secureTextFields["密码"])
        self.dismissSystemOffers()
    }

    func testReminderPutOffSwipeAndDownloadPage() {
        self.continueAfterFailure = false
        let title = self.app.staticTexts["新版本 2.5.60"]
        let open = self.app.buttons["下载"]

        self.launch(reset: true)
        self.signIn(title)
        XCTAssertTrue(title.waitForExistence(timeout: 60), "没有新版本提醒")
        Thread.sleep(forTimeInterval: 1)
        self.shot("1-reminder")

        // What changed is one tap further; pulled down, the reminder is still there.
        title.tap()
        let page = self.app.buttons["打开下载页"]
        XCTAssertTrue(page.waitForExistence(timeout: 10), "点提醒没有弹出更新内容")
        Thread.sleep(forTimeInterval: 1)
        self.shot("1b-what-changed")
        // A flick downwards; a slow Mac now and then delivers one as a drag that springs back.
        for _ in 0..<3 where page.exists {
            self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62)).press(
                forDuration: 0.05, thenDragTo: self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)),
                withVelocity: .fast, thenHoldForDuration: 0)
            _ = page.waitForNonExistence(timeout: 5)
        }
        XCTAssertFalse(page.exists, "面板没有收起")

        // Put off stays off, also after a restart.
        // The sheet's buttons leave the tree before it has finished closing, and a slow Mac drops a tap made
        // then: the card and its button are still there, untouched, afterwards. Say so and tap once more.
        let putOff = self.app.buttons["以后再说"]
        let free = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: putOff)
        XCTAssertEqual(XCTWaiter().wait(for: [free], timeout: 10), .completed, "提醒上的按键点不到")
        putOff.tap()
        if !title.waitForNonExistence(timeout: 5) {
            print("put off: the first tap was lost while the sheet was closing")
            putOff.tap()
        }
        XCTAssertTrue(title.waitForNonExistence(timeout: 5))
        self.shot("2-put-off")
        self.launch(reset: false)
        XCTAssertFalse(title.waitForExistence(timeout: 8), "同一版又弹了")

        self.launch(reset: true)
        XCTAssertTrue(title.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        let from = title.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -160)))
        XCTAssertTrue(title.waitForNonExistence(timeout: 5), "上划没有收起")
        self.shot("3-swiped-away")

        self.launch(reset: true)
        XCTAssertTrue(open.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        open.tap()
        let browser = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        XCTAssertTrue(browser.wait(for: .runningForeground, timeout: 40), "没有打开浏览器")
        Thread.sleep(forTimeInterval: 4)
        self.shot("4-download-page")
    }

    /// Runs after the test above, so the session is already there. The workflow checks that the app did ask.
    func testZNothingNewerIsNotMentioned() {
        self.continueAfterFailure = false
        let offer = self.app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '新版本'")).firstMatch
        self.launch(reset: true, port: 8767)
        self.signIn(offer)
        XCTAssertFalse(offer.waitForExistence(timeout: 10), "没有更新却弹了提醒")
        self.shot("5-nothing-newer")
    }
}
