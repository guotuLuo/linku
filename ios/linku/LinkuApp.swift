import SwiftUI
import LocalAuthentication

@main
struct LinkuApp: App {
    @StateObject private var store = Store()
    @Environment(\.scenePhase) private var phase
    @AppStorage("lockOnBackground") private var lock = false
    @State private var unlocked = false
    @State private var authenticating = false

    var body: some Scene {
        WindowGroup {
            ZStack {
                if lock && !unlocked {
                    VStack(spacing: 24) {
                        Wordmark()
                        Button { authenticate() } label: {
                            Label("解锁 linku", systemImage: "lock.open").padding(.horizontal)
                        }
                        .buttonStyle(.borderedProminent)
                    }
                } else if store.device == nil {
                    Pairing()
                } else {
                    Workspace()
                }
                if phase != .active {
                    Color(uiColor: .systemBackground).ignoresSafeArea().overlay { Wordmark() }
                        .accessibilityHidden(true)
                }
            }
            .environmentObject(store)
            .alert("linku", isPresented: Binding(get: { store.problem != nil }, set: {
                if !$0 { store.problem = nil }
            })) { Button("好", role: .cancel) { store.problem = nil } }
               message: { Text(store.problem ?? "") }
            .onChange(of: phase, initial: true) { _, next in
                if next == .background { unlocked = false }
                store.foreground(next == .active && (!lock || unlocked))
            }
            .onChange(of: lock) { _, _ in unlocked = true }
        }
    }

    private func authenticate() {
        if authenticating { return }
        authenticating = true
        Task {
            defer { authenticating = false }
            do {
                if try await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "查看你的电脑会话") {
                    unlocked = true
                    store.foreground(phase == .active)
                }
            } catch { store.problem = "无法解锁，请重试。" }
        }
    }
}

struct Wordmark: View {
    var body: some View {
        HStack(spacing: 8) {
            Image("Mark").resizable().frame(width: 29, height: 29).clipShape(.rect(cornerRadius: 8))
            Text(verbatim: "linku").font(.system(size: 22, weight: .bold)).tracking(-1)
        }
        .accessibilityElement(children: .combine)
    }
}

struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        ZStack {
            Color(uiColor: .systemGroupedBackground)
            if scheme == .dark {
                LinearGradient(colors: [Color(red: 0.16, green: 0.12, blue: 0.22),
                    Color(red: 0.067, green: 0.068, blue: 0.085), Color(uiColor: .systemBackground)],
                    startPoint: .topTrailing, endPoint: .bottomLeading)
            }
        }.ignoresSafeArea()
    }
}

struct CallToAction: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).frame(maxWidth: .infinity, minHeight: 52)
            .background(Color.accentColor, in: .rect(cornerRadius: 16)).foregroundStyle(.white)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.75 : 1)
    }
}

struct EngineMark: View {
    let engine: String
    var body: some View {
        Image(systemName: engine == "Codex" ? "cloud" : engine == "DSH" ? "water.waves" : "terminal")
            .font(.body.weight(.medium))
            .foregroundStyle(engine == "DSH" ? Color.indigo : Color.accentColor)
            .frame(width: 34, height: 34)
            .background(Color(uiColor: .tertiarySystemFill), in: .rect(cornerRadius: 11))
            .accessibilityHidden(true)
    }
}
