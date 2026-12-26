import XCTest

/// 临时复查用，不进主线：把页面和按键逐个走一遍，按前按后各截一张，记下有没有反应。
/// 电脑侧和 PinkieFlowTests 一样，由 super-pinkie 的 tools/phone-e2e/stack.mjs 起。
@MainActor
final class PinkieWalkTests: XCTestCase {
    private let app = XCUIApplication()
    private var rows: [[String: String]] = []
    private var page = ""
    private var count = 0

    override func setUp() async throws {
        self.continueAfterFailure = true
        self.app.launchArguments += ["-pinkie.noStrongPassword", "YES"]
        self.addUIInterruptionMonitor(withDescription: "system prompts") { alert in
            for label in ["Not Now", "以后", "允许", "Allow"] where alert.buttons[label].exists {
                alert.buttons[label].tap()
                return true
            }
            return false
        }
    }

    // MARK: 工具

    @discardableResult
    private func shot(_ name: String) -> String {
        self.count += 1
        let file = String(format: "%03d-%@-%@", self.count, self.page, name)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = file
        picture.lifetime = .keepAlways
        self.add(picture)
        return file
    }

    private func tree() -> String {
        self.app.debugDescription
            .replacingOccurrences(of: "0x[0-9a-f]+", with: "", options: .regularExpression)
            .components(separatedBy: "\n")
            .filter { $0.contains("label:") || $0.contains("value:") || $0.contains("Disabled") || $0.contains("Selected") }
            .joined(separator: "\n")
    }

    private func record(_ control: String, _ status: String, _ before: String = "", _ after: String = "", _ note: String = "") {
        self.rows.append(["page": self.page, "control": control, "status": status, "before": before, "after": after, "note": note])
        print("WALK [\(status)] \(self.page) · \(control) \(note)")
    }

    private func matches(_ format: String, _ text: String) -> XCUIElementQuery {
        self.app.descendants(matching: .any).matching(NSPredicate(format: format, text))
    }

    /// The topmost element with this exact label that can be tapped.
    private func find(_ label: String, contains: Bool = false, _ seconds: TimeInterval = 8) -> XCUIElement? {
        let format = contains ? "label CONTAINS %@" : "label == %@"
        let deadline = Date().addingTimeInterval(seconds)
        repeat {
            for query in [self.app.buttons.matching(NSPredicate(format: format, label)), self.matches(format, label)] {
                if query.firstMatch.exists, let hit = query.allElementsBoundByIndex.last(where: { $0.exists && $0.isHittable }) { return hit }
            }
            self.dismissSavePassword(0)
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < deadline
        return nil
    }

    private func there(_ text: String, _ seconds: TimeInterval = 10) -> Bool {
        self.matches("label CONTAINS %@", text).firstMatch.waitForExistence(timeout: seconds)
            || self.matches("value CONTAINS %@", text).firstMatch.exists
    }

    private func dismissSavePassword(_ seconds: TimeInterval = 3) {
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let later = NSPredicate(format: "label == 'Not Now' OR label == '以后'")
        let button = self.app.buttons.matching(later).firstMatch
        if button.waitForExistence(timeout: seconds), button.isHittable { return button.tap() }
        let outside = system.buttons.matching(later).firstMatch
        if outside.exists { outside.tap() }
        let tip = self.app.buttons["Continue"]
        if tip.exists, tip.isHittable { tip.tap() }
    }

    /// 按前截图 → 按 → 等一下 → 按后截图。
    @discardableResult
    private func act(_ control: String, _ target: XCUIElement? = nil, label: String? = nil, contains: Bool = false, expect: String? = nil, gone: String? = nil, settle: TimeInterval = 1.2, long: Bool = false, note: String = "", _ work: (() -> Void)? = nil) -> Bool {
        let element = target ?? label.flatMap { self.find($0, contains: contains) }
        let before = self.shot("\(control)-按前")
        let was = self.tree()
        if let work {
            work()
        } else {
            guard let element, element.exists else {
                self.record(control, "找不到", before)
                return false
            }
            if !element.isEnabled { self.record(control, "按钮是灰的", before, "", note); return false }
            guard element.isHittable else {
                self.record(control, "点不到（被挡住或在屏幕外）", before, "", note)
                return false
            }
            if long { element.press(forDuration: 1.0) } else { element.tap() }
        }
        Thread.sleep(forTimeInterval: settle)
        let after = self.shot("\(control)-按后")
        var status = self.tree() != was ? "有反应" : "页面没变化"
        if let expect {
            status = self.there(expect) ? "正常" : "没到预期（\(expect)）"
            if status == "正常" { self.shot("\(control)-按后到位") }
        }
        if let gone {
            status = self.matches("label == %@", gone).firstMatch.waitForNonExistence(timeout: 8) ? (expect == nil ? "正常" : status) : "没到预期（应消失 \(gone)）"
        }
        self.record(control, status, before, after, note)
        return !status.hasPrefix("没到预期")
    }

    private func tapIf(_ label: String, contains: Bool = false, _ seconds: TimeInterval = 8, settle: TimeInterval = 1) {
        if let element = self.find(label, contains: contains, seconds) {
            element.tap()
            Thread.sleep(forTimeInterval: settle)
        }
    }

    private func point(_ x: CGFloat, _ y: CGFloat) -> XCUICoordinate {
        self.app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    private func closeSheet() {
        self.point(0.5, 0.12).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.98), withVelocity: .fast, thenHoldForDuration: 0)
        Thread.sleep(forTimeInterval: 1.2)
    }

    private func pullSheetDown() {
        self.point(0.5, 0.32).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.98), withVelocity: .fast, thenHoldForDuration: 0)
        Thread.sleep(forTimeInterval: 1.2)
    }

    private func relaunch() {
        self.app.terminate()
        self.app.launch()
        _ = self.app.buttons["菜单"].waitForExistence(timeout: 30)
        _ = self.there("电脑在线", 60)
        Thread.sleep(forTimeInterval: 2)
        self.dismissSavePassword(0)
    }

    private func type(_ element: XCUIElement?, _ text: String) {
        guard let element, element.exists else { return }
        element.tap()
        if !self.app.keyboards.firstMatch.waitForExistence(timeout: 3) {
            self.dismissSavePassword(2)
            element.tap()
        }
        element.typeText(text)
    }

    private func composer() -> XCUIElement {
        let field = self.app.textFields["让 Pinkie 做点什么"]
        return field.exists ? field : self.app.textViews.firstMatch
    }

    private func say(_ text: String) {
        self.type(self.composer(), text)
        self.dismissSavePassword(1)
        self.tapIf("发送", 8)
    }

    /// Results as run annotations, readable on the run page.
    private func annotate(_ kind: String, _ lines: [String]) {
        var chunks = [""]
        for line in lines {
            if chunks[chunks.count - 1].count + line.count > 3500 { chunks.append("") }
            chunks[chunks.count - 1] += line.replacingOccurrences(of: "\n", with: " ") + "\n"
        }
        for (number, chunk) in chunks.prefix(9).enumerated() where !chunk.isEmpty {
            let body = chunk.replacingOccurrences(of: "%", with: "%25").replacingOccurrences(of: "\r", with: "%0D")
                .replacingOccurrences(of: "\n", with: "%0A")
            print("::\(kind) title=WALK \(number + 1)::\(body)")
        }
    }

    private func finish() {
        let good = ["正常", "有反应"]
        let line = { (row: [String: String]) in "\(row["page"] ?? "") | \(row["control"] ?? "") | \(row["status"] ?? "") \(row["note"] ?? "")" }
        self.annotate("error", self.rows.filter { !good.contains($0["status"] ?? "") }.map(line))
        self.annotate("notice", self.rows.filter { good.contains($0["status"] ?? "") }.map(line))
        let data = (try? JSONSerialization.data(withJSONObject: self.rows, options: [.prettyPrinted, .sortedKeys])) ?? Data()
        let report = XCTAttachment(string: String(decoding: data, as: UTF8.self))
        report.name = "results-\(self.name.components(separatedBy: " ").last?.dropLast() ?? "walk")"
        report.lifetime = .keepAlways
        self.add(report)
    }

    private func signInIfNeeded() {
        if self.app.buttons["跳过"].waitForExistence(timeout: 5) { self.app.buttons["跳过"].tap() }
        if self.app.buttons["菜单"].waitForExistence(timeout: 5) { return }
        let name = self.app.textFields["账号或邮箱"]
        guard name.waitForExistence(timeout: 30) else { return }
        self.type(name, "studio")
        self.type(self.app.secureTextFields["密码"], "e2e-password\n")
        self.dismissSavePassword(8)
        _ = self.there("电脑在线", 90)
        self.dismissSavePassword(2)
    }

    // MARK: 走一遍

    func testWalk() throws {
        defer { self.finish() }
        self.app.launch()

        self.page = "01-首启引导"
        if self.app.buttons["下一步"].waitForExistence(timeout: 30) {
            self.shot("第1页")
            self.act("下一步", label: "下一步", expect: "边聊，边看")
            self.act("练习面板第1下", label: "试试轻点画面", expect: "收成拉手")
            self.act("练习面板第2下", label: "向外甩或轻点，收成拉手", expect: "轻点拉手")
            self.act("练习面板第3下", label: "轻点拉手，回到大画面", expect: "试试轻点")
            self.act("左滑翻页") { self.point(0.9, 0.66).press(forDuration: 0.05, thenDragTo: self.point(0.1, 0.66)) }
            self.act("接管练习第1下", label: "练习模式 · 不操作电脑", expect: "你正在操作")
            self.act("接管练习第2下", label: "练习模式 · 你正在操作", expect: "不操作电脑")
            self.act("上一步", label: "上一步", expect: "边聊，边看")
            self.act("下一步到第3页", label: "下一步", expect: "前往登录")
            self.act("前往登录", label: "前往登录", expect: "账号或邮箱", settle: 2.5)
        } else {
            self.record("首启引导", "找不到", self.shot("没有引导"))
        }

        self.page = "02-登录注册"
        Thread.sleep(forTimeInterval: 3)
        self.shot("登录页")
        self.act("空着点登录", label: "登录", settle: 3)
        self.type(self.app.textFields["账号或邮箱"], "studio")
        self.shot("键盘弹出时")
        self.type(self.app.secureTextFields["密码"], "wrong-password")
        self.act("密码错点登录", label: "登录", expect: "账号或密码不对", settle: 3)
        self.dismissSavePassword(1)
        self.act("忘记密码", label: "忘记密码", expect: "找回密码")
        self.type(self.app.textFields["邮箱"], "me@example.com")
        self.act("找回密码-发邮件", label: "发邮件", expect: "去邮箱里点链接", settle: 3)
        self.act("返回登录", label: "返回登录", expect: "欢迎回来")
        if self.app.buttons["注册"].waitForExistence(timeout: 8) {
            self.act("注册", label: "注册", expect: "邀请码")
            self.act("注册-上一步", label: "上一步", expect: "欢迎回来")
            self.act("注册(再进)", label: "注册", expect: "邀请码")
            self.type(self.app.textFields["邮箱"], "new@example.com")
            self.type(self.app.textFields["邀请码"], "PINKIE-TEST")
            self.shot("注册键盘弹出")
            self.act("发验证码", label: "发验证码", expect: "没收到？", settle: 3)
            self.act("重发倒计时", label: "秒", contains: true)
            self.act("去登录", label: "去登录", expect: "欢迎回来")
        }
        self.app.terminate()
        self.app.launch()
        self.signInIfNeeded()

        self.page = "03-首页"
        self.shot("首页")
        self.act("菜单", label: "菜单", expect: "使用引导")
        self.act("菜单-下拉关掉", gone: "使用引导") { self.pullSheetDown() }
        self.act("顶部名字", self.app.buttons.matching(NSPredicate(format: "label CONTAINS '手机记忆'")).firstMatch, expect: "新对话")
        self.pullSheetDown()
        self.act("看电脑", label: "看电脑", expect: "返回", settle: 3)
        self.shot("看电脑画面稳定")
        self.act("看电脑-返回", label: "返回", expect: "菜单", settle: 2)
        self.act("状态条「电脑在线」", label: "电脑在线", note: "看它打开什么")
        self.pullSheetDown()
        self.act("画面放大", label: "电脑画面", expect: "返回", settle: 3)
        self.tapIf("返回", settle: 2)
        self.act("收起电脑(箭头)", label: "收起电脑", expect: "展开电脑", settle: 1.5)
        self.act("展开电脑(箭头)", label: "展开电脑", expect: "收起电脑", settle: 1.5)
        if let desk = self.find("电脑画面") {
            let start = desk.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            self.act("上滑画面收起", expect: "展开电脑", settle: 1.5) {
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -200)))
            }
            if let row = self.find("电脑在线", 3) {
                let from = row.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
                self.act("下滑状态条展开", expect: "收起电脑", settle: 1.5) {
                    from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 200)))
                }
            }
        }
        self.act("接管", label: "接管", expect: "交还", settle: 4)
        self.act("交还", label: "交还", expect: "接管", settle: 3)
        self.act("接管页-返回", label: "返回", expect: "菜单", settle: 2)
        self.act("空对话-查看历史会话", label: "查看历史会话", expect: "新对话")
        self.pullSheetDown()

        self.page = "04-底部工具栏和输入框"
        for (name, expect) in [("任务", "工作台"), ("作品", "工作台"), ("记忆", "新增记忆")] {
            self.act("工具栏-\(name)", label: name, expect: expect, settle: 2)
            self.closeSheet()
        }
        self.act("工具栏-课表", label: "课表", settle: 2)
        self.relaunch()
        self.act("收起工具栏", label: "收起工具栏", expect: "展开工具栏")
        self.act("展开工具栏", label: "展开工具栏", expect: "收起工具栏")
        self.act("加图片或文件", label: "加图片或文件", expect: "图片")
        self.act("图片", label: "图片", settle: 3)
        self.relaunch()
        self.act("加图片或文件(再开)", label: "加图片或文件", expect: "文件")
        self.act("文件", label: "文件", settle: 3)
        self.relaunch()
        self.act("空着点发送", label: "发送", note: "应当是灰的")
        self.composer().tap()
        Thread.sleep(forTimeInterval: 1.5)
        self.shot("键盘弹出首页")
        self.composer().typeText("hello")
        self.shot("打字时")
        self.relaunch()

        self.page = "05-聊天"
        self.say("tell me slowly")
        Thread.sleep(forTimeInterval: 2)
        self.shot("回复中")
        self.act("停止", label: "停止", gone: "停止", settle: 3, note: "回复中点停止")
        Thread.sleep(forTimeInterval: 2)
        self.say("long answer")
        _ = self.there("最后一段", 90)
        self.shot("长回复")
        self.act("上滑看旧消息") {
            self.point(0.5, 0.55).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.9))
            self.point(0.5, 0.55).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.9))
        }
        self.act("回到最新", label: "回到最新", contains: true, gone: "回到最新")
        self.say("submit my work")
        _ = self.find("查看", 120)
        self.shot("确认卡")
        self.act("确认卡-查看", label: "查看", expect: "contest@example.com")
        self.act("确认卡-不要", label: "不要", expect: "不同意")
        self.act("确认卡-返回", label: "返回", expect: "不要")
        self.act("确认卡-发送", label: "发送", gone: "不要", settle: 3)
        _ = self.there("作品已经发出去了", 120)
        self.shot("发送后接着做")
        self.say("submit my work")
        _ = self.find("查看", 120)
        self.act("确认卡页-下拉关掉", gone: "不要") { self.tapIf("查看"); self.pullSheetDown() }
        self.tapIf("查看", settle: 1.5)
        self.tapIf("不要")
        self.act("不同意", label: "不同意", gone: "不同意", settle: 3)
        Thread.sleep(forTimeInterval: 5)
        self.say("pick for me")
        _ = self.find("视频", 120)
        self.shot("提问卡")
        self.act("提问卡-直接选视频", label: "视频", contains: true, gone: "自己回答", settle: 3)
        Thread.sleep(forTimeInterval: 4)
        self.say("pick for me")
        _ = self.find("自己回答", 120)
        self.act("提问卡-自己回答", label: "自己回答", expect: "发送")
        self.act("提问页-选海报", label: "海报", contains: true, note: "选中要看得出来")
        self.act("提问页-发送", label: "发送", gone: "自己回答", settle: 3)
        Thread.sleep(forTimeInterval: 4)
        self.say("make a file")
        _ = self.there("文件写好了", 120)
        self.shot("写文件后")

        self.page = "06-小窗和接管页"
        self.relaunch()
        self.say("use the computer")
        let small = self.find("电脑小窗口", 90)
        self.record("电脑小窗口自己出来", small == nil ? "没到预期" : "正常", self.shot("小窗"))
        if let small {
            let from = small.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            self.act("小窗拖到左边") { from.press(forDuration: 0.1, thenDragTo: self.point(0.1, 0.55), withVelocity: .slow, thenHoldForDuration: 0.1) }
            if let again = self.find("电脑小窗口", 5) {
                let at = again.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
                self.act("小窗甩到右边缘") { at.press(forDuration: 0.05, thenDragTo: self.point(0.99, 0.45), withVelocity: .fast, thenHoldForDuration: 0) }
                self.act("拉手-拉回电脑小窗", label: "拉回电脑小窗", expect: "电脑小窗口", settle: 1.5)
            }
            self.act("点小窗放大", label: "电脑小窗口", expect: "返回", settle: 2)
        }
        if self.find("返回", 3) == nil { self.tapIf("看电脑", settle: 3) }
        self.shot("接管页进来时")
        Thread.sleep(forTimeInterval: 8)
        self.shot("接管页8秒后")
        self.act("更多", label: "更多")
        self.act("聚焦", label: "聚焦", settle: 2)
        self.act("整屏", label: "整屏", settle: 2)
        self.act("横屏", label: "横屏", settle: 3)
        self.tapIf("更多", 2)
        self.act("竖屏", label: "竖屏", settle: 3)
        self.tapIf("更多", 2)
        self.act("接管", label: "接管", expect: "交还", settle: 4)
        self.act("键盘", label: "键盘", expect: "打到电脑上", settle: 2)
        for name in ["保存", "撤销", "复制", "回车", "Esc"] {
            self.act("快捷键-\(name)", label: name, settle: 1.5)
        }
        self.type(self.app.textFields["在电脑上打字"], "hello-from-phone")
        self.shot("接管打字键盘弹出")
        self.act("打到电脑上", label: "打到电脑上", settle: 2)
        self.act("收起键盘面板", label: "收起", gone: "打到电脑上")
        self.act("点画面(接管中)") { self.point(0.5, 0.5).tap() }
        self.act("交还", label: "交还", expect: "接管", settle: 3)
        self.act("返回", label: "返回", expect: "菜单", settle: 2)
        if self.find("收起画面", 5) != nil { self.act("小窗-收起画面", label: "收起画面", gone: "电脑小窗口") }
        self.tapIf("停止", 3, settle: 2)

        self.page = "07-菜单"
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.shot("菜单")
        self.act("个人资料卡片", label: "个人资料 ›", contains: true, expect: "返回菜单", settle: 2)
        self.shot("个人资料态")
        self.act("返回菜单", label: "返回菜单", contains: true, expect: "个人资料 ›", settle: 2)
        if self.find("升级", 3) != nil {
            self.act("升级", label: "升级", expect: "四种档位", settle: 2.5)
            self.shot("档位页")
            self.act("档位-未开放购买", label: "未开放购买", contains: true, settle: 1.5)
            self.act("档位-空着兑换", label: "兑换", expect: "请填写兑换码")
            self.type(self.app.textFields["输入兑换码"], "WRONG-CODE")
            self.shot("兑换码键盘弹出")
            self.act("档位-错码兑换", label: "兑换", settle: 3)
            self.act("档位-关闭", label: "关闭", expect: "菜单", settle: 2)
        }
        self.tapIf("菜单", settle: 2)
        self.act("完全访问-开", self.app.switches["完全访问"], settle: 3)
        self.act("完全访问-关", self.app.switches["完全访问"], settle: 3)
        self.act("每日早晚报-切换", self.app.switches["每日早晚报"], settle: 3)
        self.act("每日早晚报-再切换", self.app.switches["每日早晚报"], settle: 3)
        self.act("手机记忆", label: "手机记忆", expect: "新增记忆", settle: 2.5)
        self.closeSheet()
        self.tapIf("菜单", settle: 2)
        self.act("课表", label: "课表", settle: 2)
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.act("我的电脑", label: "我的电脑", expect: "返回", settle: 2)
        self.act("我的电脑-返回", label: "返回", expect: "菜单", settle: 2)
        for name in ["海风", "松雨", "鸢尾", "花笺"] {
            self.tapIf("菜单", settle: 2)
            if self.find("配色 · \(name)", 2) == nil && self.find(name, 2) == nil { self.point(0.5, 0.8).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.4)) }
            self.act("配色-\(name)", label: name, contains: true, settle: 2)
            self.pullSheetDown()
            self.shot("首页-\(name)")
        }
        self.tapIf("菜单", settle: 2)
        self.point(0.5, 0.8).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.3))
        self.act("首页背景-选取照片", label: "选取照片", settle: 3)
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.point(0.5, 0.8).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.2))
        self.act("使用引导", label: "使用引导", expect: "下一步", settle: 2)
        self.act("引导-下一步", label: "下一步")
        self.act("引导-下一步2", label: "下一步")
        self.act("引导-回到首页", label: "回到首页", expect: "菜单", settle: 3)

        self.page = "08-个人资料"
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.tapIf("个人资料 ›", contains: true, settle: 3)
        self.shot("资料读完后")
        self.act("更换头像", label: "更换头像", settle: 3)
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.tapIf("个人资料 ›", contains: true, settle: 3)
        self.type(self.app.textFields["昵称"], "abc")
        self.shot("昵称键盘弹出")
        self.act("放弃更改", label: "放弃更改", expect: "重新读取", settle: 2)
        self.type(self.app.textFields["昵称"], "x")
        self.act("保存资料", label: "保存资料", expect: "已保存到这台电脑", settle: 3)
        for style in ["简洁", "分步", "自动"] {
            self.act("回复风格-\(style)", label: style)
        }
        self.point(0.5, 0.8).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.2))
        self.shot("资料页往下")
        self.act("资料页-退出登录", label: "退出登录", expect: "退出当前账号")
        self.act("退出确认-取消", label: "取消", gone: "从这台手机退出当前账号？")

        self.page = "09-手机记忆"
        self.relaunch()
        self.tapIf("记忆", settle: 2.5)
        self.shot("空列表")
        self.act("新增记忆", label: "新增记忆", expect: "新增手机记忆")
        for kind in ["称呼", "习惯", "决定", "事实", "参考", "偏好"] {
            self.act("类型-\(kind)", label: kind, settle: 0.8)
        }
        self.act("置顶开关", self.app.switches["置顶优先参考"])
        self.act("空着点保存", label: "保存", note: "应当灰")
        let field = self.app.textFields["记忆内容（不存密码或密钥）"]
        self.type(field.exists ? field : self.app.textViews["记忆内容（不存密码或密钥）"], "prefer-short-replies")
        self.shot("记忆键盘弹出")
        self.act("保存", label: "保存", expect: "prefer-short-replies", settle: 3)
        self.act("点记忆卡片", label: "prefer-short-replies", contains: true, expect: "编辑手机记忆")
        self.act("删除这条记忆", label: "删除这条记忆", expect: "确认删除")
        self.act("不删", label: "不删", gone: "确认删除")
        let memoryText = "记忆内容（不存密码或密钥）"
        self.type(self.app.textFields[memoryText].exists ? self.app.textFields[memoryText] : self.app.textViews[memoryText], "x")
        self.act("改了字再下滑", expect: "编辑手机记忆") { self.closeSheet() }
        if !self.there("编辑手机记忆", 1) {
            self.relaunch()
            self.tapIf("记忆", settle: 2.5)
            self.tapIf("prefer-short-replies", contains: true)
        }
        self.act("编辑页-取消", label: "取消", expect: "新增记忆")
        self.act("清空", label: "清空", expect: "清空全部")
        self.act("清空-取消", label: "取消", expect: "新增记忆")
        self.tapIf("prefer-short-replies", contains: true)
        self.tapIf("删除这条记忆")
        self.act("确认删除", label: "确认删除", gone: "确认删除", settle: 3)
        self.tapIf("新增记忆")
        self.type(field.exists ? field : self.app.textViews["记忆内容（不存密码或密钥）"], "likes-tea")
        self.tapIf("保存", settle: 3)
        self.type(self.app.textFields["搜索手机记忆"], "zzzz")
        Thread.sleep(forTimeInterval: 2)
        self.record("搜索没有结果", self.there("没有找到匹配", 3) ? "正常" : "没到预期", self.shot("搜不到"))
        self.relaunch()
        self.tapIf("记忆", settle: 2.5)
        self.act("清空(再)", label: "清空", expect: "清空全部")
        self.act("清空全部", label: "清空全部", expect: "还没有手机记忆", settle: 3)

        self.page = "10-对话列表"
        self.relaunch()
        let title = self.app.buttons.matching(NSPredicate(format: "label CONTAINS '手机记忆' OR label CONTAINS '电脑记忆'")).firstMatch
        title.tap()
        Thread.sleep(forTimeInterval: 2)
        self.shot("列表")
        self.act("新对话", label: "新对话", expect: "查看历史会话", settle: 2)
        self.say("hello new chat")
        _ = self.there("知道了", 90)
        Thread.sleep(forTimeInterval: 2)
        title.tap()
        Thread.sleep(forTimeInterval: 2)
        let row = self.app.buttons.matching(NSPredicate(format: "(label BEGINSWITH '手机记忆 · ' OR label BEGINSWITH '电脑记忆 · ') AND NOT (label CONTAINS '主对话')")).firstMatch
        if row.waitForExistence(timeout: 10) {
            self.act("长按对话", row, expect: "改名", long: true)
            self.act("改名", label: "改名", expect: "保存")
            let name = self.app.textFields["名字"]
            if name.exists {
                name.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
                name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40) + "renamed-chat")
            }
            self.act("改名中下滑", expect: "保存") { self.closeSheet() }
            self.act("改名-保存", label: "保存", expect: "renamed-chat", settle: 3)
            if let renamed = self.find("renamed-chat", contains: true, 5) {
                self.act("长按改过名的", renamed, expect: "删除", long: true)
                self.act("删除", label: "删除", expect: "确定删除")
                self.act("删除-取消", label: "取消", gone: "删除后找不回来，确定删除吗？")
                if let again = self.find("renamed-chat", contains: true, 5) {
                    again.press(forDuration: 1.0)
                    self.tapIf("删除")
                    self.act("删除-确认", label: "删除", settle: 3)
                }
            }
        } else {
            self.record("长按对话", "找不到", self.shot("没有可长按的行"))
        }
        self.act("手机主对话", label: "手机主对话 · 手机记忆", expect: "菜单", settle: 2)
        title.tap()
        Thread.sleep(forTimeInterval: 2)
        self.act("电脑主对话", label: "电脑主对话 · 电脑记忆", expect: "电脑记忆", settle: 2)

        self.page = "11-工作台"
        self.relaunch()
        self.tapIf("任务", settle: 5)
        self.shot("任务页")
        self.act("刷新", label: "刷新", settle: 3)
        if self.find("查看本轮", contains: true, 3) != nil {
            self.act("查看本轮作品", label: "查看本轮", contains: true, expect: "仅看本轮", settle: 2)
            self.act("仅看本轮-显示全部", label: "仅看本轮", contains: true, gone: "仅看本轮 · 显示全部作品")
        }
        self.act("页签-作品", label: "作品", settle: 2)
        if let item = self.find("版本 ", contains: true, 5) {
            self.act("打开作品", item, expect: "版本", settle: 5)
            self.shot("作品预览")
            self.tapIf("Done", 3)
            self.tapIf("完成", 2)
            self.act("预览文件", label: "预览文件", settle: 3)
            self.tapIf("Done", 3)
            self.tapIf("完成", 2)
            self.act("存储到文件", label: "存储到文件", settle: 3)
            self.tapIf("Cancel", 3)
            self.tapIf("取消", 2)
            self.act("作品-分享", label: "分享", settle: 3)
            self.pullSheetDown()
            self.act("返回作品", label: "返回作品", settle: 2)
        } else {
            self.record("打开作品", "找不到", self.shot("没有作品"))
        }
        self.act("页签-摘录", label: "摘录", expect: "回复", settle: 2)
        for name in ["回复", "附件", "全部"] {
            self.act("摘录筛选-\(name)", label: name, settle: 1)
        }
        let picks = self.app.buttons.matching(NSPredicate(format: "label CONTAINS 'Pinkie' OR label BEGINSWITH '我'"))
        if picks.count > 1 {
            self.act("摘录-选第一条", picks.element(boundBy: 0), expect: "清空 1 项")
            self.act("摘录-复制", label: "复制", expect: "已复制")
            self.act("摘录-分享", label: "分享", settle: 3)
            self.pullSheetDown()
            self.act("摘录-清空", label: "清空 1 项", gone: "清空 1 项")
        } else {
            self.record("摘录-选一条", "找不到", self.shot("没有可选"))
        }
        self.relaunch()
        self.tapIf("任务", settle: 5)
        self.act("接管电脑", label: "接管电脑", expect: "返回", settle: 4)
        if self.find("交还", 3) != nil { self.act("工作台接管后-交还", label: "交还", expect: "接管", settle: 3) }
        self.tapIf("返回", 3, settle: 2)

        self.page = "12-退出登录"
        self.relaunch()
        self.tapIf("菜单", settle: 2)
        self.point(0.5, 0.8).press(forDuration: 0.05, thenDragTo: self.point(0.5, 0.2))
        self.act("菜单-退出登录", label: "退出登录", expect: "退出当前账号", settle: 2)
        self.act("确认退出", label: "退出登录", expect: "账号或邮箱", settle: 4)
    }

    /// 录屏时跑：开合面板、收起电脑、看电脑、小窗。
    func testMotion() throws {
        self.app.launch()
        self.signInIfNeeded()
        Thread.sleep(forTimeInterval: 3)
        self.dismissSavePassword(0)
        self.tapIf("菜单", settle: 2)
        self.pullSheetDown()
        self.tapIf("任务", settle: 2)
        self.closeSheet()
        self.tapIf("记忆", settle: 2)
        self.closeSheet()
        self.tapIf("收起电脑", settle: 1.5)
        self.tapIf("展开电脑", settle: 1.5)
        self.tapIf("收起工具栏", 3, settle: 1.5)
        self.tapIf("展开工具栏", 3, settle: 1.5)
        self.tapIf("电脑画面", 3, settle: 2.5)
        self.tapIf("返回", 3, settle: 2)
        self.tapIf("看电脑", settle: 2.5)
        self.tapIf("返回", 3, settle: 2)
        self.say("use the computer")
        if let small = self.find("电脑小窗口", 90) {
            Thread.sleep(forTimeInterval: 1.5)
            let from = small.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            from.press(forDuration: 0.1, thenDragTo: self.point(0.1, 0.55), withVelocity: .slow, thenHoldForDuration: 0.1)
            Thread.sleep(forTimeInterval: 1.5)
            if let again = self.find("电脑小窗口", 5) {
                again.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.05, thenDragTo: self.point(0.99, 0.45), withVelocity: .fast, thenHoldForDuration: 0)
                Thread.sleep(forTimeInterval: 1.5)
                self.tapIf("拉回电脑小窗", settle: 1.5)
            }
        }
        self.tapIf("停止", 3, settle: 2)
    }
}
