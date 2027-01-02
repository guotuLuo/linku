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
    @State private var chunks: [ReadingSection] = []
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
                        if chunk.kind == "answer" {
                            Answer(text: chunk.text).equatable()
                        } else {
                            Text(verbatim: chunk.text).textSelection(.enabled)
                        }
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
            ReadingSection.append(chunk.text, kind: chunk.kind, to: &chunks)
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
    var label: String? = nil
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
        .accessibilityLabel(label ?? (showLabel ? "复制回复" : "复制代码"))
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .milliseconds(1300))
            copied = false
        }
    }
}

private struct Answer: View, Equatable {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(ReplyMarkdown.blocks(text).enumerated()), id: \.offset) { index, block in
                switch block {
                case .prose(let value):
                    Text(value).lineSpacing(5)
                case let .heading(level, value):
                    Text(value).font(level == 1 ? .title2 : level == 2 ? .title3 : .headline)
                        .fontWeight(.semibold).accessibilityAddTraits(.isHeader)
                        .padding(.top, index == 0 ? 0 : 6)
                case .quote(let value):
                    Text(value).lineSpacing(4).foregroundStyle(.secondary).padding(.leading, 12)
                        .overlay(alignment: .leading) {
                            Capsule().fill(Color.secondary.opacity(0.3)).frame(width: 3)
                        }
                case .divider:
                    Divider().padding(.vertical, 2)
                case let .code(language, value):
                    code(language, value)
                case .table(let table):
                    AnswerTable(table: table)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
        .environment(\.openURL, OpenURLAction { url in
            ReplyMarkdown.isWeb(url) ? .systemAction : .discarded
        })
    }

    private func code(_ language: String, _ value: String) -> some View {
        VStack(spacing: 0) {
            HStack {
                Label(language.isEmpty ? "纯文本" : language, systemImage: "chevron.left.forwardslash.chevron.right")
                    .font(.caption.weight(.medium)).lineLimit(1).padding(.leading, 14)
                Spacer()
                CopyText(value: value)
            }
            Divider()
            ScrollView(.horizontal) {
                Text(verbatim: value).font(.system(.footnote, design: .monospaced)).padding(14)
            }
        }
        .background(Color.secondary.opacity(0.065), in: .rect(cornerRadius: 14))
        .overlay { RoundedRectangle(cornerRadius: 14).stroke(Color.secondary.opacity(0.14), lineWidth: 0.6).allowsHitTesting(false) }
    }
}

private struct AnswerTable: View {
    let table: ReplyMarkdown.Table
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric(relativeTo: .subheadline) private var columnWidth: CGFloat = 152

    var body: some View {
        Group {
            if table.columns.count > 3 || size.isAccessibilitySize {
                ScrollView(.horizontal) {
                    rows.frame(width: columnWidth * CGFloat(table.columns.count))
                }
            } else {
                rows
            }
        }
        .font(.subheadline).monospacedDigit()
        .clipShape(.rect(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(Color.secondary.opacity(0.22), lineWidth: 0.75)
                .allowsHitTesting(false)
        }
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(table.rows.indices, id: \.self) { row in
                if row > 0 { Divider() }
                HStack(alignment: row == 0 ? .center : .top, spacing: 0) {
                    ForEach(table.columns.indices, id: \.self) { column in
                        cell(row: row, column: column)
                    }
                }
                .frame(minHeight: row == 0 ? 44 : 40)
                .background(row == 0 ? Color.secondary.opacity(0.08) : .clear)
            }
        }
    }

    private func cell(row: Int, column: Int) -> some View {
        let alignment = table.columns[column]
        let copy = row == 0 && column == table.columns.count - 1
        return Text(table.rows[row][column])
            .fontWeight(row == 0 ? .semibold : nil)
            .multilineTextAlignment(alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
            .frame(maxWidth: .infinity, alignment: alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
            .padding(.leading, copy && alignment == .trailing ? 42 : 12)
            .padding(.trailing, copy && alignment != .trailing ? 42 : 12)
            .padding(.vertical, 10)
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: row == 0 ? 44 : 40)
            .accessibilityAddTraits(row == 0 ? .isHeader : [])
            .overlay(alignment: alignment == .trailing ? .leading : .trailing) {
                if copy { CopyText(value: table.clipboard, label: "复制表格") }
            }
    }
}
