import SwiftUI
import LocalAuthentication

@main
struct LinkuApp: App {
    @StateObject private var store = Store()
    @StateObject private var updates = PhoneUpdates()
    @Environment(\.scenePhase) private var phase
    @AppStorage("lockOnBackground") private var lock = false
    @State private var unlocked = false
    @State private var authenticating = false
    @State private var launching = true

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
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .allowsHitTesting(!launching && phase == .active)
            .accessibilityHidden(launching || phase != .active)
            .overlay {
                if launching {
                    LaunchCover(launching: $launching, active: phase == .active)
                        .ignoresSafeArea()
                        .transition(.opacity)
                        .accessibilityHidden(true)
                } else if phase == .background {
                    // Keep the interactive home gesture live. Only the actual
                    // background snapshot needs an opaque privacy cover.
                    Color(uiColor: .systemBackground).ignoresSafeArea()
                        .accessibilityHidden(true)
                }
            }
            .statusBarHidden(launching)
            .tint(Color.accentColor)
            .environmentObject(store)
            .environmentObject(updates)
            .task(id: phase == .active && (!lock || unlocked) && updates.automatic) {
                guard phase == .active, !lock || unlocked, updates.automatic else { return }
                await updates.check()
            }
            .alert("linku", isPresented: Binding(get: { store.problem != nil }, set: {
                if !$0 { store.problem = nil }
            })) { Button("好", role: .cancel) { store.problem = nil } }
               message: { Text(store.problem ?? "") }
            .onChange(of: phase, initial: true) { _, next in
                if next == .inactive {
                    store.pauseForTransition()
                    return
                }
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

// The first SwiftUI frame matches the centered, 112 pt mark in LaunchScreen.
// Returning from the switcher never replays the launch animation.
private struct LaunchCover: View {
    @Binding var launching: Bool
    let active: Bool
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var elapsed = 0.0
    private let duration = 0.68
    private var progress: Double {
        let t = max(0, min(1, (elapsed - 0.08) / duration))
        return t * t * (3 - 2 * t)
    }
    private let unit: CGFloat = 112 / 128

    var body: some View {
        TimelineView(.animation(paused: !active || !launching || reduced)) { frame in
            Color.black.overlay { mark }
                .onChange(of: frame.date) { previous, date in
                    // The system can still be presenting its launch snapshot when
                    // the scene becomes active. Don't count stalled frames as motion.
                    guard launching, active, !reduced else { return }
                    elapsed += min(1.0 / 30, max(0, date.timeIntervalSince(previous)))
                    if progress >= 1 { finish() }
                }
        }
        .onChange(of: active && reduced, initial: true) { _, skip in
            if launching && skip { finish() }
        }
    }

    private func finish() {
        withAnimation(.easeOut(duration: reduced ? 0.12 : 0.18)) { launching = false }
    }

    private var mark: some View {
        ZStack {
            Circle().stroke(.white, lineWidth: 10 * unit)
                .frame(width: 68 * unit, height: 68 * unit)
            Circle().trim(from: 0.75, to: 1)
                .stroke(Color(red: 40 / 255, green: 123 / 255, blue: 1), lineWidth: 10 * unit)
                .frame(width: 100 * unit, height: 100 * unit)
                .rotationEffect(.degrees(progress * 360))
        }
        .offset(x: -4 * unit, y: 4 * unit)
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

struct WorkspacePaper: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        if scheme == .dark { Backdrop() }
        else { Color(uiColor: .systemBackground).ignoresSafeArea() }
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

// Keep press feedback local to the control. A network refresh should never
// animate the whole conversation or change the size of a tap target.
struct PressFeedback: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let pressed: Bool
    let scale: CGFloat

    func body(content: Content) -> some View {
        content
            .scaleEffect(pressed && !reduceMotion ? scale : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: pressed ? 0.075 : 0.16), value: pressed)
    }
}

struct CallToAction: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).frame(maxWidth: .infinity, minHeight: 52)
            .background(Color.accentColor, in: .rect(cornerRadius: 16)).foregroundStyle(.white)
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.78 : 1)
            .modifier(PressFeedback(pressed: configuration.isPressed, scale: 0.985))
            .contentShape(.rect(cornerRadius: 16))
    }
}

struct EngineMark: View {
    let engine: String
    private var color: Color {
        switch engine {
        case "Codex": .blue
        case "DSH": .indigo
        default: .primary
        }
    }
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 11, style: .continuous).fill(color.opacity(0.09))
            if engine == "Codex" {
                Image(systemName: "cloud").font(.system(size: 19, weight: .semibold))
                Image(systemName: "chevron.right").font(.system(size: 7, weight: .bold)).offset(x: -2, y: 0.5)
                Rectangle().frame(width: 4, height: 1.5).offset(x: 3, y: 3)
            } else if engine == "OpenCode" {
                Rectangle().stroke(lineWidth: 3).frame(width: 12, height: 14)
                Rectangle().opacity(0.35).frame(width: 9, height: 6).offset(y: 2.5)
            } else {
                Path { p in
                    p.move(to: CGPoint(x: 2, y: 7))
                    p.addCurve(to: CGPoint(x: 11.8, y: 6.5), control1: CGPoint(x: 4.6, y: 3.7), control2: CGPoint(x: 8, y: 3.4))
                    p.addLine(to: CGPoint(x: 15.8, y: 10.1))
                    p.addCurve(to: CGPoint(x: 19.6, y: 8.5), control1: CGPoint(x: 17.4, y: 7.9), control2: CGPoint(x: 18.2, y: 8))
                    p.addQuadCurve(to: CGPoint(x: 23.1, y: 5.9), control: CGPoint(x: 20, y: 6.3))
                    p.addQuadCurve(to: CGPoint(x: 19.9, y: 10.9), control: CGPoint(x: 23, y: 10.2))
                    p.addQuadCurve(to: CGPoint(x: 16.9, y: 17.2), control: CGPoint(x: 20.4, y: 15.1))
                    p.addLine(to: CGPoint(x: 18.7, y: 19.8))
                    p.addQuadCurve(to: CGPoint(x: 12.9, y: 18.3), control: CGPoint(x: 15.3, y: 20))
                    p.addCurve(to: CGPoint(x: 1, y: 10.3), control1: CGPoint(x: 6.5, y: 19.8), control2: CGPoint(x: 1, y: 15.3))
                    p.closeSubpath()
                    p.move(to: CGPoint(x: 3.3, y: 8.4))
                    p.addQuadCurve(to: CGPoint(x: 8.1, y: 9.5), control: CGPoint(x: 5.7, y: 6.9))
                    p.addLine(to: CGPoint(x: 12.7, y: 14.5))
                    p.addQuadCurve(to: CGPoint(x: 3.3, y: 8.4), control: CGPoint(x: 6, y: 15.3))
                    p.closeSubpath()
                }.fill(style: FillStyle(eoFill: true)).frame(width: 24, height: 24)
            }
        }.foregroundStyle(color).frame(width: 34, height: 34).accessibilityHidden(true)
    }
}

// Increase the tap area without changing the visual density of navigation bars.
struct ToolButtonStyle: ButtonStyle {
    var tinted = true
    var prominent = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let fill = prominent ? Color(red: 0.20, green: 0.36, blue: 0.89) : Color.secondary.opacity(tinted ? 0.11 : 0)
        configuration.label.frame(minWidth: 44, minHeight: 44)
            .background(fill, in: .rect(cornerRadius: 14))
            .foregroundStyle(prominent ? Color.white : Color.primary)
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.65 : 1)
            .modifier(PressFeedback(pressed: configuration.isPressed, scale: 0.94))
            .contentShape(.rect)
    }
}
