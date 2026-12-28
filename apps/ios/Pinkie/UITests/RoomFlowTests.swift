import XCTest

/// Side chats against the real core started by super-pinkie's tools/phone-e2e/stack.mjs: opened by the
/// main chat, entered from its links, pulled back with a finger, two at work at once, and tidied up.
@MainActor
final class RoomFlowTests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws {
        self.continueAfterFailure = false
    }

    private func shot(_ name: String) {
        let tip = self.app.buttons["Continue"]
        if tip.exists, tip.isHittable { tip.tap() }
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    private func wait(_ element: XCUIElement, _ what: String, _ seconds: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        let there = element.waitForExistence(timeout: seconds)
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到：\(what)", file: file, line: line)
    }

    private func see(_ text: String, _ seconds: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        let found = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        self.wait(found, text, seconds, file: file, line: line)
    }

    private func dismissSavePassword(_ seconds: TimeInterval) {
        let later = NSPredicate(format: "label == 'Not Now' OR label == '以后'")
        for owner in [self.app, XCUIApplication(bundleIdentifier: "com.apple.springboard")] {
            let button = owner.buttons.matching(later).firstMatch
            if button.waitForExistence(timeout: seconds), button.isHittable { return button.tap() }
        }
    }

    private func say(_ text: String) {
        let box = self.app.textViews.firstMatch.exists ? self.app.textViews.firstMatch : self.app.textFields["让 Pinkie 做点什么"]
        box.tap()
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 5) {
            self.dismissSavePassword(3)
            box.tap()
        }
        box.typeText(text)
        self.dismissSavePassword(1)
        self.app.buttons["发送"].tap()
    }

    private func signIn() {
        self.app.launchArguments += ["-pinkie.noStrongPassword", "YES"]
        self.app.launch()
        let next = self.app.buttons["下一步"]
        if next.waitForExistence(timeout: 5) {
            next.tap()
            // A slow simulator takes seconds to turn each page; a tap before it has turned is lost.
            _ = self.app.buttons["试试轻点画面"].waitForExistence(timeout: 40)
            next.tap()
            let enter = self.app.buttons["前往登录"]
            _ = enter.waitForExistence(timeout: 40)
            enter.tap()
        }
        let name = self.app.textFields["账号或邮箱"], password = self.app.secureTextFields["密码"]
        self.wait(name, "登录页", 60)
        Thread.sleep(forTimeInterval: 3)
        name.tap()
        name.typeText("studio")
        password.tap()
        password.typeText("e2e-password\n")
        self.dismissSavePassword(5)
        self.see("电脑在线", 90)
        _ = self.app.activityIndicators.firstMatch.waitForNonExistence(timeout: 90)
        self.app.tap()
        self.dismissSavePassword(3)
    }

    private func row(_ name: String) -> XCUIElement {
        self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    }

    private func openDrawer() {
        self.app.buttons["子聊天"].tap()
        self.wait(self.row("主对话"), "子聊天列表")
        Thread.sleep(forTimeInterval: 0.8)
    }

    private func closeDrawer() {
        // What is left of the page at the right edge.
        self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
        self.wait(self.app.buttons["子聊天"], "列表关上")
    }

    private func backToMain() {
        let title = self.app.buttons.matching(NSPredicate(format: "label == '港赛' OR label == '作业' OR label == 'trip'")).firstMatch
        title.tap()
        self.wait(self.app.buttons["子聊天"], "回到主对话")
        self.see("电脑在线")
    }

    private func pull(to x: CGFloat) {
        let from = self.app.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.45))
        from.press(forDuration: 0.05, thenDragTo: self.app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.45)), withVelocity: .slow, thenHoldForDuration: 0.6)
    }

    func testSideChats() {
        self.signIn()
        self.wait(self.app.buttons["子聊天"], "左上角的子聊天入口", 60)

        self.say("new room")
        let link = self.app.links.matching(NSPredicate(format: "label CONTAINS '港赛'")).firstMatch
        self.wait(link, "回答里的子聊天链接", 150)
        self.shot("r1-main-link")
        link.tap()
        self.wait(self.app.buttons["港赛"], "子聊天标题")
        self.shot("r2-room")

        self.say("work slowly")
        self.see("正在", 30)
        self.shot("r3-waiting")
        self.see("写初稿", 150)
        self.shot("r4-answered")
        // Let go early: it stays. Then all the way.
        self.pull(to: 0.3)
        self.wait(self.app.buttons["港赛"], "没拖够，还在子聊天")
        self.pull(to: 0.95)
        self.wait(self.app.buttons["子聊天"], "边缘滑动回主对话")
        self.shot("r5-back")

        self.say("homework room")
        let second = self.app.links.matching(NSPredicate(format: "label CONTAINS '作业'")).firstMatch
        self.wait(second, "第二个子聊天", 150)
        second.tap()
        self.say("work slowly")
        self.backToMain()
        self.openDrawer()
        self.row("港赛").tap()
        self.say("work slowly")
        self.backToMain()
        self.openDrawer()
        self.see("在干活")
        self.shot("r6-two-working")
        self.closeDrawer()
        self.say("room progress")
        self.see("现在有这些", 150)
        self.shot("r7-progress")

        self.openDrawer()
        self.app.buttons["＋ 新开子聊天"].tap()
        let field = self.app.textFields["名字"]
        self.wait(field, "起名字")
        XCTAssertTrue(self.app.keyboards.firstMatch.waitForExistence(timeout: 10), "键盘没有直接弹出")
        self.shot("r8-naming")
        field.typeText("trip")
        self.app.buttons["创建"].tap()
        self.wait(self.app.buttons["trip"], "建好直接进去")
        self.shot("r9-created")
        self.app.buttons["帮我理一下下一步"].tap()
        self.see("知道了", 60)
        self.shot("r9b-opened")
        self.backToMain()
        self.openDrawer()
        let search = self.app.textFields["搜索"]
        search.tap()
        search.typeText("trip")
        self.wait(self.row("trip"), "搜得到")
        self.shot("r10-search")
        search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4) + "\n")

        self.row("trip").press(forDuration: 1)
        self.wait(self.app.buttons["改名"], "长按出操作")
        self.shot("r11-actions")
        self.app.buttons["改名"].tap()
        let name = self.app.textFields["名字"]
        self.wait(name, "改名框")
        name.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 24) + "travel")
        self.app.buttons["保存"].tap()
        self.wait(self.row("travel"), "改名")
        self.row("travel").press(forDuration: 1)
        self.app.buttons["归档"].tap()
        let folded = self.row("已归档 · 1")
        self.wait(folded, "归档收在底部")
        self.shot("r12-archived")
        folded.tap()
        self.row("travel").press(forDuration: 1)
        self.app.buttons["恢复"].tap()
        XCTAssertTrue(folded.waitForNonExistence(timeout: 30), "恢复以后归档里还有")
        self.row("travel").press(forDuration: 1)
        self.app.buttons["删除"].tap()
        self.see("删除后找不回来")
        self.shot("r13-delete")
        self.app.buttons["删除"].tap()
        XCTAssertTrue(self.row("travel").waitForNonExistence(timeout: 60), "删掉以后还在列表")
        self.shot("r14-deleted")
        self.closeDrawer()
    }
}
