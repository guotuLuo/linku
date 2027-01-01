import SwiftUI

struct LibraryLauncher: View {
    @EnvironmentObject private var store: Store
    @State private var presented = false
    @State private var destination: Store.Screen?

    var body: some View {
        Button { presented = true } label: {
            Image(systemName: "folder").font(.title3)
                .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(ToolButtonStyle(tinted: true))
        .accessibilityLabel("项目与导入")
        .accessibilityIdentifier("library")
        .disabled(!store.online)
        .sheet(isPresented: $presented, onDismiss: {
            guard let next = destination else { return }
            destination = nil
            guard store.overview?.rights.personal == true else { return }
            store.tab = .sessions
            store.path = [next]
        }) {
            LibraryHome { next in
                destination = next
                presented = false
            }
        }
    }
}

private typealias OpenScreen = (Store.Screen?) -> Void

private struct LibraryHome: View {
    @EnvironmentObject private var store: Store
    let open: OpenScreen
    @State private var added: String?
    @State private var editing: EditMode = .inactive

    var body: some View {
        let groups = Dictionary(grouping: store.records, by: \.projectId)
        NavigationStack {
            List {
                Section {
                    NavigationLink {
                        FolderBrowser { id in
                            added = id
                            store.refresh()
                        }
                    } label: {
                        Label("添加文件夹", systemImage: "folder.badge.plus")
                    }.accessibilityIdentifier("choose-folder")
                    NavigationLink {
                        HistoryBrowser(open: open)
                    } label: {
                        Label("导入本机会话", systemImage: "tray.and.arrow.down")
                    }.accessibilityIdentifier("import-history")
                }
                .disabled(editing.isEditing)
                if let projects = store.overview?.projects, !projects.isEmpty {
                    Section("电脑上的项目") {
                        ForEach(projects) { project in
                            NavigationLink {
                                ProjectSessions(project: project, open: open)
                            } label: {
                                HStack {
                                    Image(systemName: "folder").foregroundStyle(.secondary)
                                    Text(project.name).lineLimit(1).truncationMode(.middle)
                                    Spacer()
                                    if project.id == added {
                                        Image(systemName: "checkmark").foregroundStyle(.tint)
                                            .accessibilityLabel("已添加")
                                    } else {
                                        Text(groups[project.id]?.count ?? 0, format: .number)
                                            .foregroundStyle(.secondary).monospacedDigit()
                                    }
                                }
                            }
                        }
                        .onMove { offsets, destination in
                            guard offsets.count == 1, let index = offsets.first, projects.indices.contains(index) else { return }
                            let before = projects.indices.contains(destination) ? projects[destination].id : nil
                            store.moveProject(projects[index].id, before: before)
                        }
                        .moveDisabled(store.overview?.canOrganize != true || store.arranging || !store.online)
                    }
                }
            }
            .environment(\.editMode, $editing)
            .navigationTitle("项目与导入")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !editing.isEditing, store.overview?.canOrganize == true, (store.overview?.projects.count ?? 0) > 1 {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("编辑") { withAnimation { editing = .active } }.disabled(!store.online)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") {
                        if editing.isEditing { withAnimation { editing = .inactive } }
                        else { open(nil) }
                    }
                }
            }
        }
        .onChange(of: store.overview?.rights.personal) { _, value in
            if value != true { open(nil) }
        }
    }
}

private struct ProjectSessions: View {
    @EnvironmentObject private var store: Store
    let project: Project
    let open: OpenScreen

    var body: some View {
        let sessions = store.records.filter { $0.projectId == project.id }
        List {
            if store.canStart {
                Button { open(.compose(project.id)) } label: {
                    Label("在此项目新建会话", systemImage: "square.and.pencil")
                }
            }
            Section("会话") {
                if sessions.isEmpty { Text("还没有会话").foregroundStyle(.secondary) }
                ForEach(sessions) { session in
                    Button { open(.conversation(session.id)) } label: {
                        HStack(spacing: 10) {
                            EngineMark(engine: session.engine)
                            Text(session.title).lineLimit(2)
                        }.foregroundStyle(.primary)
                    }
                }
            }
        }
        .navigationTitle(project.name)
        .navigationBarTitleDisplayMode(.inline)
        .disabled(!store.online || store.overview?.projects.contains { $0.id == project.id } != true)
    }
}

struct FolderBrowser: View {
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    let added: (String) -> Void
    @State private var path: [RemoteDirectory] = []
    @State private var rows: [RemoteDirectory] = []
    @State private var query = ""
    @State private var loading = true
    @State private var adding = false
    @State private var error: String?
    @State private var reload = UUID()

    var body: some View {
        List {
            if !path.isEmpty {
                Section {
                    Button {
                        path.removeLast()
                        query = ""
                        reload = UUID()
                    } label: {
                        Label("上一级", systemImage: "arrow.turn.up.left")
                    }
                } footer: {
                    Text(path.map(\.name).joined(separator: "  /  ")).lineLimit(2).truncationMode(.head)
                }
            }
            Section(path.isEmpty ? "电脑上的位置" : "子文件夹") {
                if let error {
                    Text(error).font(.subheadline).foregroundStyle(.secondary)
                    Button("重新加载") { reload = UUID() }
                } else if loading {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    let entries = rows.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
                    if entries.isEmpty {
                        Text(query.isEmpty ? "没有子文件夹" : "没有匹配的文件夹").foregroundStyle(.secondary)
                    }
                    ForEach(entries) { row in
                        Button {
                            path.append(row)
                            query = ""
                            reload = UUID()
                        } label: {
                            HStack {
                                Image(systemName: "folder").foregroundStyle(.tint)
                                Text(row.name).lineLimit(1).truncationMode(.middle)
                                Spacer()
                                if row.projectId != nil { Image(systemName: "checkmark").foregroundStyle(.tint) }
                                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                            }.frame(minHeight: 32).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(row.name)
                        .accessibilityIdentifier("directory-" + row.name)
                    }
                }
            }
        }
        .disabled(adding || !store.online)
        .navigationTitle("添加文件夹")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "搜索当前文件夹")
        .safeAreaInset(edge: .bottom) {
            if let current = path.last, current.root != true {
                Button {
                    Task { await add(current) }
                } label: {
                    HStack {
                        if adding { ProgressView().tint(.white) }
                        Text(current.projectId == nil ? "添加「\(current.name)」" : "项目已添加")
                            .lineLimit(1).truncationMode(.middle).frame(maxWidth: .infinity)
                    }.frame(minHeight: 32)
                }
                .buttonStyle(.borderedProminent).padding()
                .accessibilityIdentifier("add-folder")
                .disabled(!store.online || loading || adding || error != nil || current.projectId != nil)
            }
        }
        .task(id: reload) { await load() }
    }

    private func load() async {
        loading = true
        error = nil
        rows = []
        let id = reload
        defer { if reload == id { loading = false } }
        do {
            var offset: Int?
            repeat {
                var request = Request(.projectFolders)
                request.key = path.last?.id
                request.offset = offset
                let result = try await store.remote(request)
                guard reload == id, let folders = result.folders else { return }
                rows += folders
                offset = result.next
            } while offset != nil && !Task.isCancelled
        } catch {
            if reload == id && !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func add(_ current: RemoteDirectory) async {
        guard !adding, current.id == path.last?.id else { return }
        adding = true
        defer { adding = false }
        do {
            var request = Request(.addProject)
            request.key = current.id
            guard let id = try await store.remote(request).id else { throw LinkError("未能添加项目") }
            added(id)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct HistoryBrowser: View {
    @EnvironmentObject private var store: Store
    let open: OpenScreen
    @State private var query = ""
    @State private var engine = ""
    @State private var items: [NativeRecord] = []
    @State private var labels: [String: String] = [:]
    @State private var selected: Set<String> = []
    @State private var linked: [String: String] = [:]
    @State private var copied: [String: String] = [:]
    @State private var refresh = UUID()
    @State private var scanning = true
    @State private var errors: [String] = []
    @State private var confirmation = false
    @State private var progress: String?
    @State private var outcome: String?
    @State private var importing = false
    @State private var stop = false

    private var filtered: [NativeRecord] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return items.filter {
            (engine.isEmpty || $0.engine == engine) && (term.isEmpty ||
            [$0.title, $0.project, labels[$0.id]].compactMap { $0 }.joined(separator: " ").localizedCaseInsensitiveContains(term))
        }
    }

    var body: some View {
        let visible = filtered
        let choices = items.filter { selected.contains($0.id) }
        List {
            Section {
                Picker("引擎", selection: $engine) {
                    Text("全部").tag("")
                    ForEach(["Codex", "DSH", "OpenCode"], id: \.self) { Text($0).tag($0) }
                }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            if !errors.isEmpty {
                Section {
                    ForEach(errors.indices, id: \.self) { index in
                        Text(errors[index]).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            if let outcome { Text(outcome).foregroundStyle(.secondary).font(.subheadline) }
            if scanning { ProgressView("正在读取电脑会话").frame(maxWidth: .infinity) }
            if visible.isEmpty && !scanning {
                ContentUnavailableView("没有匹配的会话", systemImage: "bubble.left.and.bubble.right")
                    .listRowBackground(Color.clear)
            } else {
                Section {
                    ForEach(visible) { row in record(row) }
                } header: {
                    HStack {
                        Text("共 \(visible.count) 条")
                        Spacer()
                        let remaining = visible.filter { $0.archived != true && $0.threadId == nil && linked[$0.id] == nil && $0.copiedId == nil && copied[$0.id] == nil }
                        if !remaining.isEmpty {
                            Button("全选未导入") { selected.formUnion(remaining.map(\.id)) }
                        }
                    }
                }
            }
        }
        .disabled(importing || !store.online)
        .navigationTitle("导入本机会话")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, prompt: "搜索标题、项目或账号")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if selected.isEmpty {
                    Button { refresh = UUID() } label: { Image(systemName: "arrow.clockwise") }
                        .disabled(scanning || importing).accessibilityLabel("重新扫描")
                } else {
                    Button("清空") { selected.removeAll() }.disabled(importing)
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if let progress {
                HStack {
                    Text(progress).font(.subheadline)
                    Spacer()
                    Button(stop ? "正在停止" : "停止") { stop = true }.disabled(stop)
                }.padding().background(.regularMaterial)
            } else if !choices.isEmpty {
                Button { confirmation = true } label: {
                    Text("导入所选 · \(choices.count)").frame(maxWidth: .infinity, minHeight: 32)
                }
                .buttonStyle(.borderedProminent).padding()
                .accessibilityIdentifier("import-selected")
                .disabled(!store.online || scanning || importing)
            }
        }
        .task(id: refresh) { await scan() }
        .interactiveDismissDisabled(importing)
        .navigationBarBackButtonHidden(importing)
        .confirmationDialog("选择导入方式", isPresented: $confirmation, titleVisibility: .visible) {
            if choices.allSatisfy({ $0.resumable && $0.archived != true }) {
                Button("续接原会话") { Task { await add(choices, resume: true) } }
            }
            Button("导入独立副本") { Task { await add(choices, resume: false) } }
            Button("取消", role: .cancel) {}
        } message: {
            let projects = Set(choices.filter { $0.addProject == true }.compactMap(\.project)).sorted()
            if choices.contains(where: { !$0.resumable }) {
                Text("部分原会话或目录不可用，可将文字记录复制到「最近」。")
            } else if !projects.isEmpty {
                Text("续接将同时添加原项目「\(projects.joined(separator: "、"))」。独立副本仅复制文字。")
            } else { Text("续接沿用原引擎和项目，独立副本复制文字到「最近」。") }
        }
    }

    private func record(_ row: NativeRecord) -> some View {
        let existing = linked[row.id] ?? row.threadId
        let copy = copied[row.id] ?? row.copiedId
        return Button {
            if let existing { open(.conversation(existing)) }
            else if !selected.insert(row.id).inserted { selected.remove(row.id) }
        } label: {
            HStack(spacing: 10) {
                EngineMark(engine: row.engine)
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title).font(.body.weight(.medium)).lineLimit(2)
                    let count = row.truncated == true ? "长会话" : "\(row.count) 轮"
                    let detail = [row.project, labels[row.id], count].compactMap { $0 }
                    Text(detail.joined(separator: " · ")).lineLimit(1).truncationMode(.middle)
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 1)
                if row.archived == true { Text("已归档").font(.caption).foregroundStyle(.secondary) }
                else if existing != nil { Text("打开").font(.caption).foregroundStyle(.tint) }
                else {
                    if copy != nil { Text("已复制").font(.caption).foregroundStyle(.secondary) }
                    Image(systemName: selected.contains(row.id) ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(selected.contains(row.id) ? Color.accentColor : Color.secondary)
                }
            }.frame(minHeight: 42).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(row.archived == true)
        .accessibilityIdentifier("history-" + row.title)
        .contextMenu {
            if let copy { Button("打开副本") { open(.conversation(copy)) } }
            if existing != nil && copy == nil && !importing {
                Button("导入独立副本") { Task { await add([row], resume: false) } }
            }
        }
    }

    private func scan() async {
        scanning = true
        let id = refresh
        items = []
        labels = [:]
        linked = [:]
        copied = [:]
        errors = []
        outcome = nil
        var seen: Set<String> = []
        defer { if refresh == id { scanning = false } }
        do {
            guard let sources = try await store.remote(Request(.library)).sources else { throw LinkError("请先更新电脑端 linku") }
            for source in sources {
                guard !Task.isCancelled, refresh == id else { return }
                do {
                    var offset: Int?
                    repeat {
                        var request = Request(.library)
                        request.source = source.id
                        request.offset = offset
                        let result = try await store.remote(request)
                        guard refresh == id, let rows = result.history else { return }
                        let unique = rows.filter { seen.insert($0.id).inserted }
                        for row in unique { labels[row.id] = source.label }
                        items += unique
                        items.sort { $0.at > $1.at }
                        offset = result.next
                    } while offset != nil && !Task.isCancelled
                } catch { if !Task.isCancelled { errors.append(source.label + " · " + error.localizedDescription) } }
            }
        } catch { if !Task.isCancelled { errors.append(error.localizedDescription) } }
    }

    private func add(_ records: [NativeRecord], resume: Bool) async {
        guard !importing else { return }
        importing = true
        stop = false
        errors = []
        outcome = nil
        var success = 0
        let device = store.device?.id
        defer {
            progress = nil
            importing = false
            store.refresh()
        }
        for (index, row) in records.enumerated() {
            guard !stop, !Task.isCancelled, store.online, store.device?.id == device,
                  store.overview?.rights.personal == true else { break }
            progress = "正在导入 \(index + 1) / \(records.count)"
            var request = Request(.importHistory)
            request.key = row.id
            request.mode = resume ? "resume" : "copy"
            do {
                guard let id = try await store.remote(request).id else { throw LinkError("未能添加会话") }
                if resume { linked[row.id] = id } else { copied[row.id] = id }
                selected.remove(row.id)
                success += 1
                if records.count == 1 { open(.conversation(id)) }
            } catch {
                errors.append(row.title + " · " + error.localizedDescription)
                guard let link = error as? LinkError, [404, 422].contains(link.status) else { break }
            }
        }
        outcome = "已导入 \(success) / \(records.count) 条"
    }
}
