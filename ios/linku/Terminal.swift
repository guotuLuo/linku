import SwiftUI

struct RemoteTerminal: View {
    let project: Project
    @EnvironmentObject private var store: Store
    @State private var command = ""
    @State private var output = ""
    @State private var revision: String?
    @State private var running = false
    @State private var sending = false
    @State private var confirm = false
    @State private var stopping = false
    @State private var history: [String] = []
    @State private var error: String?
    @State private var generation = 0
    @State private var follow = true
    @FocusState private var focus: Bool

    private var canSend: Bool {
        store.canAct && !sending && command.utf16.count <= 6000 &&
            !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 7) {
                Circle().fill(running ? Color.green : Color.secondary).frame(width: 7, height: 7)
                Text(running ? "运行中" : "未启动").font(.subheadline)
                Spacer()
                if !output.isEmpty { CopyText(value: output, showLabel: false) }
                if running {
                    Button(role: .destructive) { stopping = true } label: {
                        Label("结束", systemImage: "stop.fill").font(.subheadline)
                            .frame(minWidth: 64, minHeight: 44).contentShape(.rect)
                    }.accessibilityIdentifier("stop-terminal").disabled(sending || !store.canAct)
                }
            }.frame(minHeight: 44).padding(.horizontal)
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        if output.isEmpty {
                            Text(verbatim: "› " + project.name).foregroundStyle(.mint)
                            Text("命令由电脑当前用户执行，可访问项目之外的文件。")
                                .foregroundStyle(.white.opacity(0.7))
                        } else { Text(verbatim: output).foregroundStyle(.white).textSelection(.enabled) }
                        Color.clear.frame(height: 2).id("end")
                    }
                    .font(.system(.footnote, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading).padding(14)
                }
                .background(Color(red: 0.068, green: 0.085, blue: 0.115), in: .rect(cornerRadius: 14))
                .contentShape(.rect)
                .simultaneousGesture(TapGesture().onEnded { focus = false })
                .simultaneousGesture(DragGesture(minimumDistance: 12).onChanged { gesture in
                    if gesture.translation.height > 8 { follow = false }
                })
                .overlay(alignment: .bottomTrailing) {
                    if !follow {
                        Button {
                            follow = true
                            withAnimation { proxy.scrollTo("end", anchor: .bottom) }
                        } label: {
                            Image(systemName: "arrow.down").frame(width: 42, height: 42)
                                .background(.thinMaterial, in: .circle)
                        }.accessibilityLabel("跟随输出").padding(8)
                    }
                }
                .onChange(of: revision) { _, _ in if follow { proxy.scrollTo("end", anchor: .bottom) } }
                .onChange(of: focus) { _, active in if active { proxy.scrollTo("end", anchor: .bottom) } }
                .scrollDismissesKeyboard(.interactively)
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(.orange).padding(.vertical, 6)
            }
            HStack(spacing: 8) {
                if !history.isEmpty {
                    Menu {
                        ForEach(history, id: \.self) { item in Button(item) { command = item } }
                        Button("清空历史", role: .destructive) { history = [] }
                    } label: {
                        Image(systemName: "clock.arrow.circlepath").frame(width: 44, height: 44)
                    }.accessibilityLabel("命令历史")
                }
                TextField("输入命令", text: $command, axis: .vertical)
                    .font(.system(.subheadline, design: .monospaced)).lineLimit(1...5).focused($focus)
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                    .accessibilityIdentifier("shell-command").disabled(sending)
                Button {
                    if running { perform("send") } else { confirm = true }
                } label: {
                    if sending { ProgressView().frame(width: 44, height: 44) }
                    else { Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)).frame(width: 44, height: 44) }
                }.disabled(!canSend).accessibilityLabel("执行命令")
            }.padding(.leading, 12).padding(.trailing, 4).padding(.vertical, 5)
                .background(.background, in: .rect(cornerRadius: 16)).padding(.vertical, 10)
            Text("独立终端 · 15 分钟未输入将自动结束").font(.caption).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 12).padding(.bottom, 6)
        .confirmationDialog("在电脑上启动终端？", isPresented: $confirm, titleVisibility: .visible) {
            Button("启动并执行") { perform("send") }
            Button("取消", role: .cancel) {}
        } message: { Text("将以电脑当前用户权限执行「\(command)」。关闭面板后终端仍会运行。") }
        .alert("结束终端？", isPresented: $stopping) {
            Button("取消", role: .cancel) {}
            Button("结束终端", role: .destructive) { perform("stop") }
        } message: { Text("终端中正在执行的命令也会停止。") }
        // Restart the read loop immediately after sending. Otherwise the first
        // output can stay hidden until the previous idle poll wakes up.
        .task(id: store.online && !sending) {
            guard store.online && !sending else { return }
            while !Task.isCancelled {
                if !sending { await call("read", generation) }
                do { try await Task.sleep(for: .milliseconds(running ? 950 : 3500)) } catch { return }
            }
        }
    }

    private func perform(_ action: String) {
        guard !sending, action != "send" || canSend else { return }
        generation += 1
        sending = true
        focus = false
        follow = true
        Task {
            await call(action, generation)
            sending = false
        }
    }

    private func call(_ action: String, _ ticket: Int) async {
        var request = Request(.terminal)
        request.action = action
        request.projectId = project.id
        request.revision = revision
        if action == "send" { request.command = command }
        do {
            guard let result = try await store.remote(request).terminal else { throw LinkError("未收到终端回复") }
            guard !Task.isCancelled, ticket == generation else { return }
            if revision != result.revision { revision = result.revision }
            if running != result.running { running = result.running }
            if let text = result.text, output != text { output = text }
            if !result.running { stopping = false }
            if action == "send" {
                history.removeAll { $0 == command }
                history.insert(command, at: 0)
                history = Array(history.prefix(20))
                command = ""
            }
            if error != nil { error = nil }
        } catch {
            if !Task.isCancelled && ticket == generation { self.error = error.localizedDescription }
        }
    }
}
