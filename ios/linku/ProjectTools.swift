import SwiftUI

private enum Panel: String, CaseIterable {
    case files = "文件", diff = "变更", terminal = "终端"
}

struct ToolLauncher: View {
    @EnvironmentObject private var store: Store
    var session: Session? = nil
    var projectId: String? = nil
    var turn: Message? = nil
    @State private var presented = false

    private var projects: [Project] {
        guard let view = store.overview else { return [] }
        if let session { return view.projects.filter { $0.id == session.projectId } }
        if let projectId { return view.projects.filter { $0.id == projectId } }
        return view.projects.filter {
            view.rights.files == true || view.rights.terminal == true || (view.rights.diff == true && $0.git == true)
        }
    }
    private var canReview: Bool { session?.project != nil && store.overview?.rights.diff == true }
    private var available: Bool {
        if turn != nil { return canReview }
        guard let rights = store.overview?.rights else { return false }
        return canReview || (!projects.isEmpty &&
            (rights.files == true || rights.terminal == true || (rights.diff == true && projects.contains { $0.git == true })))
    }

    var body: some View {
        if available {
            Button { presented = true } label: {
                if let turn {
                    HStack(spacing: 7) {
                        Image(systemName: "plus.forwardslash.minus")
                        Text("本轮变更 · \(turn.changes ?? 0)")
                        Image(systemName: "chevron.right").font(.caption2)
                    }
                    .font(.subheadline.weight(.medium)).padding(.horizontal, 12).frame(minHeight: 40)
                    .background(.tint.opacity(0.08), in: .rect(cornerRadius: 12))
                } else {
                    Image(systemName: session == nil && projectId == nil ? "folder" : "square.grid.2x2")
                        .font(.title3).frame(width: 44, height: 44).contentShape(.rect)
                        .accessibilityLabel("项目工具")
                }
            }
            .disabled(!store.online)
            .accessibilityIdentifier(turn == nil ? "project-tools" : "turn-diff")
            .sheet(isPresented: $presented) {
                ProjectTools(projects: projects, session: session, turn: turn)
                    .presentationDragIndicator(.visible)
            }
        }
    }
}

private struct ProjectTools: View {
    let projects: [Project]
    let session: Session?
    let turn: Message?
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var selection: Panel?
    @State private var chosen: String?
    private var project: Project? {
        if let chosen { return projects.first { $0.id == chosen } }
        return projects.first
    }
    private var panels: [Panel] {
        guard let rights = store.overview?.rights else { return [] }
        return Panel.allCases.filter { panel in
            switch panel {
            case .files: return project != nil && rights.files == true
            case .terminal: return project != nil && rights.terminal == true
            case .diff: return (session?.project != nil || project?.git == true) && rights.diff == true
            }
        }
    }
    private var mode: Panel? {
        if let selection, panels.contains(selection) { return selection }
        if session != nil && panels.contains(.diff) { return .diff }
        return panels.first
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ConnectionWarning()
                if panels.count > 1, let mode {
                    Picker("项目工具", selection: Binding(get: { mode }, set: { selection = $0 })) {
                        ForEach(panels, id: \.self) { Text($0.rawValue).tag($0) }
                    }.pickerStyle(.segmented).padding(.horizontal).padding(.vertical, 10)
                }
                Group {
                    switch mode {
                    case .files: if let project { FileBrowser(project: project) }
                    case .terminal: if let project { RemoteTerminal(project: project) }
                    case .diff: DiffView(project: project, session: session, turn: turn)
                    case nil: ContentUnavailableView("已停止共享", systemImage: "lock")
                    }
                }.id(project?.id)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    if projects.count > 1 {
                        Menu {
                            ForEach(projects) { item in
                                Button { chosen = item.id } label: {
                                    if item.id == project?.id { Label(item.name, systemImage: "checkmark") }
                                    else { Text(item.name) }
                                }
                            }
                        } label: {
                            HStack(spacing: 5) {
                                Text(project?.name ?? "选择项目").font(.headline).lineLimit(1)
                                Image(systemName: "chevron.down").font(.caption)
                            }.foregroundStyle(.primary)
                        }
                    } else { Text(project?.name ?? session?.project ?? "项目工具").font(.headline).lineLimit(1) }
                }
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
        }
        .onChange(of: panels) { _, _ in dismiss() }
        .onChange(of: projects.map(\.id)) { _, _ in dismiss() }
        .onChange(of: store.overview?.rights.upload) { _, _ in dismiss() }
        .onChange(of: store.records.map(\.id)) { _, ids in
            if let session, !ids.contains(session.id) { dismiss() }
        }
    }
}

struct ProjectError: View {
    let message: String
    let retry: () -> Void
    var body: some View {
        ContentUnavailableView {
            Label("暂时无法显示", systemImage: "exclamationmark.circle")
        } description: { Text(message) } actions: {
            Button("重新载入", action: retry).buttonStyle(.bordered)
        }
    }
}

private enum DiffScope: String, CaseIterable {
    case turn = "本轮", session = "会话", project = "工作区"
    var key: String {
        switch self {
        case .turn: "turn"
        case .session: "session"
        case .project: "project"
        }
    }
}

private struct DiffView: View {
    let project: Project?
    let session: Session?
    let turn: Message?
    @EnvironmentObject private var store: Store
    @State private var selected: DiffScope?
    @State private var patch: Patch?
    @State private var error: String?
    @State private var version = 0
    @State private var expanded = Set<String>()
    private var scopes: [DiffScope] {
        DiffScope.allCases.filter {
            switch $0 {
            case .turn: return turn != nil || (session?.changes ?? 0) > 0 || (session?.running == true && project != nil)
            case .session: return session != nil
            case .project: return project?.git == true
            }
        }
    }
    private var scope: DiffScope {
        if let selected, scopes.contains(selected) { return selected }
        return scopes.first ?? .project
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                ForEach(scopes, id: \.self) { value in
                    Button(value.rawValue) { selected = value }
                        .foregroundStyle(scope == value ? Color.accentColor : Color.secondary)
                        .font(.subheadline.weight(scope == value ? .semibold : .regular)).frame(minHeight: 44)
                }
                Spacer()
                Button { version += 1 } label: {
                    Image(systemName: "arrow.clockwise").frame(width: 40, height: 44)
                }.accessibilityLabel("刷新变更")
            }.padding(.horizontal)
            if let error { ProjectError(message: error) { version += 1 } }
            else if let patch {
                if patch.files.isEmpty {
                    ContentUnavailableView(patch.partial == true ? "没有可展示的变更" : "没有代码变更",
                                           systemImage: "checkmark.circle")
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            HStack {
                                Text(scope == .project ? patch.branch : "\(patch.files.count) 个文件").lineLimit(1)
                                Spacer()
                                Stats(plus: patch.files.reduce(0) { $0 + $1.plus }, minus: patch.files.reduce(0) { $0 + $1.minus })
                            }.font(.footnote).foregroundStyle(.secondary)
                            if patch.partial == true {
                                Text("仅展示部分变更").font(.caption).foregroundStyle(.secondary)
                            }
                            ForEach(patch.files) { file in
                                fileView(file)
                            }
                        }.padding(.horizontal, 14).padding(.bottom)
                    }
                }
            } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: "\(scope.key):\(version)") { await load() }
    }

    private func fileView(_ file: Patch.File) -> some View {
        let open = expanded.contains(file.id)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                if open { expanded.remove(file.id) } else { expanded.insert(file.id) }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.caption)
                    Text(file.name).font(.subheadline.weight(.medium)).truncationMode(.middle).lineLimit(1)
                    Spacer(minLength: 4)
                    Stats(plus: file.plus, minus: file.minus)
                }.padding(.horizontal, 12).frame(minHeight: 46).contentShape(.rect)
            }.buttonStyle(.plain)
            if open {
                Divider()
                if let note = file.note { Text(note).font(.footnote).foregroundStyle(.secondary).padding(10) }
                if !file.lines.isEmpty {
                    ScrollView(.horizontal) {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(file.lines.enumerated()), id: \.offset) { _, line in
                                DiffLine(line: line)
                            }
                        }
                        .frame(minWidth: 360, alignment: .leading)
                    }
                }
            }
        }.background(.background, in: .rect(cornerRadius: 14)).clipShape(.rect(cornerRadius: 14))
    }

    private func load() async {
        error = nil
        patch = nil
        var request = Request(.diff, session: scope == .project ? nil : session)
        if scope == .project { request.projectId = project?.id }
        if scope == .turn, let turn { request.at = turn.at }
        request.scope = scope.key
        do {
            guard let result = try await store.remote(request).diff else { throw LinkError("未收到变更") }
            try Task.checkCancellation()
            expanded = Set(result.files.prefix(1).map(\.name))
            patch = result
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

private struct Stats: View {
    let plus, minus: Int
    var body: some View {
        HStack(spacing: 7) {
            Text("+\(plus)").foregroundStyle(.green)
            Text("−\(minus)").foregroundStyle(.red)
        }.font(.caption.monospacedDigit().weight(.semibold))
    }
}

private struct DiffLine: View {
    let line: String
    private var color: Color {
        if line.hasPrefix("+") { return .green }
        if line.hasPrefix("-") { return .red }
        if line.hasPrefix("@@") { return .accentColor }
        return .clear
    }
    var body: some View {
        Text(verbatim: line.isEmpty ? " " : line).font(.system(.caption, design: .monospaced))
            .textSelection(.enabled).fixedSize().padding(.horizontal, 10).padding(.vertical, 3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(line.hasPrefix("@@") ? Color.accentColor : Color.primary)
            .background(color.opacity(0.12))
    }
}
