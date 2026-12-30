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
        // The simulator's keyboard tip would cover half the page.
        let tip = self.app.buttons["Continue"]
        if tip.exists, tip.isHittable { tip.tap() }
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        self.add(picture)
    }

    private func see(_ text: String, _ seconds: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let found = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        let deadline = Date().addingTimeInterval(seconds)
        var there = found.waitForExistence(timeout: min(seconds, 8))
        while !there, Date() < deadline {
            self.dismissSavePassword(0)
            let left = deadline.timeIntervalSinceNow
            guard left > 0 else { break }
            there = found.waitForExistence(timeout: min(left, 8))
        }
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到：\(text)", file: file, line: line)
        return found
    }

    private func say(_ text: String) {
        let box = self.app.textViews.firstMatch.exists ? self.app.textViews.firstMatch : self.app.textFields["让 Pinkie 做点什么"]
        XCTAssertTrue(box.waitForExistence(timeout: 20), "没有聊天输入框")
        box.tap()
        // The offer to save the password can also come before the typing, and keeps the keyboard away.
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 5) {
            self.dismissSavePassword(3)
            box.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            _ = self.app.keyboards.firstMatch.waitForExistence(timeout: 5)
        }
        box.typeText(text)
        // iOS can offer to save the password this late, on top of the send button.
        self.dismissSavePassword(2)
        let send = self.app.buttons["发送"]
        send.tap()
        // The words are still in the box: the tap landed on that offer.
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false OR NOT (value CONTAINS %@)", text), object: box)
        if XCTWaiter.wait(for: [gone], timeout: 5) != .completed {
            self.dismissSavePassword(5)
            if send.exists, send.isHittable { send.tap() }
        }
    }

    /// Buttons, not words: a second run still has the first run's messages on screen.
    private func appears(_ button: String, _ seconds: TimeInterval = 150, file: StaticString = #filePath, line: UInt = #line) {
        let wanted = self.app.buttons[button].firstMatch
        let deadline = Date().addingTimeInterval(seconds)
        var there = wanted.exists
        while !there, Date() < deadline {
            self.dismissSavePassword(0)
            // The offer swallowed the tap on send and the words are still waiting.
            let send = self.app.buttons["发送"]
            if send.exists, send.isHittable, send.isEnabled { send.tap() }
            there = wanted.waitForExistence(timeout: 3)
        }
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到按钮：\(button)", file: file, line: line)
    }

    private func leaves(_ button: String, file: StaticString = #filePath, line: UInt = #line) {
        let gone = self.app.buttons[button].firstMatch.waitForNonExistence(timeout: 150)
        if !gone { self.shot("failed") }
        XCTAssertTrue(gone, "按钮还在：\(button)", file: file, line: line)
    }

    private func dismissSavePassword(_ seconds: TimeInterval = 5) {
        // System prompts (notifications, Save Password) can stack on top of each other and belong to SpringBoard.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let prompts = NSPredicate(format: "label == 'Not Now' OR label == '以后' OR label == 'Allow' OR label == '允许'")
        for attempt in 0..<3 {
            let wait: TimeInterval = attempt == 0 ? seconds : 1
            let button = self.app.buttons.matching(prompts).firstMatch
            if button.waitForExistence(timeout: wait), button.isHittable {
                button.tap()
                continue
            }
            let outside = system.buttons.matching(prompts).firstMatch
            if outside.waitForExistence(timeout: attempt == 0 ? min(wait, 2) : 0.5) {
                outside.tap()
                continue
            }
            break
        }
    }

    /// Where the computer has side chats, the menu sits at the foot of their list.
    private func openMenu() {
        let rooms = self.app.buttons["子聊天"]
        let menu = self.app.buttons["菜单"]
        if rooms.waitForExistence(timeout: 5) {
            rooms.tap()
            if !menu.waitForExistence(timeout: 10), rooms.exists, rooms.isHittable {
                rooms.tap()
            }
        }
        XCTAssertTrue(menu.waitForExistence(timeout: 20), "没有打开菜单按钮")
        menu.tap()
    }

    /// Four tiers and the code field; a wrong code says why. Ends back on the open menu.
    private func plans(_ upgrade: XCUIElement) {
        upgrade.tap()
        _ = self.see("兑换码")
        self.shot("7-plans")
        let code = self.app.textFields["输入兑换码"]
        self.focusAndType(code, "not-a-code\n")
        _ = self.see("兑换码不对")
        self.shot("8-wrong-code")
        let back = self.app.buttons["返回"].firstMatch
        back.tap()
        _ = back.waitForNonExistence(timeout: 20)
        self.openMenu()
    }

    /// A chat of its own, so a second run is not answered by the first run's lines.
    private func newChat() {
        // The list opens from the title above the conversation.
        self.app.buttons.matching(NSPredicate(format: "label CONTAINS '电脑在线'")).firstMatch.tap()
        let sheetRow = self.app.buttons["手机主对话 · 手机记忆"].firstMatch
        let fresh = self.app.buttons.matching(NSPredicate(format: "label == '新对话'"))
        XCTAssertTrue(fresh.firstMatch.waitForExistence(timeout: 30), "对话列表没打开")
        // A row can carry the same name; the button is below the rows.
        fresh.allElementsBoundByIndex.last { $0.isHittable }?.tap()
        XCTAssertTrue(sheetRow.waitForNonExistence(timeout: 30), "对话列表没关上")
        // Let the room slide-in and keyboard settle so the next tap hits the composer, not the pill above it.
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// The start of the reply is on screen before its last line has been said.
    private func replyShowsAsItIsWritten() {
        self.say("tell me slowly")
        let first = self.see("开头一句", 60)
        let sofar = first.label + (first.value as? String ?? "")
        self.shot("5a-writing")
        _ = self.see("最后一句", 90)
        // The run is over, so nothing is cut off by what comes next.
        _ = self.see("电脑在线", 60)
        self.shot("5b-written")
        // As on Android: a core that does not stream yet is only reported, unless the run asks for it.
        let live = !sofar.contains("最后一句")
        print(live ? "✓ 回复边写边显示" : "· 回复是写完才一次出来的（内核还没带边写边显示）")
        if ProcessInfo.processInfo.environment["LIVE_REPLY"] == "true" { XCTAssertTrue(live, "回复没有边写边显示") }
    }

    /// Server maintenance: every connection drops for 40 s, then 10 s of 502. Nobody touches the phone.
    private func comesBackAfterMaintenance() throws {
        // The test stack reads commands from a pipe and writes the answer when the service is back.
        let work = URL(fileURLWithPath: ProcessInfo.processInfo.environment["PINKIE_E2E_WORK"] ?? "/tmp/phone-e2e")
        let reply = work.appendingPathComponent("reply.json")
        try? FileManager.default.removeItem(at: reply)
        let pipe = try FileHandle(forWritingTo: work.appendingPathComponent("in"))
        try pipe.write(contentsOf: Data("outage 40\n".utf8))
        try pipe.close()
        _ = self.see("正在连接电脑", 40)
        self.shot("5c-outage")
        let deadline = Date().addingTimeInterval(90)
        while !FileManager.default.fileExists(atPath: reply.path), Date() < deadline { Thread.sleep(forTimeInterval: 1) }
        XCTAssertTrue(FileManager.default.fileExists(atPath: reply.path), "服务器没恢复")
        // The computer tries again within 15 s; the slow simulator needs some room on top.
        _ = self.see("电脑在线", 60)
        _ = self.see("最后一句")
        self.shot("5d-back")
        self.say("are you back")
        _ = self.see("我回来了", 90)
    }

    private func focusAndType(_ box: XCUIElement, _ text: String) {
        box.tap()
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 5) {
            self.dismissSavePassword(1)
            box.coordinate(withNormalizedOffset: CGVector(dx: 0.72, dy: 0.5)).tap()
            _ = self.app.keyboards.firstMatch.waitForExistence(timeout: 5)
        }
        box.typeText(text)
    }

    private func type(_ field: String, _ text: String) {
        let box = self.app.textFields[field]
        XCTAssertTrue(box.waitForExistence(timeout: 30), "没有输入框：\(field)")
        self.focusAndType(box, text)
    }

    /// Taps at the end of what is there, so deleting takes all of it.
    private func empty(_ field: String) {
        let box = self.app.textFields[field]
        box.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 30))
    }

    /// Every step of signing up and of asking for a new password, against the stand-in service; no mail is sent.
    private func signUpTour() {
        let door = self.app.buttons["注册"]
        guard door.waitForExistence(timeout: 10) else { return }
        door.tap()
        Thread.sleep(forTimeInterval: 1)
        self.type("邮箱", "taken@example.com")
        self.type("邀请码", "PINKIE-TEST")
        self.shot("9-signup-email")
        self.app.buttons["发验证码"].tap()
        _ = self.see("没收到？")
        self.type("验证码", "zzzzzz")
        let secret = self.app.secureTextFields["密码"]
        XCTAssertTrue(secret.waitForExistence(timeout: 15), "没有密码输入框")
        secret.tap()
        // iOS may offer to make the password up.
        let own = self.app.buttons.matching(NSPredicate(format: "label == 'Choose My Own Password' OR label == '选取我自己的密码'")).firstMatch
        if own.waitForExistence(timeout: 3) {
            own.tap()
            secret.tap()
        }
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 5) {
            secret.coordinate(withNormalizedOffset: CGVector(dx: 0.72, dy: 0.5)).tap()
            _ = self.app.keyboards.firstMatch.waitForExistence(timeout: 5)
        }
        secret.typeText("e2e-password")
        // With the keyboard up the button must still be there.
        self.shot("10-signup-keyboard")
        let go = self.app.buttons["注册并登录"]
        XCTAssertTrue(go.isHittable, "键盘挡住了注册按钮")
        // It lights up a moment after the last letter; a tap on the grey button does nothing.
        let lit = self.expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: go)
        self.wait(for: [lit], timeout: 20)
        go.tap()
        let wrong = self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '验证码不对'")).firstMatch
        if !wrong.waitForExistence(timeout: 12), go.exists, go.isEnabled {
            go.tap()
        }
        _ = self.see("验证码不对")
        self.shot("11-signup-wrong-code")
        self.empty("验证码")
        self.app.textFields["验证码"].typeText("a1B2c3")
        self.app.buttons["注册并登录"].tap()
        _ = self.see("注册过了")
        self.shot("12-signup-taken")
        self.app.buttons["忘记密码"].tap()
        XCTAssertTrue(self.app.buttons["发邮件"].waitForExistence(timeout: 20), "找回密码页没打开")
        self.shot("13-forgot")
        self.app.buttons["发邮件"].tap()
        _ = self.see("去邮箱里点链接")
        self.shot("14-forgot-sent")
        self.app.buttons["返回登录"].tap()
        self.empty("账号或邮箱")
    }

    /// Runs after the walk-through (by name) and only takes pictures of the letter pages, with the same
    /// things written down as in the Android pictures.
    func testZLetterPages() throws {
        self.app.launchArguments += ["-pinkie.noStrongPassword", "YES", "-pinkie.letter.read", "YES", "-pinkie.light", "folio"]
        self.app.launch()
        let name = self.app.textFields["账号或邮箱"]
        if name.waitForExistence(timeout: 20) {
            Thread.sleep(forTimeInterval: 3)
            self.focusAndType(name, "studio")
            let password = self.app.secureTextFields["密码"]
            self.focusAndType(password, "e2e-password\n")
            self.dismissSavePassword(5)
        }
        _ = self.see("电脑在线", 90)
        _ = self.app.activityIndicators.firstMatch.waitForNonExistence(timeout: 90)
        self.app.tap()
        self.dismissSavePassword(3)

        self.openMenu()
        let entry = self.app.buttons["待办"]
        XCTAssertTrue(entry.waitForExistence(timeout: 30), "菜单里没有待办")
        self.shot("t0-menu")
        entry.tap()
        XCTAssertTrue(self.app.buttons["返回"].waitForExistence(timeout: 30), "待办页没打开")
        self.clearTodos()
        Thread.sleep(forTimeInterval: 2)
        self.shot("t1-empty")

        self.tapWhenThere("记一件")
        XCTAssertTrue(self.app.buttons["保存"].waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        self.shot("t2-new")
        self.write("Math homework", day: "今天")
        let others: [(String, String?)] = [
            ("Pay dorm fee", "明天"), ("Physics lab report with all raw data tables and the error analysis part", "明天"),
            ("Club signup form", "明天"), ("Return library book", nil),
        ]
        for (title, day) in others {
            self.tapWhenThere("记一件")
            self.write(title, day: day)
        }
        Thread.sleep(forTimeInterval: 2)
        self.shot("t3-list")

        self.tapWhenThere("做完了")
        XCTAssertTrue(self.app.buttons["撤销"].waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        self.shot("t4-done")
        self.tapWhenThere("撤销")
        Thread.sleep(forTimeInterval: 2)

        self.app.buttons["todo-lead"].tap()
        XCTAssertTrue(self.app.buttons["删除"].waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1)
        self.shot("t5-edit")
        self.app.buttons["保存"].tap()
        XCTAssertTrue(self.app.buttons["删除"].waitForNonExistence(timeout: 30))

        // Left as it was found, so the next run starts from an empty page.
        self.clearTodos()
        self.app.buttons["返回"].tap()
        XCTAssertTrue(self.app.buttons["返回"].waitForNonExistence(timeout: 30), "待办页没关上")
        self.shot("t6-back")

        self.postShots()
        self.memoryShots()
        self.profileShots()
        self.deskShots()
        // Deletions reach the computer within one sync.
        Thread.sleep(forTimeInterval: 40)
    }

    /// The pages after the first only take pictures: one that does not show up is noted and left.
    private func softTap(_ label: String) -> Bool {
        let button = self.app.buttons[label].firstMatch
        guard button.waitForExistence(timeout: 20), button.isHittable else {
            self.shot("failed-" + label)
            return false
        }
        button.tap()
        return true
    }

    private func postShots() {
        self.openMenu()
        guard self.softTap("打开早晚报") else { return }
        Thread.sleep(forTimeInterval: 4)
        let toggle = self.app.switches["每日早晚报"].firstMatch
        var turnedOn = false
        if toggle.waitForExistence(timeout: 10), (toggle.value as? String) == "0" {
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            turnedOn = true
            Thread.sleep(forTimeInterval: 4)
        }
        self.shot("b1-post")
        if self.softTap("brief-morning") {
            Thread.sleep(forTimeInterval: 2)
            self.shot("b2-clock")
            _ = self.softTap("取消")
        }
        Thread.sleep(forTimeInterval: 1)
        if self.softTap("现在送") {
            Thread.sleep(forTimeInterval: 1)
            self.shot("b3-choose")
        }
        if turnedOn, toggle.exists, (toggle.value as? String) == "1" {
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
            Thread.sleep(forTimeInterval: 2)
        }
        _ = self.softTap("返回")
        _ = self.app.buttons["返回"].waitForNonExistence(timeout: 30)
    }

    private func memoryShots() {
        self.openMenu()
        guard self.softTap("手机记忆") else { return }
        Thread.sleep(forTimeInterval: 2)
        if self.app.buttons["清空"].exists, self.softTap("清空") { _ = self.softTap("清空全部") }
        Thread.sleep(forTimeInterval: 2)
        self.shot("m1-empty")
        guard self.softTap("新增记忆") else { return }
        Thread.sleep(forTimeInterval: 1)
        self.shot("m2-new")
        for (words, pinned) in [("offline note", false), ("论文导师是周老师，周三下午在办公室", true)] {
            if pinned, !self.softTap("新增记忆") { break }
            let field = self.app.textFields["记什么"].exists ? self.app.textFields["记什么"] : self.app.textViews["记什么"]
            guard field.waitForExistence(timeout: 20) else { break }
            self.focusAndType(field, words)
            if pinned {
                let pin = self.app.switches["置顶优先参考"]
                if pin.exists { pin.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap() }
            }
            guard self.softTap("保存") else { break }
            _ = self.app.buttons["保存"].waitForNonExistence(timeout: 30)
        }
        Thread.sleep(forTimeInterval: 2)
        self.shot("m3-list")
        if self.softTap("清空") {
            Thread.sleep(forTimeInterval: 1)
            self.shot("m4-clear")
            _ = self.softTap("清空全部")
        }
        Thread.sleep(forTimeInterval: 1)
        _ = self.softTap("聊天")
    }

    private func profileShots() {
        self.openMenu()
        let entry = self.app.buttons["menu-profile"].firstMatch
        guard entry.waitForExistence(timeout: 20) else { return }
        entry.tap()
        Thread.sleep(forTimeInterval: 2)
        self.shot("p1-profile")
        _ = self.softTap("返回")
        _ = self.app.buttons["返回"].waitForNonExistence(timeout: 30)
    }

    private func deskShots() {
        guard self.softTap("工作台") else { return }
        Thread.sleep(forTimeInterval: 3)
        self.shot("w1-desk")
        if self.softTap("作品") {
            Thread.sleep(forTimeInterval: 2)
            self.shot("w2-works")
        }
        _ = self.softTap("聊天")
    }

    private func tapWhenThere(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = self.app.buttons[label].firstMatch
        let there = button.waitForExistence(timeout: 30)
        if !there { self.shot("failed") }
        XCTAssertTrue(there, "没等到按钮：\(label)", file: file, line: line)
        button.tap()
    }

    /// Fills the open editor and saves it.
    private func write(_ title: String, day: String?) {
        XCTAssertTrue(self.app.buttons["保存"].waitForExistence(timeout: 30), "编辑卡没打开")
        let field = self.app.textFields["什么事"].exists ? self.app.textFields["什么事"] : self.app.textViews["什么事"]
        XCTAssertTrue(field.waitForExistence(timeout: 30), "没有输入框")
        self.focusAndType(field, title)
        if let day { self.tapWhenThere(day) }
        self.tapWhenThere("保存")
        XCTAssertTrue(self.app.buttons["保存"].waitForNonExistence(timeout: 30), "编辑卡没关上")
    }

    /// Finished ones are put back first: only an open one can be opened and deleted.
    private func clearTodos() {
        let done = self.app.buttons["todo-done-head"]
        for _ in 0..<40 {
            let lead = self.app.buttons["todo-lead"]
            if lead.exists {
                lead.tap()
                self.tapWhenThere("删除")
                XCTAssertTrue(self.app.buttons["删除"].waitForNonExistence(timeout: 30))
                continue
            }
            let back = self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH '放回去 '")).firstMatch
            if back.exists {
                back.tap()
            } else if done.exists {
                done.tap()
            } else {
                return
            }
            Thread.sleep(forTimeInterval: 1)
        }
    }

    func testSignInCardsAndTakingOver() throws {
        self.app.launchArguments += ["-pinkie.noStrongPassword", "YES"]
        self.app.launch()
        let next = self.app.buttons["下一步"]
        if next.waitForExistence(timeout: 5) {
            Thread.sleep(forTimeInterval: 1)
            next.tap()
            let practice = self.app.buttons["试试轻点画面"]
            if !practice.waitForExistence(timeout: 12), next.exists, next.isHittable {
                next.tap()
            }
            // A slow simulator takes seconds to turn each page; a tap before it has turned is lost.
            XCTAssertTrue(practice.waitForExistence(timeout: 40))
            next.tap()
            let enter = self.app.buttons["前往登录"]
            if !enter.waitForExistence(timeout: 12), next.exists, next.isHittable {
                next.tap()
            }
            XCTAssertTrue(enter.waitForExistence(timeout: 40))
            enter.tap()
        }
        let name = self.app.textFields["账号或邮箱"], password = self.app.secureTextFields["密码"]
        XCTAssertTrue(name.waitForExistence(timeout: 60))
        // The name is written by hand when the page opens; wait for it to finish.
        Thread.sleep(forTimeInterval: 3)
        self.shot("0-signin")
        self.signUpTour()
        self.focusAndType(name, "studio")
        self.focusAndType(password, "e2e-password\n")
        self.dismissSavePassword(5)
        _ = self.see("电脑在线", 90)
        self.dismissSavePassword(2)
        // Not the chat still loading.
        _ = self.app.activityIndicators.firstMatch.waitForNonExistence(timeout: 90)
        self.app.tap()
        self.dismissSavePassword(3)
        self.shot("1-home")

        self.say("submit my work")
        // The Intel simulator is slow: a card can take over a minute to arrive.
        self.appears("查看")
        // Let the arrival spring settle above the composer before tapping and taking the shot.
        Thread.sleep(forTimeInterval: 1)
        self.shot("2-card")
        let openCard = self.app.buttons["查看"].firstMatch
        openCard.tap()
        if !self.app.buttons["不要"].waitForExistence(timeout: 15), openCard.exists, openCard.isHittable {
            openCard.tap()
        }
        XCTAssertTrue(self.app.buttons["不要"].waitForExistence(timeout: 30), "确认卡没展开")
        _ = self.see("contest@example.com")
        self.shot("3-card-open")
        self.app.buttons.matching(identifier: "发送").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        self.leaves("不要")
        _ = self.see("作品已经发出去了", 150)
        self.shot("4-approved")

        self.say("pick for me")
        self.appears("视频")
        self.shot("4a-question")
        let video = self.app.buttons["视频"].firstMatch
        video.tap()
        // A sent choice greys the card at once. Still lit after 10 s: the tap never arrived, and the log says so.
        if !video.waitForNonExistence(timeout: 10), video.exists, video.isEnabled {
            print("PINKIE-MARK 点按没送进去，再点一次：视频")
            self.shot("4a-tap-lost")
            video.tap()
        }
        self.leaves("视频")
        _ = self.see("那就先做视频。", 150)
        self.shot("4b-answered")

        self.app.buttons["看电脑"].tap()
        _ = self.see("接管")
        // A black page with a spinner is not the computer's screen.
        let picture = self.app.descendants(matching: .any).matching(NSPredicate(format: "label == '电脑画面' AND value == '有画面'")).firstMatch
        let arrived = picture.waitForExistence(timeout: 90)
        self.shot(arrived ? "5-screen" : "failed")
        XCTAssertTrue(arrived, "没等到电脑画面")
        self.app.buttons["返回"].tap()

        self.newChat()
        self.replyShowsAsItIsWritten()
        try self.comesBackAfterMaintenance()

        self.openMenu()
        _ = self.see("退出登录")
        // Only a test stack that serves membership shows the usage cell.
        let upgrade = self.app.buttons["升级"]
        let member = upgrade.waitForExistence(timeout: 15)
        self.shot("6-menu")
        if member { self.plans(upgrade) }
        self.app.buttons["退出登录"].tap()
        self.tapWhenThere("确认退出")
        XCTAssertTrue(name.waitForExistence(timeout: 30))
    }
}
