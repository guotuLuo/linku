// Simulator only. scripts/ios-bridge.cjs creates a fresh workspace and serves
// its single-use invitation on the runner's loopback interface for this test.
import XCTest

final class PhoneUI: XCTestCase {
    private func fixture(_ name: String) async throws -> String {
        let url = URL(string: "http://127.0.0.1:19772/" + name)!
        let (data, response) = try await URLSession.shared.data(from: url)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "fixture \(name)")
        return String(decoding: data, as: UTF8.self)
    }

    @MainActor
    func testiPhone() async throws {
        continueAfterFailure = false
        let code = try await fixture("invitation")
        XCTAssertTrue(code.hasPrefix("linku1|http://127.0.0.1:"))
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-linkuAutomaticUpdates", "NO"]
        app.launch()
        func tap(_ element: XCUIElement, line: UInt = #line) {
            XCTAssertTrue(element.waitForExistence(timeout: 18), "Missing control at line \(line)", line: line)
            XCTAssertTrue(element.wait(for: \.isEnabled, toEqual: true, timeout: 24), "Control disabled at line \(line)", line: line)
            element.tap()
        }
        func checkUpdates(capture: Bool = false) async throws {
            tap(app.buttons["软件更新"].firstMatch)
            XCTAssertTrue(app.buttons["检查更新"].firstMatch.waitForExistence(timeout: 8))
            XCTAssertTrue(app.switches["自动检查更新"].firstMatch.waitForExistence(timeout: 8))
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "当前版本")).firstMatch.exists)
            if capture {
                try await Task.sleep(for: .milliseconds(400))
                _ = try await fixture("updates")
            }
            tap(app.buttons["完成"].firstMatch)
        }
        try await checkUpdates()
        tap(app.buttons["账号登录"].firstMatch)
        XCTAssertTrue(app.textFields["粘贴登录配置"].firstMatch.waitForExistence(timeout: 10))
        try await Task.sleep(for: .milliseconds(500))
        _ = try await fixture("sign-in")
        tap(app.buttons["取消"].firstMatch)
        tap(app.buttons["输入配对码"])
        let field = app.secureTextFields.firstMatch
        tap(field)
        field.typeText(code)
        tap(app.buttons["下一步"])
        tap(app.buttons["连接电脑"])
        let row = app.buttons["thread-整理项目的测试入口"]
        XCTAssertTrue(row.waitForExistence(timeout: 24))
        XCTAssertFalse(app.buttons["thread-隐藏的本机会话"].exists)
        let compose = app.buttons["新建会话"].firstMatch
        XCTAssertTrue(compose.waitForExistence(timeout: 8))
        XCTAssertTrue(compose.isHittable)
        XCTAssertGreaterThan(compose.frame.minY, app.buttons["刷新连接"].firstMatch.frame.maxY - 1)
        try await Task.sleep(for: .seconds(1))
        _ = try await fixture("sessions")
        tap(row)
        XCTAssertTrue(app.buttons["复制代码"].firstMatch.waitForExistence(timeout: 18), "Conversation did not present code")
        try await Task.sleep(for: .milliseconds(700))
        _ = try await fixture("conversation")
        _ = try await fixture("dark")
        try await Task.sleep(for: .seconds(2))
        _ = try await fixture("night")
        _ = try await fixture("light")
        // Simulate a relay restart with an open conversation. Check that
        // commands stay unavailable until a fresh sync, without re-pairing.
        let picker = app.buttons["model-picker"]
        XCTAssertTrue(picker.wait(for: \.isEnabled, toEqual: true, timeout: 45), "Offline before controlled outage")
        let paused = try await fixture("pause-relay")
        XCTAssertEqual(paused, "offline")
        XCTAssertTrue(picker.wait(for: \.isEnabled, toEqual: false, timeout: 45), "Model changes still enabled offline")
        XCTAssertTrue(app.buttons["复制代码"].firstMatch.exists, "Conversation lost while offline")
        let restarted = try await fixture("resume-relay")
        XCTAssertEqual(restarted, "started")
        XCTAssertTrue(picker.wait(for: \.isEnabled, toEqual: true, timeout: 50), "Phone did not reconnect")
        XCTAssertTrue(app.buttons["复制代码"].firstMatch.exists, "Lost conversation after relay restart")
        tap(picker)
        tap(app.buttons["retry-catalog"])
        tap(app.buttons["model-codex-pro"])
        XCTAssertTrue(app.staticTexts["快速模式"].firstMatch.waitForExistence(timeout: 8))
        try await Task.sleep(for: .milliseconds(600))
        _ = try await fixture("model")
        tap(app.buttons["apply-model"])
        let text = app.descendants(matching: .any)["composer"].firstMatch
        tap(text)
        text.typeText("Hello from iPhone")
        tap(app.buttons["发送"])
        let enqueue = app.buttons["排队"].firstMatch
        XCTAssertTrue(enqueue.waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons["停止"].firstMatch.waitForExistence(timeout: 6))
        tap(text)
        text.typeText("Guide now")
        tap(app.buttons["引导"].firstMatch)
        XCTAssertTrue(text.wait(for: \.isEnabled, toEqual: true, timeout: 15))
        tap(text)
        text.typeText("Queued note")
        tap(enqueue)
        let queueMenu = app.buttons["排队消息 1"].firstMatch
        XCTAssertTrue(queueMenu.waitForExistence(timeout: 10))
        _ = try await fixture("queue")
        tap(queueMenu)
        tap(app.buttons["编辑"].firstMatch)
        XCTAssertTrue(app.buttons["保存修改"].firstMatch.waitForExistence(timeout: 10))
        tap(app.buttons["保存修改"].firstMatch)
        XCTAssertTrue(queueMenu.waitForExistence(timeout: 10))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(queueMenu.waitForExistence(timeout: 12), "Queue lost after resuming")
        _ = try await fixture("finish-turn")
        XCTAssertTrue(app.staticTexts["排队消息已执行"].firstMatch.waitForExistence(timeout: 22))
        XCTAssertTrue(app.staticTexts["收到手机的续聊"].firstMatch.waitForExistence(timeout: 20))
        tap(app.navigationBars.buttons.firstMatch)
        _ = try await fixture("approve")
        tap(app.tabBars.buttons["待处理"])
        tap(app.buttons["thread-检查发布前的变更"])
        tap(app.buttons["查看并审批"])
        XCTAssertTrue(app.buttons["允许一次"].waitForExistence(timeout: 10))
        try await Task.sleep(for: .milliseconds(700))
        _ = try await fixture("review")
        let approve = app.buttons["允许一次"]
        XCTAssertTrue(approve.wait(for: \.isEnabled, toEqual: true, timeout: 15), "Approval is unavailable")
        approve.tap()
        XCTAssertTrue(app.staticTexts["审批已完成"].firstMatch.waitForExistence(timeout: 30), "No completion after approval")
        tap(app.buttons["turn-diff"].firstMatch)
        XCTAssertTrue(app.staticTexts["app.ts"].firstMatch.waitForExistence(timeout: 25), "No app.ts in approved diff")
        try await Task.sleep(for: .milliseconds(600))
        _ = try await fixture("diff")
        _ = try await fixture("dark")
        try await Task.sleep(for: .milliseconds(800))
        _ = try await fixture("nightdiff")
        _ = try await fixture("light")
        tap(app.segmentedControls.buttons["文件"])
        XCTAssertTrue(app.buttons["file-app.ts"].waitForExistence(timeout: 15))
        _ = try await fixture("files")
        tap(app.buttons["file-README.md"])
        XCTAssertTrue(app.buttons["保存到文件"].firstMatch.waitForExistence(timeout: 12))
        _ = try await fixture("preview")
        // iOS 26 can host the Files picker in a separate view service whose
        // buttons are not present in the application's accessibility tree.
        // Its confirmation sits in the same navigation row as the preview.
        let rowY = app.buttons["返回"].firstMatch.frame.midY - app.frame.minY
        let confirmPoint = app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: app.frame.width - 48, dy: rowY))
        tap(app.buttons["保存到文件"].firstMatch)
        let action = app.buttons.matching(NSPredicate(format: "label IN %@", ["存储", "保存", "Save"])).firstMatch
        let deadline = Date().addingTimeInterval(65)
        var confirmed = false
        while Date() < deadline {
            try await Task.sleep(for: .milliseconds(850))
            if action.exists, action.isHittable, action.isEnabled, abs(action.frame.midY - rowY) < 24 {
                _ = try await fixture("export")
                action.tap()
                confirmed = true
                break
            }
            if try await fixture("picker-ready") == "ready" {
                try await Task.sleep(for: .milliseconds(500))
                confirmPoint.tap()
                confirmed = true
                break
            }
        }
        guard confirmed else { return XCTFail("Files picker never became ready") }
        let saved = app.staticTexts["已保存到「文件」"]
        // On a slow simulator the first tap can land during the navigation
        // animation. Only retry while the active Files picker is still visible.
        if !saved.waitForExistence(timeout: 7), try await fixture("picker-ready") == "ready" {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.126)).tap()
        }
        guard saved.waitForExistence(timeout: 20) else {
            return XCTFail("File export did not finish")
        }
        tap(app.buttons["返回"].firstMatch)
        tap(app.segmentedControls.buttons["终端"])
        let input = app.descendants(matching: .any)["shell-command"].firstMatch
        tap(input)
        input.typeText("echo linku-$((6*7))")
        tap(app.buttons["执行命令"])
        tap(app.buttons["启动并执行"])
        let stop = app.buttons["stop-terminal"]
        XCTAssertTrue(stop.waitForExistence(timeout: 20), "Terminal did not start")
        let result = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "linku-42")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 25), "Missing command output")
        _ = try await fixture("terminal")
        XCTAssertTrue(stop.wait(for: \.isEnabled, toEqual: true, timeout: 15))
        tap(stop)
        let prompt = app.alerts["结束终端？"]
        XCTAssertTrue(prompt.waitForExistence(timeout: 15), "Missing terminal stop alert")
        tap(prompt.buttons["取消"])
        XCTAssertTrue(prompt.waitForNonExistence(timeout: 10))
        XCTAssertTrue(result.waitForExistence(timeout: 12), "Cancel must preserve terminal output")
        tap(stop)
        tap(prompt.buttons["结束终端"])
        XCTAssertTrue(app.staticTexts["未启动"].firstMatch.waitForExistence(timeout: 20), "Terminal not stopped")
        tap(app.buttons["完成"].firstMatch)
        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["library"].exists)
        _ = try await fixture("trust-phone")
        let library = app.buttons["library"].firstMatch
        XCTAssertTrue(library.waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons["thread-隐藏的本机会话"].waitForExistence(timeout: 10))
        try await Task.sleep(for: .milliseconds(600))
        _ = try await fixture("personal")
        XCTAssertTrue(app.buttons["project-空白项目"].waitForExistence(timeout: 15))
        tap(app.buttons["compose-空白项目"].firstMatch)
        XCTAssertTrue(app.descendants(matching: .any)["composer"].firstMatch.waitForExistence(timeout: 12))
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR value == %@", "空白项目", "空白项目")).firstMatch.waitForExistence(timeout: 8))
        tap(app.navigationBars.buttons.firstMatch)
        tap(app.buttons["add-project"].firstMatch)
        tap(app.buttons["directory-桌面"].firstMatch)
        XCTAssertTrue(app.buttons["directory-行情服务"].waitForExistence(timeout: 15))
        try await Task.sleep(for: .milliseconds(400))
        _ = try await fixture("folders")
        tap(app.buttons["directory-行情服务"].firstMatch)
        tap(app.buttons["add-folder"].firstMatch)
        let market = app.buttons["project-行情服务"].firstMatch
        XCTAssertTrue(market.waitForExistence(timeout: 20))
        let automatic = app.buttons["thread-核对行情推送延迟"].firstMatch
        XCTAssertTrue(automatic.waitForExistence(timeout: 20), "Project did not auto-link Codex history")
        // Project insertion scrolls the destination to the center. Existence
        // alone can be true before its context menu has a stable touch target.
        XCTAssertTrue(market.wait(for: \.isHittable, toEqual: true, timeout: 12))
        let toTop = app.buttons["移到顶部"].firstMatch
        for _ in 0..<2 {
            try await Task.sleep(for: .milliseconds(750))
            market.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.5)).press(forDuration: 1.5)
            if toTop.waitForExistence(timeout: 4) { break }
        }
        _ = try await fixture("project-menu")
        tap(toTop)
        let other = app.buttons["project-测试项目"].firstMatch
        let moved = Date().addingTimeInterval(15)
        while market.frame.minY >= other.frame.minY && Date() < moved {
            try await Task.sleep(for: .milliseconds(250))
        }
        XCTAssertLessThan(market.frame.minY, other.frame.minY)
        try await Task.sleep(for: .milliseconds(600))
        _ = try await fixture("projects")
        _ = try await fixture("dark")
        try await Task.sleep(for: .milliseconds(750))
        _ = try await fixture("projects-night")
        _ = try await fixture("light")
        tap(market)
        XCTAssertTrue(automatic.waitForNonExistence(timeout: 6))
        tap(market)
        tap(automatic)
        let answer = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "从接收和分发")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: 24), "Automatic import did not show the original answer")
        XCTAssertTrue(app.buttons["复制表格"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["102 条"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "](https://example.org")).firstMatch.exists)
        try await Task.sleep(for: .milliseconds(450))
        _ = try await fixture("imported")
        tap(app.navigationBars.buttons.firstMatch)
        tap(library)
        tap(app.buttons["编辑"].firstMatch)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "完成")).count, 1)
        tap(app.buttons["完成"].firstMatch)
        tap(app.buttons["import-history"].firstMatch)
        let original = app.buttons["history-整理接口文档"].firstMatch
        XCTAssertTrue(original.waitForExistence(timeout: 20))
        tap(original)
        try await Task.sleep(for: .milliseconds(450))
        _ = try await fixture("history")
        tap(app.buttons["import-selected"].firstMatch)
        tap(app.buttons["续接原会话"].firstMatch)
        let manual = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "已整理")).firstMatch
        XCTAssertTrue(manual.waitForExistence(timeout: 24), "Manual DSH import did not show the original answer")
        tap(app.navigationBars.buttons.firstMatch)
        XCTAssertTrue(app.buttons["thread-核对行情推送延迟"].firstMatch.waitForExistence(timeout: 10), "Imported conversation missing from list")
        tap(app.tabBars.buttons["设备"])
        XCTAssertTrue(app.buttons["解除配对"].firstMatch.waitForExistence(timeout: 16))
        try await Task.sleep(for: .milliseconds(750))
        _ = try await fixture("device")
        try await checkUpdates(capture: true)
        tap(app.buttons["解除配对"].firstMatch)
        tap(app.buttons["确认解除"])
        XCTAssertTrue(app.buttons["输入配对码"].waitForExistence(timeout: 15))
    }
}
