import Foundation

@main
struct ReplyTests {
    static func main() {
        let source = """
        ### 实际验证

        | 验证项 | 参考 | 结果 |
        | :-- | :---: | ---: |
        | **已成功** | [说明](https://example.org/guide?q=1&x=2#notes) | -123 |
        | a\\|b | `demo` | 102 |

        下载：[Mac](https://example.org/download) · 官网：https://example.org/path。更多介绍。
        ```markdown
        | 示例 | 表 |
        | -- | -- |
        [示例](https://example.org/ignore)
        ```
        """
        let parts = ReplyMarkdown.blocks(source)
        guard parts.count == 4, case .heading(3, _) = parts[0],
              case let .table(table) = parts[1], case let .prose(content) = parts[2],
              case let .code(language, code) = parts[3] else { fatalError("block parsing") }
        precondition(table.columns == [.leading, .center, .trailing])
        precondition(table.clipboard == "验证项\t参考\t结果\n已成功\t说明\t-123\na|b\tdemo\t102")
        precondition(table.rows[1][1].runs.first?.link?.absoluteString == "https://example.org/guide?q=1&x=2#notes")
        let destinations = content.runs.compactMap(\.link).map(\.absoluteString)
        precondition(destinations == ["https://example.org/download", "https://example.org/path"],
                     "Expected two destinations without punctuation, got \(destinations) in \(content)")
        precondition(language == "markdown" && code.hasSuffix("[示例](https://example.org/ignore)"))
        let blocked = ReplyMarkdown.inline("[文件](file:///tmp/demo) [跳转](custom:launch) `https://example.org/not-a-link`")
        precondition(blocked.runs.allSatisfy { $0.link == nil })
        precondition(!ReplyMarkdown.isWeb(URL(string: "https://u:p@example.org/")!))
        precondition(!ReplyMarkdown.isWeb(URL(string: "mailto:mail@example.org")!))
        let alternate = ReplyMarkdown.blocks("甲 | 乙\r\n--- | ---\r\n1 | 2")
        guard case let .table(other) = alternate.first else { fatalError("no outer pipes") }
        precondition(other.clipboard == "甲\t乙\n1\t2")
        var chunks: [ReadingSection] = []
        let first = "开始\n\n```\n文字\n\n"
        let second = "下一段\n```\n\n[说明](https://exam"
        for page in [first, second, "ple.org)"] { ReadingSection.append(page, kind: "answer", to: &chunks) }
        precondition(chunks.map(\.text).joined() == first + second + "ple.org)")
        precondition(chunks.last?.text == "[说明](https://example.org)")
        print("Reply tables, web links, blocked schemes, copy, code and pagination verified")
    }
}
