import SwiftUI

struct Conversation: View {
    @EnvironmentObject private var store: Store
    let screen: Store.Screen
    @State private var engine = ""
    @State private var project = ""
    @State private var text = ""
    @State private var edit = false
    @State private var model: ModelSelection?
    @State private var confirmation: Request?
    @State private var stopping = false
    @State private var bottom = true
    @State private var viewportHeight: CGFloat = 0
    @FocusState private var focus: Bool

    private var composing: Bool { screen.composing }
    private var current: Session? {
        if case .conversation(let id) = screen { return store.records.first { $0.id == id } }
        return nil
    }
    private var writable: Bool {
        if composing {
            return !project.isEmpty && store.overview?.rights.edit == true &&
                store.overview?.projects.contains(where: { $0.id == project && $0.tools != false }) == true
        }
        return current?.editable == true
    }
    private var chosenEngine: String { current?.engine ?? (engine.isEmpty ? store.overview?.engines.first ?? "" : engine) }
    private var canSend: Bool {
        guard store.canAct, !chosenEngine.isEmpty, text.utf16.count <= 4000,
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        if composing { return store.canStart }
        return current != nil && store.page != nil && store.overview?.rights.reply == true
            && current?.running == false && current?.queue ?? 0 == 0
    }

    var body: some View {
        VStack(spacing: 0) {
            ConnectionWarning()
            if composing {
                newSession
            } else if let session = current, let page = store.page, page.id == session.id {
                messages(session, page)
            } else if store.network == nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else { Spacer() }
        }
        .background(WorkspacePaper())
        .safeAreaInset(edge: .bottom, spacing: 0) { controls }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if let current { ToolLauncher(session: current) }
                else if !project.isEmpty { ToolLauncher(projectId: project) }
            }
            ToolbarItem(placement: .principal) {
                VStack(spacing: 2) {
                    Text(composing ? "新建会话" : current?.title ?? "会话")
                        .lineLimit(1).font(.headline)
                    Text(composing ? "在电脑上运行" : current?.subtitle ?? "")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            text = store.draft(screen)
            if case .compose(let preferred) = screen, let preferred { project = preferred }
        }
        .onChange(of: text) { _, value in store.remember(value, for: screen) }
        .onChange(of: project) { _, _ in model = nil }
        .onChange(of: chosenEngine) { _, _ in model = nil }
        .onChange(of: current?.at) { _, _ in model = nil }
        .onChange(of: store.overview?.revision) { _, _ in
            if !writable { edit = false }
            if store.overview?.rights.models != true { model = nil }
            if !project.isEmpty && store.overview?.projects.contains(where: { $0.id == project }) != true {
                project = ""
                edit = false
            }
            if !engine.isEmpty && store.overview?.engines.contains(engine) != true { engine = "" }
            if let confirmation, confirmation.at != current?.at || !writable { self.confirmation = nil }
        }
        .confirmationDialog("允许本轮编辑？", isPresented: Binding(
            get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }
        ), titleVisibility: .visible) {
            Button("确认发送") { if let request = confirmation { send(request) } }
            Button("取消", role: .cancel) {}
        } message: {
            let name = current?.project ?? store.overview?.projects.first { $0.id == project }?.name ?? ""
            Text("允许 Agent 在「\(name)」中修改文件并使用项目工具。下次发送时恢复只读。")
        }
    }

    private var newSession: some View {
        Form {
            Section {
                Picker(selection: $project) {
                    Text("最近").tag("")
                    ForEach(store.overview?.projects ?? []) { p in Text(p.name).tag(p.id) }
                } label: { Label("位置", systemImage: "folder") }
                    .onChange(of: project) { _, _ in edit = false }
                Picker(selection: Binding(get: { chosenEngine }, set: { engine = $0 })) {
                    ForEach(store.overview?.engines ?? [], id: \.self) { e in Text(e).tag(e) }
                } label: { Label("引擎", systemImage: "terminal") }
            } header: { Text("从哪里开始？").font(.title2.bold()).foregroundStyle(.primary).padding(.bottom, 10) }
        }.scrollContentBackground(.hidden).background(Backdrop().contentShape(.rect).onTapGesture { focus = false })
            .scrollDismissesKeyboard(.immediately)
    }

    private func messages(_ session: Session, _ page: Page) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    if store.more {
                        Button(store.fetching ? "加载中…" : "更早的消息") {
                            let first = store.older.first?.id ?? page.turns.first?.id
                            Task {
                                await store.loadEarlier()
                                if let first { proxy.scrollTo(first, anchor: .top) }
                            }
                        }.disabled(!store.canAct).font(.subheadline).frame(maxWidth: .infinity)
                    }
                    ForEach(store.older + page.turns) { item in
                        TurnView(message: item, session: session, latest: item.at == session.at).id(item.id)
                    }
                    if let approval = session.approval { Review(session: session, request: approval).id(approval.id) }
                    if let questions = session.input { AnswerForm(session: session, input: questions).id(questions.id) }
                    Color.clear.frame(height: 1).id("bottom")
                        .onAppear { bottom = true }.onDisappear { bottom = false }
                }
                .padding(.horizontal, 18).padding(.top, 16)
                .frame(minHeight: viewportHeight, alignment: .topLeading)
                .background { Color.clear.contentShape(.rect).onTapGesture { focus = false } }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { viewportHeight = $0 }
            .scrollDismissesKeyboard(.interactively)
            .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: page.turns.last?.a.utf8.count) { _, _ in
                if bottom { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: page.turns.last?.at) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: session.needs) { _, _ in if bottom { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: focus) { _, value in if value { proxy.scrollTo("bottom", anchor: .bottom) } }
            .overlay(alignment: .bottomTrailing) {
                if !bottom {
                    Button { withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } } label: {
                        Image(systemName: "arrow.down").frame(width: 44, height: 44).background(.regularMaterial, in: .circle)
                    }.padding(.trailing, 16).padding(.bottom, 10).accessibilityLabel("回到最新")
                }
            }
        }
    }

    @ViewBuilder
    private var controls: some View {
        if let session = current, session.running || (session.queue ?? 0) > 0 {
            HStack {
                if session.running { ProgressView().controlSize(.small) }
                Text(session.progress).font(.subheadline).foregroundStyle(.secondary)
                Spacer()
                if session.running && store.overview?.rights.stop == true {
                    Button(role: .destructive) { stopping = true } label: {
                        Label("停止", systemImage: "stop.fill").font(.subheadline)
                            .frame(minHeight: 44)
                    }
                    .disabled(!store.canAct)
                    .confirmationDialog("停止这项任务？", isPresented: $stopping, titleVisibility: .visible,
                                        presenting: session) { value in
                        Button("停止任务", role: .destructive) {
                            Task { await store.submit(Request(.stop, session: value)) }
                        }
                    } message: { _ in Text("已经执行的修改会保留。") }
                }
            }.padding(.horizontal).frame(minHeight: 50).background(.bar)
        } else if composing || (current != nil && store.overview?.rights.reply == true) {
            VStack(spacing: 4) {
                TextField("发消息给 \(chosenEngine)", text: $text, axis: .vertical)
                    .accessibilityIdentifier("composer").focused($focus).lineLimit(1...6)
                    .padding(.horizontal, 8).padding(.top, 6).disabled(store.working)
                    .contentShape(.rect).onTapGesture { focus = true }
                HStack(spacing: 6) {
                    if writable {
                        Button { edit.toggle() } label: {
                            Label(edit ? "本轮编辑" : "只读", systemImage: edit ? "pencil.line" : "lock")
                                .foregroundStyle(edit ? Color.orange : Color.secondary)
                                .padding(.horizontal, 8).padding(.vertical, 6)
                                .background((edit ? Color.orange : Color.secondary).opacity(0.08), in: .capsule)
                                .frame(minHeight: 44).contentShape(.rect)
                        }.disabled(store.working)
                    } else {
                        Label("只读", systemImage: "lock").foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 4)
                    if store.overview?.rights.models == true && !chosenEngine.isEmpty && text.utf16.count <= 3600 {
                        ModelButton(selection: $model, engine: chosenEngine, session: current, project: project)
                    }
                    if text.utf16.count > 3600 {
                        Text("\(text.utf16.count)/4000").foregroundStyle(text.utf16.count > 4000 ? Color.red : Color.secondary)
                    }
                    Button { prepare() } label: {
                        Image(systemName: "arrow.up.circle.fill").font(.system(size: 35))
                            .foregroundStyle(canSend ? Color.accentColor : Color.secondary.opacity(0.38)).frame(width: 44, height: 44)
                    }.accessibilityLabel("发送").disabled(!canSend)
                }.font(.footnote.weight(.medium))
            }
            .padding(.leading, 10).padding(.trailing, 6).padding(.top, 9).padding(.bottom, 3)
            .background {
                RoundedRectangle(cornerRadius: 21, style: .continuous)
                    .fill(Color(uiColor: .secondarySystemGroupedBackground))
                    .contentShape(.rect).onTapGesture { focus = true }
            }
            .overlay {
                RoundedRectangle(cornerRadius: 21, style: .continuous)
                    .stroke(focus ? Color.accentColor.opacity(0.65) : Color.secondary.opacity(0.26), lineWidth: 0.8)
                    .allowsHitTesting(false)
            }
            .shadow(color: Color.black.opacity(0.055), radius: 12, y: 3)
            .padding(.horizontal, 12).padding(.vertical, 7)
        } else if current != nil {
            Label("仅可查看", systemImage: "lock").font(.footnote).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, minHeight: 46).background(.bar)
        }
    }

    private func prepare() {
        guard canSend else { return }
        var request = Request(.send, session: current)
        request.question = text
        if composing {
            request.engine = chosenEngine
            request.projectId = project.isEmpty ? nil : project
        }
        if store.overview?.rights.models == true { model?.apply(to: &request) }
        request.edit = edit && writable
        if request.edit == true { confirmation = request }
        else { send(request) }
    }

    private func send(_ request: Request) {
        focus = false
        Task {
            if await store.submit(request) {
                edit = false
                text = ""
            }
        }
    }
}
