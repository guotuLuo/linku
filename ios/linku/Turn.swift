import SwiftUI

struct TurnView: View {
    let message: Message
    let session: Session
    let latest: Bool
    @State private var reading = false
    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Text(message.q)
                .textSelection(.enabled).padding(.vertical, 11).padding(.horizontal, 15)
                .background(Color.accentColor.opacity(0.11), in: UnevenRoundedRectangle(
                    topLeadingRadius: 19, bottomLeadingRadius: 19, bottomTrailingRadius: 5, topTrailingRadius: 19))
                .padding(.leading, 26).frame(maxWidth: .infinity, alignment: .trailing)
                .contextMenu { Button("复制") { copyText(message.q) } }
                .padding(.bottom, 7)
            if let steers = message.steers {
                Label(steers, systemImage: "arrow.turn.down.left").font(.subheadline)
                    .foregroundStyle(.secondary).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            if !message.a.isEmpty || message.status != "done" {
                HStack {
                    EngineMark(engine: session.engine)
                    Text(session.engine).font(.subheadline.weight(.semibold))
                    Text(Date(timeIntervalSince1970: Double(message.at) / 1000), format: .dateTime.hour().minute())
                        .font(.caption).foregroundStyle(.secondary)
                }
                if latest { Execution(session: session) }
                if !message.a.isEmpty {
                    Answer(text: message.a).equatable()
                }
                HStack(spacing: 12) {
                    if !message.a.isEmpty { CopyText(value: message.a, showLabel: true) }
                    if (message.changes ?? 0) > 0 { ToolLauncher(session: session, turn: message) }
                }
            }
            if let key = message.textKey {
                Button("查看全文", systemImage: "text.alignleft") { reading = true }
                    .sheet(isPresented: $reading) { FullTurn(session: session, key: key) }
            } else if message.truncated == true && message.status != "busy" {
                Text("长消息可在电脑上查看全文。").font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct FullTurn: View {
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    let session: Session
    let key: String
    @State private var chunks: [TurnText] = []
    @State private var next: Int? = 0
    @State private var failure: String?
    @State private var attempt = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(chunks.enumerated()), id: \.offset) { index, chunk in
                        if index == 0 || chunk.kind != chunks[index-1].kind {
                            Text(chunk.kind == "question" ? "提问" : chunk.kind == "steers" ? "引导" : session.engine)
                                .font(.subheadline.bold()).foregroundStyle(.secondary).padding(.top, 12)
                        }
                        Text(verbatim: chunk.text).textSelection(.enabled)
                    }
                    if let failure {
                        Text(failure).foregroundStyle(.secondary)
                        Button("重试") { self.failure = nil; attempt += 1 }
                    } else if let next {
                        ProgressView().frame(maxWidth: .infinity).padding()
                            .task(id: "\(next)-\(attempt)") { await load(next) }
                    }
                }.padding()
            }.navigationTitle("消息全文").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
                }
        }
    }

    private func load(_ offset: Int) async {
        var request = Request(.turnText, session: session)
        request.revision = key
        request.offset = offset
        do {
            if offset > 0 { try await Task.sleep(for: .milliseconds(400)) }
            guard let chunk = try await store.remote(request).turnText,
                  chunk.next == nil || (chunk.next ?? 0) > offset else { throw LinkError("消息已变化") }
            guard !Task.isCancelled, next == offset else { return }
            chunks.append(chunk)
            next = chunk.next
        } catch {
            if !Task.isCancelled { failure = error.localizedDescription }
        }
    }
}

private struct Execution: View {
    @EnvironmentObject private var store: Store
    let session: Session
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let steps = session.steps, !steps.isEmpty {
                DisclosureGroup("执行计划 · \(steps.filter { $0.status == "completed" }.count)/\(steps.count)") {
                    ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                        Label(step.step, systemImage: step.status == "completed" ? "checkmark.circle" :
                             step.status == "inProgress" ? "circle.dotted" : "circle")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            if let tools = session.tools, !tools.isEmpty {
                DisclosureGroup("工具运行 · \(tools.count) 项") {
                    ForEach(Array(tools.enumerated()), id: \.offset) { _, tool in
                        HStack {
                            Text(tool.label)
                            Spacer()
                            Image(systemName: tool.status == "done" ? "checkmark" :
                                  tool.status == "busy" ? "ellipsis" : "exclamationmark.triangle")
                                .foregroundStyle(tool.status == "done" ? Color.green : Color.secondary)
                        }
                    }
                }
            }
            if let count = session.changes, count > 0 && store.overview?.rights.diff != true {
                Label("本轮变更 · \(count)", systemImage: "doc.badge.gearshape")
            }
        }.font(.subheadline).foregroundStyle(.secondary)
    }
}

private func copyText(_ value: String) {
    UIPasteboard.general.setItems([["public.utf8-plain-text": value]], options: [.localOnly: true])
}

struct CopyText: View {
    let value: String
    var showLabel = false
    @State private var copied = false

    var body: some View {
        Button {
            copyText(value)
            copied = true
        } label: {
            HStack(spacing: 6) {
                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                if showLabel { Text(copied ? "已复制" : "复制") }
            }
            .font(.footnote).foregroundStyle(copied ? Color.green : Color.secondary).frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain).sensoryFeedback(.success, trigger: copied) { _, new in new }
        .accessibilityLabel(showLabel ? "复制回复" : "复制代码")
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .milliseconds(1300))
            copied = false
        }
    }
}

private struct Answer: View, Equatable {
    let text: String

    private struct SectionText {
        let code: String?
        let value: String
    }

    private var blocks: [SectionText] {
        var list: [SectionText] = []
        var language: String?
        var lines: [String] = []
        func flush() {
            if !lines.isEmpty {
                let content = lines.joined(separator: "\n")
                if !content.isEmpty { list.append(SectionText(code: language, value: content)) }
                lines.removeAll(keepingCapacity: true)
            }
        }
        for line in text.components(separatedBy: "\n") {
            if line.hasPrefix("```") {
                flush()
                language = language == nil ? String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces) : nil
            } else { lines.append(line) }
        }
        flush()
        return list
    }

    var body: some View {
        ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
            if let language = block.code {
                VStack(spacing: 0) {
                    HStack {
                        Label(language.isEmpty ? "纯文本" : language, systemImage: "chevron.left.forwardslash.chevron.right")
                            .font(.caption.weight(.medium)).lineLimit(1).padding(.leading, 14)
                        Spacer()
                        CopyText(value: block.value)
                    }
                    Divider()
                    ScrollView(.horizontal) {
                        Text(verbatim: block.value)
                            .font(.system(.footnote, design: .monospaced))
                            .textSelection(.enabled).padding(14)
                    }
                }
                .background(Color.secondary.opacity(0.065), in: .rect(cornerRadius: 14))
                .overlay { RoundedRectangle(cornerRadius: 14).stroke(Color.secondary.opacity(0.14), lineWidth: 0.6).allowsHitTesting(false) }
            } else {
                let raw = block.value.trimmingCharacters(in: .newlines)
                let rich = try? AttributedString(markdown: raw, options: .init(
                    interpretedSyntax: .inlineOnlyPreservingWhitespace))
                Text(rich ?? AttributedString(raw)).lineSpacing(5)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
                    .environment(\.openURL, OpenURLAction { _ in .discarded })
            }
        }
    }
}
