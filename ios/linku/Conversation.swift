import SwiftUI

struct Conversation: View {
    @EnvironmentObject private var store: Store
    let screen: Store.Screen
    @State private var engine = ""
    @State private var project = ""
    @State private var text = ""
    @State private var editText = ""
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
    private var queue: SessionQueue? { current?.id == store.page?.id ? store.page?.queue : nil }
    private var editor: QueueEntry? { queue?.editor }
    private var input: String { editor == nil ? text : editText }
    private var waiting: Bool { current?.running == true || (current?.queue ?? 0) > 0 }
    private var canGuide: Bool { editor == nil && queue?.canSteer == true && model == nil }
    private var validInput: Bool {
        store.canAct && !chosenEngine.isEmpty && input.utf16.count <= 4000 &&
            !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    private var canSend: Bool {
        guard validInput else { return false }
        if composing { return store.canStart }
        guard let current, store.page?.id == current.id, store.overview?.rights.reply == true else { return false }
        if let editor { return !editor.write || writable }
        return !waiting || queue?.canAdd == true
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
            openEditor()
            if case .compose(let preferred) = screen, let preferred { project = preferred }
        }
        .onChange(of: editor?.editId) { _, _ in openEditor() }
        .onChange(of: editText) { _, value in
            if let token = editor?.editId { store.rememberEdit(value, token: token) }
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

    private var controls: some View {
        VStack(spacing: 0) {
            if let session = current, waiting {
                taskBar(session)
                if let queue, !queue.items.isEmpty {
                    QueueBar(queue: queue, enabled: store.canAct) { action, entry, target in
                        queueAction(action, entry, target: target)
                    }
                }
            }
            if composing || (current != nil && store.overview?.rights.reply == true) {
                composer
            } else if current != nil && !waiting {
                Label("仅可查看", systemImage: "lock").font(.footnote).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 46)
            }
        }.background(.bar)
    }

    private func taskBar(_ session: Session) -> some View {
        HStack(spacing: 8) {
            if session.running { ProgressView().controlSize(.small) }
            Text(queue?.reason ?? session.progress).lineLimit(1).foregroundStyle(.secondary)
            if let count = session.queue, count > 0 {
                Text("排队 \(count)").foregroundStyle(.secondary).monospacedDigit()
            }
            Spacer(minLength: 0)
            if let first = queue?.items.first, first.canResume == true {
                Button("继续队列") { queueAction("resume", first) }
                    .disabled(!store.canAct).frame(minHeight: 44)
            }
            if session.running && store.overview?.rights.stop == true {
                Button(role: .destructive) { stopping = true } label: {
                    Label("停止", systemImage: "stop.fill").frame(minHeight: 44)
                }
                .disabled(!store.canAct)
                .confirmationDialog("停止这项任务？", isPresented: $stopping, titleVisibility: .visible,
                                    presenting: session) { value in
                    Button("停止任务", role: .destructive) {
                        Task { await store.submit(Request(.stop, session: value)) }
                    }
                } message: { _ in Text("已经执行的修改会保留，后续消息会暂停。") }
            }
        }.font(.footnote.weight(.medium)).padding(.horizontal, 18).frame(minHeight: 36)
    }

    private var composer: some View {
        VStack(spacing: 4) {
            if let editor {
                HStack {
                    Label("编辑排队消息", systemImage: "pencil")
                    Spacer()
                    Button("取消编辑") { queueAction("cancel-edit", editor) }.disabled(!store.canAct)
                }.font(.footnote).padding(.horizontal, 8).frame(minHeight: 32)
            }
            TextField(editor != nil ? "修改消息" : "发消息给 \(chosenEngine)", text: editor != nil ? $editText : $text, axis: .vertical)
                .accessibilityIdentifier("composer").focused($focus).lineLimit(1...(waiting ? 3 : 6))
                .padding(.horizontal, 8).padding(.top, 6).disabled(store.working)
                .contentShape(.rect).onTapGesture { focus = true }
            HStack(spacing: 6) {
                if let editor {
                    Label(editor.write ? "本轮编辑" : "只读", systemImage: editor.write ? "pencil.line" : "lock")
                        .foregroundStyle(.secondary)
                } else if writable {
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
                if input.utf16.count > 3600 {
                    Text("\(input.utf16.count)/4000").foregroundStyle(input.utf16.count > 4000 ? Color.red : Color.secondary)
                } else if editor == nil && store.overview?.rights.models == true && !chosenEngine.isEmpty {
                    ModelButton(selection: $model, engine: chosenEngine, session: current, project: project)
                }
                if canGuide {
                    Button("引导") { prepare(steer: true) }
                        .frame(minWidth: 44, minHeight: 44).disabled(!validInput)
                }
                Button { prepare() } label: {
                    Image(systemName: editor != nil ? "checkmark.circle.fill" : waiting ? "text.badge.plus" : "arrow.up.circle.fill")
                        .font(.system(size: editor == nil && waiting ? 22 : 35))
                        .foregroundStyle(canSend ? Color.accentColor : Color.secondary.opacity(0.38))
                        .frame(width: 44, height: 44).contentShape(.rect)
                }.accessibilityLabel(editor != nil ? "保存修改" : waiting ? "排队" : "发送").disabled(!canSend)
            }.lineLimit(1).font(.footnote.weight(.medium))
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
    }

    private func openEditor() {
        guard let editor, let token = editor.editId else { editText = ""; return }
        editText = store.editDraft(token) ?? editor.text
        focus = true
    }

    private func queueAction(_ action: String, _ item: QueueEntry, target: String? = nil) {
        guard let queue, store.canAct else { return }
        var request = Request(.queue, session: current)
        request.queueKey = queue.key
        request.queueAction = action
        request.item = item.id
        request.target = target
        request.editId = item.editId
        if action == "edit" { request.question = editText }
        request.edit = item.write && ["edit", "resume", "steer"].contains(action)
        if request.edit == true { confirmation = request }
        else { send(request) }
    }

    private func prepare(steer: Bool = false) {
        guard steer ? canGuide && validInput : canSend else { return }
        if let editor { queueAction("edit", editor); return }
        var request = Request(waiting ? .queue : .send, session: current)
        request.question = text
        if waiting {
            request.queueKey = queue?.key
            request.queueAction = steer ? "steer" : "add"
        }
        if composing {
            request.engine = chosenEngine
            request.projectId = project.isEmpty ? nil : project
        }
        if !steer && store.overview?.rights.models == true { model?.apply(to: &request) }
        request.edit = steer ? queue?.steerWrites == true : edit && writable
        if request.edit == true { confirmation = request }
        else { send(request) }
    }

    private func send(_ request: Request) {
        if request.question != nil { focus = false }
        Task {
            guard await store.submit(request) else { return }
            if request.item == nil, let submitted = request.question, text == submitted {
                edit = false
                text = ""
            }
        }
    }
}

private struct QueueBar: View {
    let queue: SessionQueue
    let enabled: Bool
    let perform: (String, QueueEntry, String?) -> Void
    @State private var expanded = true

    var body: some View {
        VStack(spacing: 0) {
            if queue.items.count > 2 {
                Button { withAnimation(.snappy(duration: 0.18)) { expanded.toggle() } } label: {
                    Label(expanded ? "收起队列" : "展开队列", systemImage: expanded ? "chevron.up" : "chevron.down")
                        .font(.caption).frame(maxWidth: .infinity, minHeight: 30)
                }
            }
            if expanded || queue.items.count <= 2 {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Array(queue.items.enumerated()), id: \.element.id) { index, item in
                            HStack(spacing: 8) {
                                Text("\(index + 1)").monospacedDigit().foregroundStyle(.secondary)
                                Text(verbatim: item.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                                if item.attachments ?? 0 > 0 { Image(systemName: "paperclip") }
                                if item.editing == true {
                                    Text("编辑中").font(.caption).foregroundStyle(.secondary)
                                } else {
                                    Menu {
                                        if item.canSteer == true {
                                            Button("引导当前任务", systemImage: "arrow.turn.down.left") { perform("steer", item, nil) }
                                        }
                                        if item.canEdit == true && queue.editing != true {
                                            Button("编辑", systemImage: "pencil") { perform("begin-edit", item, nil) }
                                        }
                                        if index > 0 {
                                            Button("上移", systemImage: "arrow.up") { perform("move", item, queue.items[index-1].id) }
                                        }
                                        if index > 1 {
                                            Button("移到队首", systemImage: "arrow.up.to.line") { perform("move", item, queue.items.first?.id) }
                                        }
                                        if index + 1 < queue.items.count {
                                            Button("下移", systemImage: "arrow.down") { perform("move", item, queue.items[index+1].id) }
                                        }
                                        Button("移除", systemImage: "trash", role: .destructive) { perform("remove", item, nil) }
                                    } label: {
                                        Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(.rect)
                                    }.accessibilityLabel("排队消息 \(index + 1)").disabled(!enabled)
                                }
                            }.font(.subheadline).frame(height: 44).padding(.leading, 18).padding(.trailing, 10)
                        }
                    }
                }.frame(height: CGFloat(min(2, queue.items.count)) * 44).scrollBounceBehavior(.basedOnSize)
            }
        }
    }
}
