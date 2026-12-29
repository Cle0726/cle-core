import XCTest

/// Walks through everything that moves under a finger while the screen is being recorded.
/// Each step prints "PINKIE-MARK name seconds" so the frames can be cut out of the recording.
/// Run by super-pinkie's phone-e2e-ios workflow with `record`, against its stand-in computer.
@MainActor
final class PinkieFeelTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() async throws {
        self.continueAfterFailure = true
        self.app = XCUIApplication()
        self.app.launchArguments += ["-pinkie.noStrongPassword", "YES", "-pinkie.letter.read", "YES"]
        self.addUIInterruptionMonitor(withDescription: "system permissions") { alert in
            for label in ["Allow", "OK", "允许", "好"] where alert.buttons[label].exists {
                alert.buttons[label].tap()
                return true
            }
            return false
        }
    }

    private func mark(_ name: String) { NSLog("PINKIE-MARK %@ %.3f", name, Date().timeIntervalSince1970) }

    private func there(_ element: XCUIElement, _ what: String, _ seconds: TimeInterval = 90) -> Bool {
        let found = element.waitForExistence(timeout: seconds)
        XCTAssertTrue(found, "没等到：\(what)")
        return found
    }

    private func dismissSavePassword(_ seconds: TimeInterval) {
        let later = NSPredicate(format: "label == 'Not Now' OR label == '以后'")
        let button = self.app.buttons.matching(later).firstMatch
        if button.waitForExistence(timeout: seconds), button.isHittable { return button.tap() }
        let outside = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(later).firstMatch
        if outside.exists { outside.tap() }
    }

    private func signIn(_ password: String) {
        let name = self.app.textFields["账号或邮箱"]
        guard self.there(name, "登录页") else { return }
        Thread.sleep(forTimeInterval: 3)
        name.tap()
        name.typeText("studio")
        let field = self.app.secureTextFields["密码"]
        field.tap()
        field.typeText(password)
    }

    private func say(_ text: String, mark: String? = nil) {
        let box = self.app.textViews.firstMatch.exists ? self.app.textViews.firstMatch : self.app.textFields.firstMatch
        box.tap()
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 5) { box.tap() }
        // A message that did not go through comes back into the box, and the box loses its placeholder name.
        if let left = box.value as? String, !left.isEmpty, left != "让 Pinkie 做点什么" {
            box.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
            box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: left.count))
        }
        box.typeText(text)
        let send = self.app.buttons["发送"]
        guard self.there(send, "发送键", 60) else { return }
        if let mark { self.mark(mark) }
        send.tap()
    }

    /// The stand-in computer can take minutes on a busy machine; what is said meanwhile would not go out.
    private func answered() {
        let stop = self.app.buttons["停止"]
        _ = stop.waitForExistence(timeout: 5)
        XCTAssertTrue(stop.waitForNonExistence(timeout: 240), "这一句一直没回完")
    }

    func testEverythingThatMoves() throws {
        self.app.launch()
        if self.app.buttons["跳过"].waitForExistence(timeout: 5) { self.app.buttons["跳过"].tap() }
        self.signIn("wrong-password")
        // Held down to show the squash; letting go gets the wrong-password shake.
        self.mark("press-and-shake")
        self.app.buttons["登录"].press(forDuration: 1.2)
        Thread.sleep(forTimeInterval: 3)

        self.app.terminate()
        self.app.launch()
        self.signIn("e2e-password")
        self.app.buttons["登录"].tap()
        self.dismissSavePassword(8)
        _ = self.there(self.app.buttons.matching(NSPredicate(format: "label CONTAINS '电脑在线'")).firstMatch, "电脑在线", 120)
        self.dismissSavePassword(3)
        self.app.tap()

        self.say("submit my work", mark: "send-and-rise")
        let open = self.app.buttons["查看"]
        if self.there(open, "确认卡", 300) {
            open.tap()
            let agree = self.app.buttons.matching(identifier: "发送")
            _ = self.there(self.app.buttons["不要"], "确认卡内容")
            self.mark("agree-pointer-spinner-tick")
            agree.allElementsBoundByIndex.last { $0.isHittable }?.tap()
            Thread.sleep(forTimeInterval: 4)
            self.answered()
        }

        // Enough lines that the first ones are well off the screen.
        // Long ones: with the keyboard away a handful of short lines fits on one screen.
        for n in 1...4 {
            self.say("note \(n) " + String(repeating: "one more line for the thread ", count: 12))
            self.answered()
        }
        let latest = self.app.buttons["回到最新"]
        XCTAssertFalse(latest.exists, "在最底下时不该有「回到最新」")
        // Dragging the thread down also puts the keyboard away.
        self.app.swipeDown(velocity: .fast)
        self.mark("latest-appears")
        self.app.swipeDown(velocity: .fast)
        if self.there(latest, "回到最新", 30) {
            Thread.sleep(forTimeInterval: 2)
            self.mark("latest-tapped")
            latest.tap()
            XCTAssertTrue(latest.waitForNonExistence(timeout: 30), "点完「回到最新」还在")
        }

        // The stand-in computer keeps working on this one, so the stop ring stays.
        self.say("use the computer", mark: "stop-ring")
        let stop = self.app.buttons["停止"]
        if self.there(stop, "停止键", 90) {
            Thread.sleep(forTimeInterval: 4)
            let said = self.app.descendants(matching: .any)["use the computer"].firstMatch
            XCTAssertTrue(said.exists, "刚说的话不在屏幕上")
            // The line about the work comes under it, so it ends well above the box.
            XCTAssertLessThan(said.frame.maxY + 24, stop.frame.minY, "刚说的话被输入框挡住了")
            self.mark("stopped")
            stop.tap()
            Thread.sleep(forTimeInterval: 4)
        }

        self.homeTour()
    }

    /// The everyday moves on the home screen, one after another, slow enough to cut apart.
    private func homeTour() {
        self.mark("tour-menu")
        // With sub-chats on the server the corner opens their drawer, and the menu is inside it.
        let rooms = self.app.buttons["子聊天"]
        if self.tapIfThere(rooms, 2) { self.pause() }
        if self.tapIfThere(self.app.buttons["菜单"]) { self.pause(); self.pushDrawerAway() }
        self.mark("tour-chats")
        if self.tapIfThere(self.app.buttons.matching(NSPredicate(format: "label CONTAINS '电脑在线'")).firstMatch) { self.pause(); self.pullDownSheet() }
        self.mark("tour-keyboard")
        let box = self.app.textViews.firstMatch.exists ? self.app.textViews.firstMatch : self.app.textFields.firstMatch
        if self.tapIfThere(box) { self.pause(); self.app.swipeDown(velocity: .slow); self.pause() }
        let latest = self.app.buttons["回到最新"]
        if latest.exists, latest.isHittable { latest.tap(); self.pause() }
        // The same walk on both sides of the change: sheets before, pages beside the chat after.
        for name in ["任务", "作品", "工作台", "记忆"] {
            _ = self.tapIfThere(self.app.buttons["展开工具栏"], 2)
            self.mark("tour-" + name)
            if self.tapIfThere(self.app.buttons[name], 2) {
                self.pause()
                if self.tapIfThere(self.app.buttons["聊天"], 2) { self.pause() } else { self.pullDownSheet() }
            }
        }
        self.mark("tour-timetable")
        _ = self.tapIfThere(self.app.buttons["展开工具栏"], 2)
        if self.tapIfThere(self.app.buttons["课表"]) { self.pause(); _ = self.tapIfThere(self.app.buttons["返回"]); self.pause() }
        self.mark("tour-screen")
        if self.tapIfThere(self.app.buttons["看电脑"]) { self.pause(); _ = self.tapIfThere(self.app.buttons["返回"]); self.pause() }
    }

    private func pause() { Thread.sleep(forTimeInterval: 1.6) }

    private func tapIfThere(_ element: XCUIElement, _ seconds: TimeInterval = 8) -> Bool {
        guard element.waitForExistence(timeout: seconds), element.isHittable else { return false }
        element.tap()
        return true
    }

    /// The menu goes back the way it came.
    private func pushDrawerAway() {
        let right = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5))
        let left = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5))
        right.press(forDuration: 0.05, thenDragTo: left)
        self.pause()
    }

    /// A sheet is taken away the way a finger does it.
    private func pullDownSheet() {
        let top = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.34))
        let bottom = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98))
        top.press(forDuration: 0.05, thenDragTo: bottom)
        Thread.sleep(forTimeInterval: 0.6)
        // A tall sheet needs a second pull.
        let rooms = self.app.buttons["子聊天"]
        let corner = rooms.exists ? rooms : self.app.buttons["菜单"]
        if !corner.isHittable { top.press(forDuration: 0.05, thenDragTo: bottom) }
        self.pause()
    }
}
