import SwiftUI

struct ModelSelection {
    let option: ModelMenu.Option
    let effort, tier: String?

    var label: String {
        let suffix = effort.flatMap { $0 == "default" ? option.inherited : $0 }
        return [option.name, suffix.map(levelName)].compactMap { $0 }.joined(separator: " · ")
    }

    func apply(to request: inout Request) {
        request.choice = option.key
        request.effort = effort
        request.serviceTier = tier
    }
}

private func levelName(_ level: String) -> String {
    switch level {
    case "default": "跟随配置"
    case "minimal": "最低"
    case "low": "低"
    case "medium": "中"
    case "high": "高"
    case "xhigh": "极高"
    default: level.capitalized
    }
}

struct ModelButton: View {
    @Binding var selection: ModelSelection?
    let engine: String
    let session: Session?
    let project: String
    @EnvironmentObject private var store: Store
    @State private var showing = false

    var body: some View {
        Button { showing = true } label: {
            HStack(spacing: 5) {
                if selection?.tier == "priority" { Image(systemName: "bolt.fill") }
                Text(selection?.label ?? session?.model ?? "选择模型").lineLimit(1).truncationMode(.middle)
                Image(systemName: "chevron.down").font(.caption2)
            }.frame(minHeight: 44).contentShape(.rect)
        }
        .accessibilityIdentifier("model-picker")
        .disabled(!store.canAct)
        .sheet(isPresented: $showing) {
            ModelChooser(selection: $selection, engine: engine, session: session, project: project)
                .presentationDetents([.large]).presentationDragIndicator(.visible)
        }
    }
}

private struct ModelChooser: View {
    @Binding var selection: ModelSelection?
    let engine: String
    let session: Session?
    let project: String
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var menu: ModelMenu?
    @State private var filter = ""
    @State private var key = ""
    @State private var effort = "default"
    @State private var tier = ""
    @State private var error: String?
    @State private var attempt = 0
    @State private var source: String?
    @State private var loading = false
    private var option: ModelMenu.Option? { menu?.options.first { $0.key == key } }
    private var visible: [ModelMenu.Option] {
        let search = filter.trimmingCharacters(in: .whitespaces)
        return (menu?.options ?? []).filter {
            search.isEmpty || ($0.label + " " + $0.name).localizedCaseInsensitiveContains(search)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let error { ProjectError(message: error) { attempt += 1 } }
                else if let menu {
                    if menu.options.isEmpty && menu.unavailable != true && (menu.sources ?? []).isEmpty {
                        ContentUnavailableView("没有可用模型", systemImage: "cpu",
                                               description: Text("请检查电脑上的引擎配置和项目策略。"))
                    } else { list }
                } else { ProgressView() }
            }
            .navigationTitle(engine + " 模型").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("应用") {
                        guard let option else { return }
                        selection = ModelSelection(option: option,
                            effort: option.efforts == nil ? nil : effort,
                            tier: option.fast == true && !tier.isEmpty ? tier : nil)
                        dismiss()
                    }.disabled(option == nil || loading || error != nil).accessibilityIdentifier("apply-model")
                }
            }
        }
        .task(id: attempt) { await load() }
        .onChange(of: store.session?.at) { _, _ in dismiss() }
    }

    private var list: some View {
        List {
            if loading {
                Section { ProgressView("正在读取模型…") }
            } else if menu?.unavailable == true {
                Section {
                    Button {
                        attempt += 1
                    } label: {
                        Label("未能读取最新模型，点此重试", systemImage: "arrow.clockwise")
                    }.accessibilityIdentifier("retry-catalog")
                }
            }
            if let sources = menu?.sources, !sources.isEmpty {
                Section {
                    ForEach(sources, id: \.key) { item in
                        Button {
                            source = item.key
                            attempt += 1
                        } label: {
                            Label(item.label, systemImage: "arrow.down.circle")
                        }.disabled(loading).accessibilityIdentifier("load-catalog-" + item.label)
                    }
                } header: { Text("读取其他配置的模型") }
            }
            if let option, let levels = option.efforts {
                Section {
                    Picker("推理等级", selection: $effort) {
                        ForEach(levels, id: \.self) { level in
                            Text(level == "default" && option.inherited != nil ?
                                "跟随配置 · " + levelName(option.inherited!) : levelName(level)).tag(level)
                        }
                    }.accessibilityIdentifier("effort")
                    if option.fast == true {
                        Picker("快速模式", selection: $tier) {
                            Text(option.tier == "priority" ? "跟随配置 · 开" : "跟随配置 · 关").tag("")
                            Text("开启").tag("priority")
                            Text("关闭").tag("default")
                        }
                    }
                } header: { Text(option.name).textCase(nil) }
            }
            Section {
                ForEach(visible) { item in
                    Button {
                        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) { choose(item) }
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.model.isEmpty ? "跟随配置" : item.model).font(.body).foregroundStyle(.primary)
                                Text(item.label + (item.model.isEmpty && !((item.base ?? "").isEmpty) ? " · " + item.name : ""))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if item.key == key {
                                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(.tint)
                            }
                        }.padding(.vertical, 2).contentShape(.rect)
                    }.buttonStyle(.plain).accessibilityIdentifier("model-" + item.model)
                }
                if visible.isEmpty { Text("没有匹配的模型").foregroundStyle(.secondary) }
            } header: { Text(session == nil ? "配置与模型" : "当前配置") }
        }.scrollDismissesKeyboard(.immediately)
         .searchable(text: $filter, placement: .navigationBarDrawer(displayMode: .always), prompt: "搜索模型或配置")
    }

    private func choose(_ item: ModelMenu.Option) {
        key = item.key
        let saved = selection?.option.key == key ? selection : nil
        let inherited = menu?.current == key
        let level = saved?.effort ?? (inherited ? menu?.effort : nil) ?? "default"
        effort = item.efforts?.contains(level) == true ? level : "default"
        tier = saved != nil ? saved?.tier ?? "" : (inherited ? menu?.serviceTier ?? "" : "")
    }

    private func load() async {
        error = nil
        loading = true
        defer { if !Task.isCancelled { loading = false } }
        var request = Request(.models, session: session)
        request.source = source
        if session == nil {
            request.engine = engine
            request.projectId = project.isEmpty ? nil : project
        }
        do {
            guard let menu = try await store.remote(request).models else { throw LinkError("未收到模型列表") }
            try Task.checkCancellation()
            self.menu = menu
            // Reading another directory must not reset the current choice.
            if let item = option {
                if item.efforts?.contains(effort) != true { effort = "default" }
                if item.fast != true { tier = "" }
            } else if let item = menu.options.first(where: { $0.key == (selection?.option.key ?? menu.current) })
                        ?? menu.options.first(where: { $0.key == menu.current }) {
                choose(item)
            }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
