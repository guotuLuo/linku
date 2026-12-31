import SwiftUI

struct Review: View {
    @EnvironmentObject private var store: Store
    let session: Session
    let request: Approval
    @State private var reviewing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(request.kind == "file" ? "文件变更" : "命令执行", systemImage: "lock.shield")
                .font(.headline)
            Text(verbatim: request.detail)
                .font(.system(.footnote, design: .monospaced)).lineLimit(6)
            if let reason = request.reason { Text(reason).font(.subheadline) }
            HStack {
                Button("拒绝", role: .destructive) { decide(false) }.buttonStyle(.bordered)
                Spacer()
                Button("查看并审批") { reviewing = true }.buttonStyle(.borderedProminent)
            }.disabled(!store.canAct)
        }
        .padding().background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 18))
        .sheet(isPresented: $reviewing) {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        Text(session.subtitle).font(.subheadline).foregroundStyle(.secondary)
                        if let reason = request.reason { Text(reason) }
                        Text(verbatim: request.detail).font(.system(.footnote, design: .monospaced))
                            .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    }.padding()
                }
                .safeAreaInset(edge: .bottom) {
                    Button("允许一次") { decide(true); reviewing = false }
                        .buttonStyle(CallToAction()).padding()
                        .disabled(!store.canAct || store.session?.approval?.id != request.id)
                }
                .navigationTitle(request.kind == "file" ? "确认文件变更" : "确认命令执行")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("取消") { reviewing = false } }
                }
            }
        }
    }

    private func decide(_ allow: Bool) {
        var op = Request(.decide, session: session)
        op.requestId = request.id
        op.allow = allow
        Task { await store.submit(op) }
    }
}

struct AnswerForm: View {
    @EnvironmentObject private var store: Store
    let session: Session
    let input: Questions
    @State private var responses: [String: String] = [:]

    private var values: [String] {
        input.questions.map { (responses[$0.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(input.questions) { item in
                Text(item.header).font(.caption).foregroundStyle(.secondary)
                Text(item.question).font(.headline)
                ForEach(Array((item.options ?? []).enumerated()), id: \.offset) { _, option in
                    Button { responses[item.id] = option.label } label: {
                        HStack(alignment: .top) {
                            Image(systemName: responses[item.id] == option.label ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(.tint)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(option.label)
                                Text(option.description).font(.caption).foregroundStyle(.secondary)
                            }
                        }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                    }.buttonStyle(.plain)
                }
                if item.options?.isEmpty != false || item.isOther == true {
                    TextField("输入回答", text: Binding(
                        get: { responses[item.id] ?? "" }, set: { responses[item.id] = $0 }
                    ), axis: .vertical).lineLimit(1...5).textFieldStyle(.roundedBorder)
                }
            }
            HStack {
                Button("跳过") { answer([]) }
                Spacer()
                Button("回答并继续") { answer(values) }.buttonStyle(.borderedProminent)
                    .disabled(values.contains { $0.isEmpty || $0.utf16.count > 2000 })
            }
        }
        .disabled(!store.canAct)
        .padding().background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 18))
    }

    private func answer(_ values: [String]) {
        var op = Request(.answer, session: session)
        op.requestId = input.id
        op.answers = values
        Task { await store.submit(op) }
    }
}
