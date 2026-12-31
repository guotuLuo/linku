import SwiftUI
import UniformTypeIdentifiers
import ImageIO
import PhotosUI

private let maxBytes = 8 * 1024 * 1024

private func bytes(_ value: Int) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(value), countStyle: .binary)
}

private struct ExportFile: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    let data: Data
    init(_ data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

// Leave headroom for the background session refresh on a 3 req/s relay.
private func pace(_ start: ContinuousClock.Instant) async throws {
    try await ContinuousClock().sleep(until: start.advanced(by: .milliseconds(510)))
}

struct FileBrowser: View {
    let project: Project
    @EnvironmentObject private var store: Store
    @State private var path: [String] = []
    @State private var folder: Folder?
    @State private var error: String?
    @State private var note: String?
    @State private var query = ""
    @FocusState private var filtering: Bool
    @State private var preview: Folder.Entry?
    @State private var importing = false
    @State private var photo: PhotosPickerItem?
    @State private var pickingPhoto = false
    @State private var pending: Data?
    @State private var filename = ""
    @State private var confirm = false
    @State private var progress: Double?
    @State private var work: Task<Void, Never>?
    @State private var version = 0
    private var directory: String { path.joined(separator: "/") }
    private var writable: Bool { store.overview?.rights.upload == true }
    private var destination: String { ([project.name] + path).joined(separator: "/") }

    var body: some View {
        VStack(spacing: 0) {
            actions
            if let progress {
                HStack {
                    ProgressView(value: progress).progressViewStyle(.linear)
                    Text(progress, format: .percent.precision(.fractionLength(0))).font(.caption.monospacedDigit())
                    Button("取消") { work?.cancel() }
                }.padding(.horizontal).padding(.bottom, 12)
            }
            if let note {
                HStack {
                    Text(note).font(.footnote)
                    Spacer()
                    Button("关闭") { self.note = nil }.font(.footnote)
                }.padding(.horizontal).padding(.bottom, 10)
            }
            if let error { ProjectError(message: error) { version += 1 } }
            else if let folder { contents(folder) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: "\(version)/\(directory)") { await reload() }
        .onDisappear { work?.cancel() }
        .sheet(item: $preview) { entry in
            FilePreview(project: project, name: entry.name, path: (path + [entry.name]).joined(separator: "/"))
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
            guard case .success(let url) = result else {
                if case .failure(let failure) = result { note = failure.localizedDescription }
                return
            }
            read(url)
        }
        .photosPicker(isPresented: $pickingPhoto, selection: $photo, matching: .images)
        .onChange(of: photo) { _, item in
            if let item { read(item) }
        }
        .alert("上传到 \(destination)", isPresented: $confirm) {
            TextField("文件名", text: $filename).autocorrectionDisabled().textInputAutocapitalization(.never)
            Button("取消", role: .cancel) { pending = nil }
            Button("上传") {
                if let data = pending { upload(data) }
                pending = nil
            }
        } message: {
            Text("\(bytes(pending?.count ?? 0)) · 不会覆盖同名文件")
        }
    }

    private var actions: some View {
        HStack(spacing: 6) {
            if !path.isEmpty {
                Button { path.removeLast() } label: {
                    Image(systemName: "chevron.left").frame(width: 44, height: 44)
                }.accessibilityLabel("上级目录")
            }
            Text(path.isEmpty ? "项目文件" : path.joined(separator: " / "))
                .font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.head)
            Spacer()
            Button { version += 1 } label: {
                Image(systemName: "arrow.clockwise").frame(width: 44, height: 44)
            }.accessibilityLabel("刷新文件")
            if writable {
                Menu {
                    Button { importing = true } label: { Label("从文件选择", systemImage: "folder") }
                    Button { pickingPhoto = true } label: { Label("从照片选择", systemImage: "photo") }
                } label: {
                    Image(systemName: "square.and.arrow.up").frame(width: 44, height: 44)
                }.accessibilityLabel("上传文件")
            }
        }.padding(.horizontal, 16).disabled(!store.canAct || work != nil)
    }

    private func fileIcon(_ entry: Folder.Entry) -> some View {
        let ext = (entry.name as NSString).pathExtension.lowercased()
        let icon: (String, Color)
        if entry.folder { icon = ("folder.fill", .accentColor) }
        else if UTType(filenameExtension: ext)?.conforms(to: .image) == true { icon = ("photo", .teal) }
        else {
            switch ext {
            case "ts", "tsx", "js", "jsx", "css", "swift", "py", "go", "java", "rs", "cpp", "json", "html":
                icon = ("chevron.left.forwardslash.chevron.right", .indigo)
            case "zip", "gz", "tar": icon = ("doc.zipper", .orange)
            case "pdf": icon = ("doc.richtext", .red)
            default: icon = ("doc.text", .secondary)
            }
        }
        return Image(systemName: icon.0).foregroundStyle(icon.1).frame(width: 22)
    }

    private func contents(_ value: Folder) -> some View {
        let entries = value.entries.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
        return List {
            if value.entries.count > 10 {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("筛选当前目录", text: $query).focused($filtering).autocorrectionDisabled().textInputAutocapitalization(.never)
                }
            }
            Section {
                ForEach(entries) { item in
                    Button {
                        filtering = false
                        if item.folder { path.append(item.name) }
                        else { preview = item }
                    } label: {
                        HStack(spacing: 12) {
                            fileIcon(item)
                            Text(item.name).font(.subheadline).lineLimit(2).truncationMode(.middle)
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                        }.frame(minHeight: 30).contentShape(.rect)
                    }.buttonStyle(.plain).accessibilityIdentifier("file-" + item.name)
                }
                if entries.isEmpty { Text(query.isEmpty ? "目录中没有可见文件" : "未找到文件").foregroundStyle(.secondary) }
            } footer: {
                if value.truncated { Text("仅显示前 400 项") }
            }
        }.contentMargins(.top, 4, for: .scrollContent).disabled(work != nil)
         .scrollDismissesKeyboard(.immediately)
         .background { Color.clear.contentShape(.rect).onTapGesture { filtering = false } }
    }

    private func reload() async {
        folder = nil
        error = nil
        query = ""
        var request = Request(.folder)
        request.projectId = project.id
        request.path = directory
        do {
            guard let result = try await store.remote(request).folder else { throw LinkError("未收到文件列表") }
            if !Task.isCancelled { folder = result }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func stage(_ data: Data, name: String) throws {
        try Task.checkCancellation()
        guard data.count <= maxBytes else { throw LinkError("单个文件最大 8 MB") }
        pending = data
        filename = name
        confirm = true
    }

    private func read(_ url: URL) {
        work = Task {
            defer { work = nil }
            do {
                let data = try await Task.detached(priority: .userInitiated) {
                    let access = url.startAccessingSecurityScopedResource()
                    defer { if access { url.stopAccessingSecurityScopedResource() } }
                    let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
                    guard info.isRegularFile == true, (info.fileSize ?? 0) <= maxBytes else {
                        throw LinkError("请选择不超过 8 MB 的文件")
                    }
                    let handle = try FileHandle(forReadingFrom: url)
                    defer { try? handle.close() }
                    return try handle.read(upToCount: maxBytes + 1) ?? Data()
                }.value
                try stage(data, name: url.lastPathComponent)
            } catch { if !Task.isCancelled { note = error.localizedDescription } }
        }
    }

    private func read(_ item: PhotosPickerItem) {
        work = Task {
            defer { work = nil; photo = nil }
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else { throw LinkError("无法读取图片") }
                let source = CGImageSourceCreateWithData(data as CFData, nil)
                let ext = source.flatMap { CGImageSourceGetType($0) }.flatMap { UTType($0 as String) }?.preferredFilenameExtension
                try stage(data, name: "IMG-" + String(UUID().uuidString.prefix(8)) + "." + (ext ?? "img"))
            } catch { if !Task.isCancelled { note = error.localizedDescription } }
        }
    }

    private func upload(_ data: Data) {
        guard writable, work == nil, !filename.isEmpty, !filename.contains("/"), !filename.contains("\\") else {
            note = "请检查文件名和上传权限"
            return
        }
        let name = filename
        let target = (path + [name]).joined(separator: "/")
        work = Task {
            progress = 0
            note = nil
            defer { progress = nil; work = nil }
            do {
                let transfer = UUID().uuidString.lowercased()
                var offset = 0
                repeat {
                    let start = ContinuousClock.now
                    let end = min(offset + 36 * 1024, data.count)
                    var request = Request(.upload)
                    request.projectId = project.id
                    request.path = target
                    request.transfer = transfer
                    request.total = data.count
                    request.offset = offset
                    request.data = data.subdata(in: offset..<end).base64URL
                    guard try await store.remote(request).offset == end else { throw LinkError("上传进度未确认，请刷新目录") }
                    offset = end
                    progress = Double(offset) / Double(max(1, data.count))
                    if offset < data.count { try await pace(start) }
                } while offset < data.count
                note = "已上传 " + name
                version += 1
            } catch {
                note = Task.isCancelled ? "已停止传输，请刷新目录确认" : error.localizedDescription
            }
        }
    }
}

private struct FilePreview: View {
    let project: Project
    let name, path: String
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var file: ProjectFile?
    @State private var prepared: ExportFile?
    @State private var image: UIImage?
    @State private var saving = false
    @State private var error: String?
    @State private var note: String?
    @State private var version = 0
    @State private var work: Task<Void, Never>?
    @State private var progress = 0.0
    @State private var scale: CGFloat = 1
    @GestureState private var zoom: CGFloat = 1

    private var type: UTType { UTType(filenameExtension: (name as NSString).pathExtension) ?? .data }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let error { ProjectError(message: error) { version += 1 } }
                else if let file {
                    HStack {
                        Text(bytes(file.size)).font(.caption).foregroundStyle(.secondary)
                        if file.truncated == true && file.text != nil {
                            Text("仅预览前 128 KB").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let text = file.text { CopyText(value: text, showLabel: false) }
                        if work != nil {
                            ProgressView(value: progress).frame(width: 80)
                            Button("取消") { work?.cancel() }.font(.subheadline)
                        } else if file.size <= maxBytes {
                            Button {
                                if prepared != nil { saving = true } else { download(file, show: false) }
                            } label: { Label("保存", systemImage: "square.and.arrow.down") }
                                .font(.subheadline).accessibilityLabel("保存到文件")
                        } else { Text("超过 8 MB").font(.caption).foregroundStyle(.secondary) }
                    }.padding(.horizontal).frame(minHeight: 48).background(.bar)
                    if let note {
                        Text(note).foregroundStyle(.secondary).font(.footnote).padding(8)
                    }
                    if let image {
                        GeometryReader { geo in
                            ScrollView([.horizontal, .vertical]) {
                                let factor = min(6, max(1, scale * zoom))
                                Image(uiImage: image).resizable().scaledToFit()
                                    .frame(width: geo.size.width * factor, height: geo.size.height * factor)
                                    .gesture(MagnifyGesture().updating($zoom) { value, state, _ in
                                        state = value.magnification
                                    }.onEnded { scale = min(6, max(1, scale * $0.magnification)) })
                                    .onTapGesture(count: 2) { scale = scale == 1 ? 2.5 : 1 }
                            }
                        }
                    } else if let text = file.text {
                        ScrollView {
                            Text(verbatim: text.isEmpty ? "空文件" : text)
                                .font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading).padding()
                        }
                    } else if work != nil { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                    else {
                        ContentUnavailableView("无法直接预览", systemImage: "doc",
                            description: Text(file.size <= maxBytes ? "保存到「文件」后用其他应用打开。" : "请在电脑上查看。"))
                    }
                } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
            }
            .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("返回") { dismiss() } } }
        }
        .task(id: version) {
            error = nil
            var request = Request(.preview)
            request.projectId = project.id
            request.path = path
            do {
                guard let result = try await store.remote(request).file else { throw LinkError("无法预览") }
                file = result
                if result.size <= maxBytes && type.conforms(to: .image) { download(result, show: true) }
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
        .onDisappear { work?.cancel() }
        .fileExporter(isPresented: $saving, document: prepared, contentType: .data, defaultFilename: name) { result in
            switch result {
            case .success: note = "已保存到「文件」"
            case .failure(let failure): note = failure.localizedDescription
            }
        }
    }

    private func download(_ file: ProjectFile, show: Bool) {
        guard work == nil, (0...maxBytes).contains(file.size) else { return }
        progress = 0
        note = nil
        work = Task {
            defer { work = nil }
            do {
                var bytes = Data()
                repeat {
                    let start = ContinuousClock.now
                    var request = Request(.download)
                    request.projectId = project.id
                    request.path = path
                    request.offset = bytes.count
                    request.revision = file.revision
                    let response = try await store.remote(request)
                    guard let block = response.file, let value = block.data, let chunk = Data(base64URL: value),
                          block.revision == file.revision, block.size == file.size,
                          response.offset == bytes.count + chunk.count, bytes.count + chunk.count <= file.size,
                          !chunk.isEmpty || file.size == 0 else { throw LinkError("文件已更改或传输不完整") }
                    bytes.append(chunk)
                    progress = Double(bytes.count) / Double(max(1, file.size))
                    if bytes.count < file.size { try await pace(start) }
                } while bytes.count < file.size
                try Task.checkCancellation()
                prepared = ExportFile(bytes)
                if show {
                    if let source = CGImageSourceCreateWithData(bytes as CFData, nil),
                       let preview = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceCreateThumbnailWithTransform: true,
                        kCGImageSourceThumbnailMaxPixelSize: 2560,
                       ] as CFDictionary) { image = UIImage(cgImage: preview) }
                } else { saving = true }
            } catch { if !Task.isCancelled { note = error.localizedDescription } }
        }
    }
}
