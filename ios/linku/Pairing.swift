import SwiftUI
import VisionKit
import AVFoundation

struct Pairing: View {
    @EnvironmentObject private var store: Store
    @EnvironmentObject private var versions: PhoneUpdates
    @State private var updates = false
    @State private var scanning = false
    @State private var code = ""
    @State private var manual = false
    @State private var invite: Device?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Wordmark()
                Spacer()
                Button { updates = true } label: {
                    HStack(spacing: 6) {
                        Text(versions.available == nil ? "v" + phoneVersion : "有新版本").font(.subheadline)
                        Image(systemName: versions.available == nil ? "info.circle" : "arrow.down.circle.fill")
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }
                .tint(versions.available == nil ? Color.secondary : Color.accentColor)
                .accessibilityLabel("软件更新")
                .accessibilityValue(versions.available?.version ?? phoneVersion)
            }
            .padding(.horizontal, 22)
            .frame(height: 58)
            Spacer(minLength: 12)
            if !focused {
                ZStack(alignment: .bottomTrailing) {
                    Image(systemName: "desktopcomputer")
                        .font(.system(size: 48, weight: .light))
                        .foregroundStyle(.tint)
                        .frame(width: 96, height: 96)
                        .background(.background, in: .rect(cornerRadius: 26))
                        .shadow(color: .black.opacity(0.06), radius: 16, y: 6)
                    Image(systemName: invite == nil ? "qrcode" : "checkmark")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.white)
                        .frame(width: 38, height: 38)
                        .background(Color.accentColor, in: .rect(cornerRadius: 13))
                        .offset(x: 6, y: 6)
                }
                .padding(.bottom, 29)
                .accessibilityHidden(true)
            }
            Text(invite == nil ? "连接你的电脑" : "确认连接")
                .font(.title.bold()).padding(.bottom, 9)
            Text(invite?.address ?? "在电脑的「我 › 设备配对」中生成二维码")
                .font(.subheadline)
                .multilineTextAlignment(.center)
                .foregroundStyle(.secondary)
                .padding(.horizontal)
            Spacer(minLength: 20)
            VStack(spacing: 12) {
                if let invite {
                    Button {
                        Task { await store.connect(invite) }
                    } label: {
                        if store.working {
                            ProgressView().tint(.white).frame(maxWidth: .infinity)
                        } else {
                            Label("连接电脑", systemImage: "link").frame(maxWidth: .infinity)
                        }
                    }
                    .buttonStyle(CallToAction())
                    Button("取消") { self.invite = nil }.frame(minHeight: 44)
                } else if manual {
                    SecureField("粘贴一次性配对码", text: $code)
                        .textContentType(.oneTimeCode)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding().background(.background, in: .rect(cornerRadius: 14))
                        .focused($focused).onSubmit { parse(code) }
                        .onAppear { focused = true }
                    Button("下一步") { parse(code) }
                        .buttonStyle(CallToAction()).disabled(code.isEmpty)
                    Button("取消") { manual = false; code = "" }.frame(minHeight: 44)
                } else {
                    Button { Task { await scan() } } label: {
                        Label("扫描二维码", systemImage: "qrcode.viewfinder")
                    }
                    .buttonStyle(CallToAction())
                    Button { manual = true } label: {
                        Label("输入配对码", systemImage: "keyboard").frame(minHeight: 44)
                    }
                }
                Label("消息在你的设备上加密", systemImage: "lock.shield")
                    .font(.footnote).foregroundStyle(.secondary).padding(.top, 12)
            }
            .disabled(store.working)
            .frame(maxWidth: 420)
            .padding(.horizontal, 28).padding(.bottom, 24)
        }
        .background(Backdrop())
        .sheet(isPresented: $updates) { SoftwareUpdate() }
        .fullScreenCover(isPresented: $scanning) {
            ZStack {
                Camera { value in
                    scanning = false
                    if let value { parse(value) }
                    else { store.problem = "无法使用相机，请改用配对码。" }
                }.ignoresSafeArea()
                VStack {
                    HStack {
                        Text("扫描电脑上的二维码").font(.headline)
                        Spacer()
                        Button("取消") { scanning = false }.frame(minHeight: 44)
                    }
                    .padding(.horizontal, 20).padding(.vertical, 4)
                    .background(.ultraThinMaterial, in: .capsule).padding()
                    Spacer()
                }
            }
        }
    }

    private func scan() async {
        guard DataScannerViewController.isSupported, await AVCaptureDevice.requestAccess(for: .video),
              DataScannerViewController.isAvailable else {
            store.problem = "请允许相机权限，或在电脑上复制配对码后手动输入。"
            return
        }
        scanning = true
    }

    private func parse(_ text: String) {
        code = ""
        focused = false
        do {
            invite = try Device.invitation(text)
            manual = false
        } catch { store.problem = error.localizedDescription }
    }
}

private struct Camera: UIViewControllerRepresentable {
    let complete: (String?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(complete) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced, recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false, isGuidanceEnabled: true, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        let coordinator = context.coordinator
        Task { @MainActor in
            do { try scanner.startScanning() } catch { coordinator.finish(nil) }
        }
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var completed = false
        let complete: (String?) -> Void
        init(_ complete: @escaping (String?) -> Void) { self.complete = complete }

        func finish(_ value: String?) {
            if !completed { completed = true; complete(value) }
        }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            for item in addedItems {
                if case .barcode(let code) = item, let text = code.payloadStringValue {
                    dataScanner.stopScanning()
                    finish(text)
                    break
                }
            }
        }

        func dataScanner(_ dataScanner: DataScannerViewController,
                         becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            finish(nil)
        }
    }
}
