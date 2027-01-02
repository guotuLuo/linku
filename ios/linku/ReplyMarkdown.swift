import Foundation

// Render both live and imported replies on the device. Neither rendering nor
// measuring a table should access the network or rewrite the original message.
enum ReplyMarkdown {
    enum Column: Equatable { case leading, center, trailing }

    struct Table {
        let columns: [Column]
        let rows: [[AttributedString]]

        var clipboard: String {
            rows.map { row in
                row.map { cell in
                    let text = String(cell.characters)
                        .replacingOccurrences(of: "\t", with: " ")
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if let first = text.first,
                       "=＠@＝".contains(first) ||
                        ("-+＋－".contains(first) && text.dropFirst().first?.isNumber != true) {
                        return "'" + text
                    }
                    return text
                }.joined(separator: "\t")
            }.joined(separator: "\n")
        }
    }

    enum Block {
        case prose(AttributedString), heading(Int, AttributedString), quote(AttributedString)
        case code(String, String), table(Table), divider
    }

    static func isWeb(_ url: URL) -> Bool {
        let scheme = url.scheme?.lowercased()
        return (scheme == "https" || scheme == "http") && url.host?.isEmpty == false
            && url.user == nil && url.password == nil && url.absoluteString.utf8.count <= 8192
    }

    private static let address = try? NSRegularExpression(
        pattern: #"https?://[^\s<>"'`。！？；，、：「」『』【】（）《》]+"#, options: .caseInsensitive)

    static func inline(_ source: String) -> AttributedString {
        var rich = (try? AttributedString(markdown: source, options: .init(
            interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(source)
        // Foundation may include the Chinese sentence after an unbracketed
        // URL in its destination. Re-evaluate bare addresses before display.
        let reset = rich.runs.compactMap { run -> Range<AttributedString.Index>? in
            guard let url = run.link else { return nil }
            guard isWeb(url) else { return run.range }
            let label = String(rich[run.range].characters)
            guard label.lowercased().hasPrefix("http"),
                  !source.contains("[\(label)]"), !source.contains("<\(label)>") else { return nil }
            return run.range
        }
        for range in reset { rich[range].link = nil }
        guard source.localizedCaseInsensitiveContains("http"), let address else { return rich }
        let visible = String(rich.characters)
        let ns = visible as NSString
        for match in address.matches(in: visible, range: NSRange(location: 0, length: ns.length)) {
            var range = match.range
            if range.location > 0 && [34, 39].contains(ns.character(at: range.location - 1)) { continue }
            var raw = ns.substring(with: range)
            while let last = raw.last, ".,;!?]".contains(last) { raw.removeLast() }
            if raw.hasSuffix(")") && !raw.contains("(") { raw.removeLast() }
            range.length = raw.utf16.count
            guard let url = URL(string: raw), isWeb(url),
                  let span = Range<AttributedString.Index>(range, in: rich),
                  !rich[span].runs.contains(where: { $0.link != nil || $0.inlinePresentationIntent?.contains(.code) == true })
            else { continue }
            rich[span].link = url
        }
        return rich
    }

    // An escaped pipe is content, including in a code span.
    private static func cells(_ line: String) -> [String] {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        var parts: [String] = []
        var cell = ""
        var escaping = false
        for character in trimmed {
            if escaping {
                if character != "|" { cell.append("\\") }
                cell.append(character)
                escaping = false
            } else if character == "\\" {
                escaping = true
            } else if character == "|" {
                parts.append(cell.trimmingCharacters(in: .whitespaces))
                cell = ""
            } else {
                cell.append(character)
            }
        }
        if escaping { cell.append("\\") }
        guard !parts.isEmpty else { return [] }
        if !cell.isEmpty { parts.append(cell.trimmingCharacters(in: .whitespaces)) }
        if trimmed.hasPrefix("|") { parts.removeFirst() }
        return parts
    }

    private static func alignment(_ marker: String) -> Column? {
        var dashes = marker[...]
        let left = dashes.first == ":"
        if left { dashes = dashes.dropFirst() }
        let right = dashes.last == ":"
        if right { dashes = dashes.dropLast() }
        guard !dashes.isEmpty, dashes.allSatisfy({ $0 == "-" }) else { return nil }
        return right ? (left ? .center : .trailing) : .leading
    }

    static func blocks(_ source: String) -> [Block] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var result: [Block] = []
        var paragraph: [String] = []
        var index = 0
        func flush() {
            guard !paragraph.isEmpty else { return }
            result.append(.prose(inline(paragraph.joined(separator: "\n"))))
            paragraph.removeAll(keepingCapacity: true)
        }
        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            index += 1
            if trimmed.isEmpty { flush(); continue }
            if let first = trimmed.first, first == "`" || first == "~" {
                let width = trimmed.prefix { $0 == first }.count
                if width >= 3 {
                    flush()
                    let language = trimmed.dropFirst(width).split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
                    let start = index
                    while index < lines.count {
                        let candidate = lines[index].trimmingCharacters(in: .whitespaces)
                        if candidate.count >= width && candidate.allSatisfy({ $0 == first }) { break }
                        index += 1
                    }
                    result.append(.code(language, lines[start..<index].joined(separator: "\n")))
                    index += 1
                    continue
                }
            }
            if index < lines.count, line.contains("|"), lines[index].contains("-") {
                let header = cells(line)
                let markers = cells(lines[index])
                let columns = markers.compactMap(alignment)
                if !header.isEmpty, header.count == markers.count, columns.count == markers.count,
                   header.count <= 64 {
                    flush()
                    index += 1
                    var rows = [header.map(inline)]
                    while index < lines.count && lines[index].contains("|") {
                        let next = lines[index].trimmingCharacters(in: .whitespaces)
                        if next.hasPrefix("```") || next.hasPrefix("~~~") { break }
                        let values = cells(next)
                        if values.isEmpty { break }
                        rows.append(columns.indices.map { $0 < values.count ? inline(values[$0]) : AttributedString() })
                        index += 1
                    }
                    result.append(.table(Table(columns: columns, rows: rows)))
                    continue
                }
            }
            let level = trimmed.prefix { $0 == "#" }.count
            if (1...6).contains(level), trimmed.dropFirst(level).first == " " {
                flush()
                result.append(.heading(level, inline(String(trimmed.dropFirst(level + 1)))))
            } else if ["---", "***", "___"].contains(trimmed) {
                flush()
                result.append(.divider)
            } else if trimmed.hasPrefix("> ") {
                flush()
                result.append(.quote(inline(String(trimmed.dropFirst(2)))))
            } else if ["- ", "* ", "+ "].contains(String(trimmed.prefix(2))) {
                paragraph.append("•  " + trimmed.dropFirst(2))
            } else {
                paragraph.append(line)
            }
        }
        flush()
        return result
    }
}

// The transport splits by UTF-16 length, sometimes in the middle of a link,
// table or code fence. Only start a new reading section between blocks.
struct ReadingSection {
    let kind: String
    var text: String

    static func append(_ text: String, kind: String, to chunks: inout [ReadingSection]) {
        guard kind == "answer", let last = chunks.last, last.kind == kind else {
            chunks.append(ReadingSection(kind: kind, text: text))
            return
        }
        let lines = last.text.components(separatedBy: "\n")
        var fence: String?
        var split = 0
        for (index, line) in lines.dropLast().enumerated() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let marker = fence {
                if trimmed.hasPrefix(marker) && trimmed.allSatisfy({ $0 == marker.first }) { fence = nil }
            } else if let first = trimmed.first, first == "`" || first == "~" {
                let marker = trimmed.prefix { $0 == first }
                if marker.count >= 3 { fence = String(marker) }
            } else if trimmed.isEmpty && index > 0 {
                split = index + 1
            }
        }
        if split > 0 {
            chunks[chunks.count - 1].text = lines[..<split].joined(separator: "\n") + "\n"
            chunks.append(ReadingSection(kind: kind, text: lines[split...].joined(separator: "\n") + text))
        } else {
            chunks[chunks.count - 1].text += text
        }
    }
}
