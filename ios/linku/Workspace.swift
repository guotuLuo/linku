import SwiftUI
import LocalAuthentication
import AuthenticationServices

struct Workspace: View {
    @EnvironmentObject private var store: Store
    var body: some View {
        NavigationStack(path: $store.path) {
            TabView(selection: $store.tab) {
                Sessions(pending: false)
                    .tabItem { Label("会话", systemImage: "bubble.left.and.bubble.right") }
                    .tag(Store.Tab.sessions)
                Sessions(pending: true)
                    .tabItem { Label("待处理", systemImage: "checklist") }
                    .badge(store.records.filter(\.attention).count)
                    .tag(Store.Tab.pending)
                DeviceSettings()
                    .tabItem { Label("设备", systemImage: "desktopcomputer") }
                    .tag(Store.Tab.device)
            }
            .navigationBarTitleDisplayMode(.inline)
            .navigationTitle(store.tab.rawValue)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Store.Screen.self) { screen in
                Conversation(screen: screen).toolbar(.visible, for: .navigationBar)
            }
        }
    }
}

// This header participates in each tab's layout. A safe area inset on TabView
// can cover the title and buttons on iOS 26 instead of moving them down.
private struct WorkspaceHeader: View {
    @EnvironmentObject private var store: Store
    var body: some View {
        HStack(spacing: 8) {
            Image("Mark").resizable().frame(width: 25, height: 25)
                .clipShape(.rect(cornerRadius: 7)).accessibilityHidden(true)
            Text(verbatim: "linku").font(.headline.weight(.bold)).tracking(-0.55).fixedSize()
            Spacer()
            Button { store.refresh() } label: {
                HStack(spacing: 7) {
                    Circle().fill(store.online ? Color.green : Color.secondary).frame(width: 7, height: 7)
                    Text(store.online ? "电脑在线" : (store.network != nil ? "离线" : "连接中"))
                    Image(systemName: "arrow.clockwise")
                }.font(.footnote.weight(.medium)).foregroundStyle(Color.secondary)
                    .frame(minHeight: 44).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityLabel("刷新连接")
        }
        .padding(.horizontal, 20).padding(.vertical, 3)
    }
}

struct ConnectionWarning: View {
    @EnvironmentObject private var store: Store
    var body: some View {
        if let reason = store.network {
            Button { store.refresh() } label: {
                Label(reason, systemImage: "wifi.exclamationmark")
                    .font(.footnote).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal).padding(.vertical, 12)
                    .foregroundStyle(.orange).background(Color.orange.opacity(0.08))
            }.buttonStyle(.plain)
        }
    }
}

private struct Sessions: View {
    @EnvironmentObject private var store: Store
    @State private var query = ""
    @FocusState private var searching: Bool
    @State private var height: CGFloat = 0
    let pending: Bool

    private var sessions: [Session] {
        let term = query.trimmingCharacters(in: .whitespaces)
        return store.records.filter {
            (!pending || $0.attention) && (term.isEmpty || ($0.title + " " + $0.subtitle).localizedCaseInsensitiveContains(term))
        }
    }

    var body: some View {
        let list = sessions
        let projects = store.overview?.projects ?? []
        let term = query.trimmingCharacters(in: .whitespaces)
        let matches = !pending && projects.contains { term.isEmpty || $0.name.localizedCaseInsensitiveContains(term) }
        let canAdd = !pending && store.overview?.rights.personal == true
        VStack(spacing: 0) {
            WorkspaceHeader()
            ConnectionWarning()
            HStack(spacing: 8) {
                Text(pending ? "待处理" : "会话").font(.title.bold())
                Spacer()
                if !pending, store.overview?.rights.personal == true { LibraryLauncher() }
                if !pending { ToolLauncher() }
                if !pending && store.canStart {
                    Button { searching = false; store.path.append(.compose(nil)) } label: {
                        Image(systemName: "square.and.pencil").font(.title3)
                            .frame(width: 44, height: 44).contentShape(.rect)
                    }.buttonStyle(ToolButtonStyle(prominent: true)).disabled(!store.online).accessibilityLabel("新建会话")
                }
            }.padding(.horizontal, 20).padding(.vertical, 6)
            if (!pending && (!projects.isEmpty || !store.records.isEmpty)) || (pending && store.records.contains(where: \.attention)) || !query.isEmpty {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("搜索会话、项目或引擎", text: $query)
                        .autocorrectionDisabled().textInputAutocapitalization(.never).focused($searching)
                        .submitLabel(.search).onSubmit { searching = false }
                    if !query.isEmpty {
                        Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                            .accessibilityLabel("清除").foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 9).padding(.horizontal, 12)
                .background(Color.secondary.opacity(0.095), in: .rect(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).stroke(Color.accentColor.opacity(searching ? 0.56 : 0), lineWidth: 1) }
                .padding(.horizontal, 20).padding(.top, 5)
            }
            if store.overview == nil {
                Spacer()
                if store.network == nil { ProgressView() }
                else { ContentUnavailableView("暂时无法连接", systemImage: "desktopcomputer.trianglebadge.exclamationmark") }
                Spacer()
            } else if list.isEmpty && !matches && !(canAdd && term.isEmpty) {
                if !query.isEmpty { ContentUnavailableView.search(text: query).onTapGesture { searching = false } }
                else if pending { ContentUnavailableView("没有待处理的请求", systemImage: "checkmark.circle") }
                else {
                    if let provider = store.overview?.provider, store.overview?.rights.personal != true {
                        ContentUnavailableView {
                            Label("同步电脑会话", systemImage: "rectangle.on.rectangle")
                        } description: {
                            Text("登录电脑上的同一账号即可查看和续聊")
                        } actions: {
                            PhoneAccount(provider: provider).buttonStyle(.borderedProminent)
                        }
                    } else {
                        ContentUnavailableView("还没有会话", systemImage: "bubble.left.and.bubble.right",
                            description: Text(store.canStart ? "点右上角新建会话" : "在电脑「设备配对」中开启全部会话，或选择共享的会话"))
                    }
                }
            } else if !pending {
                SessionProjects(rows: list, query: $query, searching: $searching)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        group("等待回应", list.filter(\.running))
                        group("需查看", list.filter { !$0.running })
                    }
                    .padding(.horizontal, 12).padding(.bottom, 22)
                    .frame(maxWidth: .infinity, alignment: .top)
                    .frame(minHeight: height, alignment: .top)
                    .background { Color.clear.contentShape(.rect).onTapGesture { searching = false } }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                .scrollDismissesKeyboard(.immediately)
                .refreshable { store.refresh() }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(WorkspacePaper())
    }

    @ViewBuilder
    private func group(_ title: String, _ rows: [Session]) -> some View {
        if !rows.isEmpty {
            HStack(spacing: 7) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(rows.count, format: .number).font(.caption.monospacedDigit())
            }
            .foregroundStyle(.secondary).padding(.horizontal, 8).padding(.top, 22).padding(.bottom, 5)
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            ForEach(rows) { session in
                Button {
                    searching = false
                    store.path.append(.conversation(session.id))
                } label: {
                    SessionRow(session: session)
                }
                .buttonStyle(SessionRowStyle())
                .accessibilityIdentifier("thread-" + session.title)
                if session.id != rows.last?.id { Divider().padding(.leading, 55).padding(.trailing, 8) }
            }
        }
    }
}

// The desktop sends project order separately from session activity. Keep
// empty folders visible and never list a project thread twice under 最近.
private struct SessionProjects: View {
    @EnvironmentObject private var store: Store
    @Environment(\.accessibilityReduceMotion) private var reduced
    let rows: [Session]
    @Binding var query: String
    @FocusState.Binding var searching: Bool
    @State private var adding = false
    @State private var reveal: String?
    @State private var expanded: Set<String> = []
    @State private var showAll: Set<String> = []
    @State private var projectsOpen = true
    @State private var recentOpen = true
    @State private var height: CGFloat = 0

    private var term: String { query.trimmingCharacters(in: .whitespaces) }
    private var projects: [Project] { store.overview?.projects ?? [] }
    private var personal: Bool { store.overview?.rights.personal == true }
    private var motion: Animation? { reduced ? nil : .easeInOut(duration: 0.19) }

    var body: some View {
        let grouped = Dictionary(grouping: rows, by: \.projectId)
        let recent = grouped[nil] ?? []
        let visible = projects.filter {
            term.isEmpty || grouped[$0.id] != nil || $0.name.localizedCaseInsensitiveContains(term)
        }
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if !visible.isEmpty || (personal && term.isEmpty) {
                        section("项目", count: visible.count, open: $projectsOpen, plus: personal) {
                            adding = true
                        }
                        if projectsOpen || !term.isEmpty {
                            ForEach(visible) { project in
                                folder(project, sessions: grouped[project.id] ?? []).id(project.id)
                            }
                        }
                    }
                    if !recent.isEmpty || (store.canStart && term.isEmpty) {
                        section("最近", count: recent.count, open: $recentOpen, plus: store.canStart) {
                            store.path.append(.compose(nil))
                        }
                        if recentOpen || !term.isEmpty {
                            ForEach(recent) { session in
                                sessionButton(session, inProject: false)
                            }
                        }
                    }
                }
                .padding(.horizontal, 12).padding(.bottom, 24)
                .frame(maxWidth: .infinity, minHeight: height, alignment: .topLeading)
                .background { Color.clear.contentShape(.rect).onTapGesture { searching = false } }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .scrollDismissesKeyboard(.immediately)
            .refreshable { store.refresh() }
            .onChange(of: projects.map(\.id), initial: true) { prior, ids in
                expanded.formIntersection(ids)
                showAll.formIntersection(ids)
                if prior.isEmpty || (prior == ids && expanded.isEmpty) {
                    expanded.formUnion(ids.prefix(1))
                }
                if let reveal, ids.contains(reveal) { focus(reveal, scroll) }
            }
            .onChange(of: reveal) { _, id in
                if let id, projects.contains(where: { $0.id == id }) { focus(id, scroll) }
            }
        }
        .sheet(isPresented: $adding) {
            NavigationStack {
                FolderBrowser { id in
                    query = ""
                    projectsOpen = true
                    reveal = id
                    adding = false
                    store.refresh()
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("取消") { adding = false } }
                }
            }
        }
        .onChange(of: personal) { _, allowed in if !allowed { adding = false } }
    }

    private func focus(_ id: String, _ scroll: ScrollViewProxy) {
        expanded.insert(id)
        reveal = nil
        withAnimation(motion) { scroll.scrollTo(id, anchor: .center) }
    }

    private func section(_ title: String, count: Int, open: Binding<Bool>, plus: Bool,
                         action: @escaping () -> Void) -> some View {
        HStack(spacing: 0) {
            Button {
                withAnimation(motion) { open.wrappedValue.toggle() }
            } label: {
                HStack(spacing: 7) {
                    Text(title).font(.subheadline.weight(.semibold))
                    if count > 0 { Text(count, format: .number).font(.caption.monospacedDigit()) }
                    if term.isEmpty && count > 0 { disclosure(open.wrappedValue) }
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
            }
            .disabled(!term.isEmpty || count == 0).buttonStyle(.plain)
            .accessibilityAddTraits(.isHeader)
            if plus {
                Button {
                    searching = false
                    action()
                } label: {
                    Image(systemName: "plus").font(.body.weight(.medium))
                        .frame(width: 44, height: 44).contentShape(.rect)
                }
                .buttonStyle(SessionRowStyle()).disabled(!store.online)
                .accessibilityLabel(title == "项目" ? "添加项目" : "新建非项目会话")
                .accessibilityIdentifier(title == "项目" ? "add-project" : "add-recent")
            }
        }
        .foregroundStyle(.secondary).padding(.leading, 8).padding(.top, 10)
    }

    private func disclosure(_ open: Bool) -> some View {
        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
            .foregroundStyle(.secondary).rotationEffect(.degrees(open ? 90 : 0))
    }

    private func folder(_ project: Project, sessions: [Session]) -> some View {
        let open = !term.isEmpty || expanded.contains(project.id)
        let all = !term.isEmpty || showAll.contains(project.id)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Button {
                    searching = false
                    if sessions.isEmpty && store.canStart && store.online {
                        start(project)
                    } else if term.isEmpty {
                        withAnimation(motion) { toggle(project.id, in: $expanded) }
                    }
                } label: {
                    ProjectLabel(project: project, sessions: sessions, open: open)
                }
                .buttonStyle(SessionRowStyle())
                .accessibilityIdentifier("project-" + project.name)
                .contextMenu { projectMenu(project) }
                if store.canStart {
                    Button { start(project) } label: {
                        Image(systemName: "plus").font(.subheadline).foregroundStyle(.secondary)
                            .frame(width: 44, height: 44).contentShape(.rect)
                    }
                    .accessibilityLabel("在 " + project.name + " 新建会话")
                    .accessibilityIdentifier("compose-" + project.name)
                    .buttonStyle(SessionRowStyle()).disabled(!store.online)
                }
            }
            if open && !sessions.isEmpty {
                ForEach(sessions.prefix(all ? sessions.count : 6)) { session in
                    sessionButton(session, inProject: true)
                }
                if sessions.count > 6 && term.isEmpty {
                    Button { withAnimation(motion) { toggle(project.id, in: $showAll) } } label: {
                        HStack(spacing: 6) {
                            Text(all ? "收起" : "显示全部 \(sessions.count) 条")
                            Image(systemName: all ? "chevron.up" : "chevron.down").font(.caption2)
                        }
                        .font(.footnote).foregroundStyle(.secondary)
                        .padding(.leading, 58).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    }.buttonStyle(SessionRowStyle())
                }
            }
        }
    }

    private func start(_ project: Project) {
        searching = false
        expanded.insert(project.id)
        store.path.append(.compose(project.id))
    }

    private func toggle(_ id: String, in set: Binding<Set<String>>) {
        if set.wrappedValue.contains(id) { set.wrappedValue.remove(id) }
        else { set.wrappedValue.insert(id) }
    }

    @ViewBuilder
    private func projectMenu(_ project: Project) -> some View {
        if store.overview?.canSyncProjects == true {
            Button {
                expanded.insert(project.id)
                store.syncProject(project.id)
            } label: {
                Label("同步本机会话", systemImage: "arrow.triangle.2.circlepath")
            }.disabled(!store.online || project.syncStatus == "scanning")
        }
        if store.overview?.canOrganize == true, projects.count > 1,
           let index = projects.firstIndex(where: { $0.id == project.id }) {
            let first = projects.first?.id
            let previous = index > 0 ? projects[index - 1].id : nil
            let next = projects.indices.contains(index + 2) ? projects[index + 2].id : nil
            Group {
                Button { store.moveProject(project.id, before: first) } label: {
                    Label("移到顶部", systemImage: "arrow.up.to.line")
                }.disabled(index == 0)
                Button { store.moveProject(project.id, before: previous) } label: {
                    Label("上移", systemImage: "arrow.up")
                }.disabled(index == 0)
                Button {
                    store.moveProject(project.id, before: next)
                } label: {
                    Label("下移", systemImage: "arrow.down")
                }.disabled(index == projects.count - 1)
            }
            .disabled(!store.online || store.arranging)
        }
    }

    private func sessionButton(_ session: Session, inProject: Bool) -> some View {
        Button {
            searching = false
            store.path.append(.conversation(session.id))
        } label: {
            CompactSession(session: session, inProject: inProject)
        }
        .buttonStyle(SessionRowStyle())
        .accessibilityIdentifier("thread-" + session.title)
    }
}

private struct ProjectLabel: View {
    let project: Project
    let sessions: [Session]
    let open: Bool
    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold))
                .rotationEffect(.degrees(open ? 90 : 0)).foregroundStyle(.secondary)
                .opacity(sessions.isEmpty ? 0 : 1)
            Image(systemName: "folder").foregroundStyle(.secondary).font(.body)
            Text(project.name).font(.body.weight(.semibold)).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
            if project.syncStatus == "scanning" {
                ProgressView().controlSize(.small).accessibilityLabel("正在同步会话")
            } else if project.syncStatus == "incomplete" {
                Image(systemName: "exclamationmark.circle").foregroundStyle(.orange)
                    .accessibilityLabel("部分会话未同步，可长按重试")
            } else if !open && sessions.contains(where: \.attention) {
                Circle().fill(Color.orange).frame(width: 7, height: 7).accessibilityLabel("待处理")
            } else if !open && sessions.contains(where: \.running) {
                Circle().fill(Color.accentColor).frame(width: 7, height: 7).accessibilityLabel("进行中")
            }
            if !sessions.isEmpty {
                Text(sessions.count, format: .number).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 46).contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

private struct CompactSession: View {
    let session: Session
    let inProject: Bool

    var body: some View {
        HStack(spacing: 9) {
            EngineMark(engine: session.engine).scaleEffect(0.76).frame(width: 26, height: 26)
            Text(session.title).font(.subheadline).lineLimit(1).foregroundStyle(.primary)
            Spacer(minLength: 0)
            if session.running || session.attention || (session.queue ?? 0) > 0 {
                Text(session.progress).font(.caption.weight(.medium)).lineLimit(1)
                    .foregroundStyle(session.attention ? Color.orange : Color.accentColor)
            } else {
                Text(session.date, format: Calendar.current.isDateInToday(session.date)
                    ? .dateTime.hour().minute() : .dateTime.month(.defaultDigits).day())
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.leading, inProject ? 26 : 7).padding(.trailing, 12)
        .frame(maxWidth: .infinity, minHeight: 44)
        .overlay(alignment: .leading) {
            if inProject { Rectangle().fill(Color.secondary.opacity(0.19)).frame(width: 1).padding(.leading, 11) }
        }
        .contentShape(.rect).accessibilityElement(children: .combine)
        .accessibilityHint(session.engine)
    }
}

private struct SessionRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Color.secondary.opacity(configuration.isPressed ? 0.13 : 0), in: .rect(cornerRadius: 13))
            .modifier(PressFeedback(pressed: configuration.isPressed, scale: 0.992))
            .contentShape(.rect)
    }
}

private struct SessionRow: View {
    let session: Session

    var body: some View {
        HStack(spacing: 13) {
            EngineMark(engine: session.engine)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(session.title).font(.body.weight(.medium)).lineLimit(1).foregroundStyle(.primary)
                    Spacer(minLength: 0)
                    Text(session.date, format: Calendar.current.isDateInToday(session.date)
                        ? .dateTime.hour().minute() : .dateTime.month(.defaultDigits).day())
                        .font(.caption.monospacedDigit()).foregroundStyle(.secondary).fixedSize()
                }
                HStack(spacing: 5) {
                    if let project = session.project, !project.isEmpty {
                        Image(systemName: "folder").font(.caption2)
                        Text(project).lineLimit(1).truncationMode(.middle)
                    } else { Text(session.engine) }
                    Spacer(minLength: 2)
                    if session.running || session.attention || (session.queue ?? 0) > 0 {
                        HStack(spacing: 5) {
                            Circle().frame(width: 6, height: 6)
                            Text(session.progress).fontWeight(.medium)
                        }.foregroundStyle(session.attention ? Color.orange : Color.accentColor)
                    }
                }
                .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 8).padding(.vertical, 13).contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

private struct PhoneAccount: View {
    @EnvironmentObject private var store: Store
    @Environment(\.webAuthenticationSession) private var browser
    @State private var working = false
    @State private var confirm = false
    let provider: String

    var body: some View {
        let signedIn = store.overview?.signedIn == true
        Button {
            if signedIn { confirm = true } else { connect() }
        } label: {
            HStack {
                Text(signedIn ? "退出账号同步" : (provider == "apple" ? "使用 Apple 登录" : "使用 Google 登录"))
                if working { ProgressView() }
            }
        }
        .disabled(working || !store.online)
        .confirmationDialog("退出账号并停止同步？", isPresented: $confirm) {
            Button("退出账号同步", role: .destructive) { connect(signOut: true) }
        } message: { Text("手机保留配对，电脑上的会话不受影响。") }
    }

    private func connect(signOut: Bool = false) {
        guard !working, let device = store.device else { return }
        working = true
        Task {
            defer { working = false }
            do {
                if signOut { _ = try await store.remote(Request(.signOut)) }
                else {
                    guard let login = try await store.remote(Request(.signIn)).login else { throw LinkError("请在电脑上登录") }
                    let url = try login.authorizeURL(provider: provider)
                    let callback = try await browser.authenticate(using: url, callbackURLScheme: "linku")
                    // Wait for the foreground refresh after dismissing the sign-in sheet.
                    for _ in 0..<40 where !store.online { try await Task.sleep(for: .milliseconds(150)) }
                    guard device.id == store.device?.id else { return }
                    _ = try await store.remote(login.verification(callback))
                }
                store.refresh()
            } catch ASWebAuthenticationSessionError.canceledLogin { }
            catch is CancellationError { }
            catch { store.problem = error.localizedDescription }
        }
    }
}

private struct DeviceSettings: View {
    @EnvironmentObject private var store: Store
    @AppStorage("lockOnBackground") private var lock = false
    @State private var remove = false
    @State private var local = false
    @EnvironmentObject private var versions: PhoneUpdates
    @State private var updates = false

    private func permissions(_ access: Access) -> [String] {
        let values = [(access.start == true, "新建"), (access.reply, "续聊"), (access.stop, "停止"),
                      (access.answer == true, "回答"), (access.approve, "审批"), (access.edit == true, "本轮编辑"),
                      (access.models == true, "模型"), (access.diff == true, "代码变更"),
                      (access.files == true, "文件下载"), (access.upload == true, "上传"), (access.terminal == true, "终端")]
        let active = values.filter { $0.0 }.map { $0.1 }
        return active.isEmpty ? ["仅查看"] : active
    }

    var body: some View {
        VStack(spacing: 0) {
            WorkspaceHeader()
            ConnectionWarning()
            Text("设备").font(.title.bold()).frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.vertical, 6)
            Form {
                Section("当前连接") {
                    LabeledContent("设备名称", value: store.overview?.name ?? "iPhone")
                    LabeledContent("中转地址", value: store.device?.address ?? "—")
                    if let view = store.overview {
                        LabeledContent("有效期至") {
                            Text(Date(timeIntervalSince1970: Double(view.expires) / 1000),
                                 format: .dateTime.month().day().hour().minute())
                        }
                    }
                }
                if let view = store.overview {
                    Section("会话与权限") {
                        LabeledContent("同步范围", value: view.rights.personal == true ? "全部会话和项目" : "指定会话")
                        if let provider = view.provider, view.signedIn == true || view.rights.personal != true {
                            PhoneAccount(provider: provider)
                        }
                        LabeledContent("可见会话", value: "\(view.records.count)")
                        LabeledContent("可用项目", value: view.projects.isEmpty ? "无" : "\(view.projects.count) 个")
                        let actions = permissions(view.rights)
                        DisclosureGroup {
                            ForEach(actions, id: \.self) { name in
                                Label(name, systemImage: "checkmark.circle").font(.subheadline)
                            }
                        } label: { LabeledContent("可用操作", value: "\(actions.count) 项") }
                    }
                }
                Section {
                    Toggle("返回 App 时验证身份", isOn: Binding(get: { lock }, set: { new in
                        if new && !LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) {
                            store.problem = "请先在 iPhone 上设置解锁密码。"
                        } else { lock = new }
                    }))
                    Button { updates = true } label: {
                        HStack {
                            Text("软件更新")
                            Spacer()
                            if let next = versions.available {
                                Text("更新到 " + next.version)
                                    .font(.subheadline.weight(.medium)).foregroundStyle(Color.accentColor)
                            } else {
                                Text("v" + phoneVersion).foregroundStyle(.secondary)
                            }
                            Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
                        }.contentShape(Rectangle())
                    }.tint(.primary)
                    .accessibilityLabel("软件更新")
                    .accessibilityValue(versions.available?.version ?? phoneVersion)
                }
                Section {
                    Button(store.online ? "解除配对" : "清除本机连接", role: .destructive) {
                        local = !store.online
                        remove = true
                    }.disabled(store.working)
                }
            }
            .scrollContentBackground(.hidden).contentMargins(.top, 12, for: .scrollContent)
            .contentMargins(.bottom, 50, for: .scrollContent)
        }
        .background(Backdrop())
        .sheet(isPresented: $updates) { SoftwareUpdate() }
        .confirmationDialog(local ? "清除本机连接？" : "解除与电脑的配对？", isPresented: $remove, titleVisibility: .visible) {
            Button(local ? "确认清除" : "确认解除", role: .destructive) {
                Task { await store.disconnect(onlyHere: local) }
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text(local ? "电脑离线，请稍后在电脑上撤销授权。" : "电脑上的会话和运行中的任务会保留。")
        }
    }
}
