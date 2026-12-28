import XCTest

/// The reminder on a phone, against the stand-in of apps/shared/PinkieUpdate/stand_in.py on port 8766
/// (the app is built to sign in there too). Only the update workflow runs this.
@MainActor
final class UpdateFlowTests: XCTestCase {
    private let app = XCUIApplication()

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    private func launch(reset: Bool) {
        self.app.terminate()
        self.app.launchArguments = [
            "--update-url", "http://127.0.0.1:8766/releases",
            "-pinkie.noStrongPassword", "YES", "-pinkie.letter.read", "YES",
        ] + (reset ? ["--update-reset"] : [])
        self.app.launch()
    }

    private func dismissSavePassword() {
        let later = NSPredicate(format: "label == 'Not Now' OR label == '以后'")
        let button = self.app.buttons.matching(later).firstMatch
        if button.waitForExistence(timeout: 5), button.isHittable { return button.tap() }
        let outside = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(later).firstMatch
        if outside.exists { outside.tap() }
    }

    private func signIn() {
        let name = self.app.textFields["账号或邮箱"]
        guard name.waitForExistence(timeout: 40) else { return }
        // The name is written by hand when the page opens; wait for it to finish.
        Thread.sleep(forTimeInterval: 3)
        name.tap()
        name.typeText("studio")
        let password = self.app.secureTextFields["密码"]
        password.tap()
        password.typeText("pinkie-test\n")
        self.dismissSavePassword()
    }

    func testReminderPutOffSwipeAndDownloadPage() {
        self.continueAfterFailure = false
        let title = self.app.staticTexts["新版本 2.5.60"]
        let open = self.app.buttons["打开下载页"]

        self.launch(reset: true)
        XCTAssertFalse(title.waitForExistence(timeout: 3), "登录页上不该有提醒")
        self.signIn()
        XCTAssertTrue(title.waitForExistence(timeout: 60), "没有新版本提醒")
        Thread.sleep(forTimeInterval: 1)
        self.shot("1-reminder")

        // Put off stays off, also after a restart.
        self.app.buttons["以后再说"].tap()
        XCTAssertTrue(title.waitForNonExistence(timeout: 5))
        self.shot("2-put-off")
        self.launch(reset: false)
        XCTAssertFalse(title.waitForExistence(timeout: 8), "同一版又弹了")

        self.launch(reset: true)
        XCTAssertTrue(title.waitForExistence(timeout: 30))
        title.swipeUp(velocity: .fast)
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
}
