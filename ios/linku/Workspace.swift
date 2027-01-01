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
            if !store.records.isEmpty && (!pending || store.records.contains(where: \.attention)) {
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
            } else if list.isEmpty {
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
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        group(pending ? "等待回应" : "进行中", list.filter(\.running))
                        group(pending ? "需查看" : "最近", list.filter { !$0.running })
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
