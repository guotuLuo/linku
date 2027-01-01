import Foundation
import Combine

@MainActor
final class Store: ObservableObject {
    enum Screen: Hashable {
        case conversation(String), compose(String?)
        var composing: Bool { if case .compose = self { return true }; return false }
    }
    enum Tab: String { case sessions = "会话", pending = "待处理", device = "设备" }

    @Published private(set) var device: Device?
    @Published private(set) var overview: Overview?
    @Published private(set) var working = false
    @Published private(set) var online = false
    @Published private(set) var network: String?
    @Published private(set) var older: [Message] = []
    @Published private(set) var more = false
    @Published private(set) var fetching = false
    @Published private(set) var arranging = false
    @Published var problem: String?
    @Published var tab: Tab = .sessions
    @Published var path: [Screen] = [] {
        didSet {
            guard oldValue != path else { return }
            older.removeAll()
            more = false
            refresh()
        }
    }

    private var active = false
    private var epoch: String?
    private var offset: Int64 = 0
    private var poll: Task<Void, Never>?
    private var drafts: [Screen: String] = [:]
    private var editDrafts: [String: String] = [:]
    func editDraft(_ token: String) -> String? { editDrafts[token] }
    func rememberEdit(_ text: String, token: String) {
        guard device != nil, page?.queue?.editor?.editId == token else { return }
        if editDrafts.count >= 32 && editDrafts[token] == nil { editDrafts.removeAll() }
        editDrafts[token] = text
    }
    private var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    var selected: String? {
        if case .conversation(let id) = path.last { return id }
        return nil
    }
    var records: [Session] { overview?.records ?? [] }
    var session: Session? { records.first { $0.id == selected } }
    var page: Page? { overview?.thread?.id == selected ? overview?.thread : nil }
    var canAct: Bool { active && !working && online && !fetching }
    var canStart: Bool { overview?.rights.start == true && !(overview?.engines.isEmpty ?? true) }

    func draft(_ screen: Screen) -> String { drafts[screen] ?? "" }
    func remember(_ text: String, for screen: Screen) {
        guard device != nil else { return }
        if case .conversation(let id) = screen, !records.contains(where: { $0.id == id }) { return }
        drafts[screen] = text.isEmpty ? nil : text
    }

    func pauseForTransition() {
        // A partially completed swipe can be cancelled. Suspend polling
        // without changing the rendered connection state or dismissing sheets.
        active = false
        poll?.cancel()
    }

    func foreground(_ value: Bool) {
        active = value
        if value && device == nil {
            do { device = try Keychain.load() } catch { problem = error.localizedDescription }
        }
        if !value { online = false }
        refresh()
    }

    func connect(_ invitation: Device) async {
        guard !working, device == nil else { return }
        working = true
        defer { working = false; refresh() }
        do {
            let paired = try await Transport.pair(invitation)
            try Keychain.save(paired)
            device = paired
            problem = nil
        } catch { problem = error.localizedDescription }
    }

    func disconnect(onlyHere: Bool) async {
        if !onlyHere {
            guard await submit(Request(.logout)) else { return }
        }
        clear()
    }

    private func clear() {
        poll?.cancel()
        device = nil
        epoch = nil
        overview = nil
        drafts.removeAll()
        editDrafts.removeAll()
        older.removeAll()
        online = false
        network = nil
        path = []
        tab = .sessions
        do { try Keychain.clear() } catch { problem = error.localizedDescription }
    }

    private func failed(_ error: Error, mutation: Bool) {
        let status = (error as? LinkError)?.status ?? 0
        if status == 401 {
            clear()
            problem = "配对已失效，请在电脑上重新生成二维码。"
        } else if mutation {
            // An interrupted upload can already have run. Never retry a command.
            if status == 0 || status >= 500 {
                online = false
                problem = "尚未确认操作结果，请先查看电脑上的进度。"
            } else { problem = error.localizedDescription }
        } else {
            online = false
            network = error.localizedDescription
        }
    }

    func refresh() {
        poll?.cancel()
        guard let device, active, !working else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.active else { return }
                await self.sync(device)
                let running = self.online && self.records.contains(where: { $0.running })
                let scanning = self.online && self.overview?.projects.contains { $0.syncStatus == "scanning" } == true
                let delay = scanning ? 1000 : running ? (self.selected == nil ? 2200 : 1200) : 5000
                do { try await Task.sleep(for: .milliseconds(delay)) } catch { return }
            }
        }
    }

    private func sync(_ device: Device) async {
        var request = Request(.sync)
        request.id = selected
        if selected == overview?.thread?.id { request.revision = overview?.revision }
        do {
            let response = try await Transport.call(request, using: device)
            guard !Task.isCancelled, device.id == self.device?.id, active, selected == request.id else { return }
            epoch = response.epoch
            offset = response.time - now
            // An unchanged poll has no visible work. Avoid invalidating an
            // open sheet, the editor and the whole list on each heartbeat.
            if !online { online = true }
            if network != nil { network = nil }
            guard let view = response.view else { return }
            let prior = page?.turns ?? []
            overview = view
            drafts = drafts.filter { key, _ in
                if case .conversation(let id) = key { return records.contains { $0.id == id } }
                if case .compose(let id?) = key { return canStart && view.projects.contains { $0.id == id } }
                return canStart
            }
            if let id = selected {
                guard let page = view.thread, page.id == id else {
                    path = []
                    problem = "电脑已停止共享这个会话。"
                    return
                }
                // Keep the visible scrollback if the newest page advances while streaming.
                if let first = page.turns.first, !older.isEmpty {
                    older = (older + prior).filter { $0.at < first.at }
                } else { more = page.more }
            } else if case .compose(let project) = path.last,
                      !canStart || (project != nil && !view.projects.contains { $0.id == project }) {
                path = []
                problem = "新建会话权限已更新。"
            }
        } catch {
            if !Task.isCancelled { failed(error, mutation: false) }
        }
    }

    // Project requests share the live device/epoch but do not replace the current
    // thread or interrupt the overview poll. Never replay a write on timeout.
    func remote(_ action: Request) async throws -> Response {
        try Task.checkCancellation()
        guard active, online, let device, let epoch else { throw LinkError("请先连接电脑") }
        var request = action
        request.epoch = epoch
        request.time = now + offset
        do {
            let reply = try await Transport.call(request, using: device)
            guard active, device.id == self.device?.id, self.epoch == epoch, epoch == reply.epoch else {
                throw LinkError("连接已更新，请重新打开")
            }
            return reply
        } catch {
            if Task.isCancelled || device.id != self.device?.id { throw CancellationError() }
            let status = (error as? LinkError)?.status ?? 0
            if status == 401 { failed(error, mutation: false) }
            if status == 403 || status == 409 { refresh() }
            let write = [.upload, .importHistory, .addProject, .moveProject, .syncProject, .verifySignIn, .signOut].contains(action.op)
                || (action.op == .terminal && action.action != "read")
            if write && (status == 0 || status >= 500) {
                throw LinkError("操作结果未确认，请检查电脑上的状态后再决定是否重试。")
            }
            throw error
        }
    }

    func moveProject(_ id: String, before anchor: String?) {
        guard !arranging, online, let view = overview, view.canOrganize == true,
              let from = view.projects.firstIndex(where: { $0.id == id }) else { return }
        let to = view.projects.firstIndex { $0.id == anchor } ?? view.projects.count
        guard from != to, from + 1 != to, anchor == nil || to < view.projects.count else { return }
        var request = Request(.moveProject)
        request.projectId = id
        request.beforeId = anchor
        // Match the native List move immediately. Never restore stale project
        // data over a later desktop snapshot or newly paired device.
        var ordered = view.projects
        let moved = ordered.remove(at: from)
        ordered.insert(moved, at: to > from ? to - 1 : to)
        overview?.projects = ordered
        arranging = true
        let paired = device?.id
        Task {
            defer { arranging = false }
            do {
                _ = try await remote(request)
                // Poll again for the canonical order, including changes from another device.
                refresh()
            } catch {
                guard paired == device?.id else { return }
                if overview?.revision == view.revision { overview?.projects = view.projects }
                if !(error is CancellationError) { problem = error.localizedDescription }
                refresh()
            }
        }
    }

    func syncProject(_ id: String) {
        guard overview?.canSyncProjects == true, online else { return }
        Task {
            var request = Request(.syncProject)
            request.projectId = id
            do {
                _ = try await remote(request)
                refresh()
            } catch is CancellationError {
            } catch { problem = error.localizedDescription }
        }
    }

    func loadEarlier() async {
        guard canAct, let id = selected, let device,
              let first = older.first ?? page?.turns.first else { return }
        fetching = true
        defer { fetching = false }
        var request = Request(.sync)
        request.id = id
        request.before = first.at
        do {
            let response = try await Transport.call(request, using: device)
            guard device.id == self.device?.id, selected == id, active,
                  let page = response.view?.thread, page.id == id else { return }
            older = page.turns + older
            more = page.more
        } catch {
            if device.id == self.device?.id { failed(error, mutation: false) }
        }
    }

    @discardableResult
    func submit(_ action: Request) async -> Bool {
        guard canAct, let device, let epoch else { return false }
        working = true
        poll?.cancel()
        let source = path.last
        defer { working = false; refresh() }
        var request = action
        request.epoch = epoch
        request.time = now + offset
        do {
            let result = try await Transport.call(request, using: device)
            guard device.id == self.device?.id else { return false }
            // Refresh the queue revision before accepting another tap. A failed
            // refresh must never replay an acknowledged mutation.
            if let token = action.editId { editDrafts[token] = nil }
            if action.op == .queue, action.item == nil, let source,
               action.queueAction == "add" || action.queueAction == "steer",
               drafts[source] == action.question { drafts[source] = nil }
            if action.op == .send, let id = result.id, let source {
                drafts[source] = nil
                if source.composing && path.last == source {
                    tab = .sessions
                    path = [.conversation(id)]
                }
            }
            if active && action.op != .logout { await sync(device) }
            return true
        } catch {
            failed(error, mutation: true)
            return false
        }
    }
}
