import { createElement, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CircleAlert, CodeXml, Copy, WrapText } from 'lucide-react'
import MarkdownIt from 'markdown-it'
import { answerLink } from '../shared/answer-link'

const md = new MarkdownIt({ html: false, breaks: true })
// Plain web URLs are useful in transcripts, but filenames and email addresses
// shouldn't be mistaken for sites. Image tokens are only rendered as alt text.
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
md.validateLink = (value) => !!answerLink(value)
type Tokens = ReturnType<typeof md.parse>

// Write only on a user click. Older embedded browsers may lack the asynchronous clipboard API.
async function writeText(text: string, button: HTMLButtonElement) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Some browsers only support copying a local selection.
  }
  if (!button.isConnected) return false
  const field = document.createElement('textarea')
  field.className = 'copySource'
  field.readOnly = true
  field.value = text
  field.tabIndex = -1
  const focus = document.activeElement
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  ;(button.closest('dialog') || document.body).append(field)
  try {
    field.focus({ preventScroll: true })
    field.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    if (focus instanceof HTMLElement) focus.focus({ preventScroll: true })
    if (selection && range) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }
}

export function CopyButton({
  text,
  label = '复制回复',
  caption = false,
}: {
  text: string | ((button: HTMLButtonElement) => string)
  label?: string
  caption?: boolean
}) {
  const [result, set] = useState<'' | 'done' | 'failed'>('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const feedback = result === 'done' ? '已复制' : result === 'failed' ? '复制失败' : ''
  return (
    <button
      type="button"
      className={caption ? 'copyAction withCaption' : 'icon tiny copyAction'}
      aria-label={feedback || label}
      title={result === 'failed' ? '复制失败，请选中文字手动复制' : feedback || label}
      data-result={result}
      disabled={!text}
      onClick={async (e) => {
        const value = typeof text === 'string' ? text : text(e.currentTarget)
        const ok = !!value && (await writeText(value, e.currentTarget))
        window.clearTimeout(timer.current)
        set(ok ? 'done' : 'failed')
        timer.current = window.setTimeout(() => set(''), 1800)
      }}
    >
      {result === 'done' ? <Check /> : result === 'failed' ? <CircleAlert /> : <Copy />}
      {caption && <span aria-live="polite">{feedback || '复制'}</span>}
    </button>
  )
}

const languageNames = new Map(
  Object.entries({
    '': '纯文本',
    text: '纯文本',
    txt: '纯文本',
    plaintext: '纯文本',
    plain: '纯文本',
    ts: 'TypeScript',
    typescript: 'TypeScript',
    js: 'JavaScript',
    javascript: 'JavaScript',
    jsx: 'JSX',
    tsx: 'TSX',
    py: 'Python',
    python: 'Python',
    java: 'Java',
    c: 'C',
    cpp: 'C++',
    csharp: 'C#',
    go: 'Go',
    rust: 'Rust',
    sql: 'SQL',
    html: 'HTML',
    css: 'CSS',
    json: 'JSON',
    yaml: 'YAML',
    xml: 'XML',
    md: 'Markdown',
    markdown: 'Markdown',
    sh: 'Shell',
    shell: 'Shell',
    bash: 'Bash',
    powershell: 'PowerShell',
  })
)
const syntaxPath = '/syntax.js'
function CodeBlock({ text, info }: { text: string; info: string }) {
  const [wrap, toggle] = useState(false)
  const language = md.utils.unescapeAll(info).trim().split(/\s+/, 1)[0]
  const label = languageNames.get(language.toLowerCase()) ?? language
  const source = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = source.current
    if (!element || !CSS.highlights || label === '纯文本' || text.length > 16000 || !text) return
    let timer: number | undefined
    let active = false
    let reset: (() => void) | undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        active = entry.isIntersecting
        window.clearTimeout(timer)
        if (!active) {
          reset?.()
          reset = undefined
        } else if (!reset) {
          timer = window.setTimeout(async () => {
            try {
              const syntax: typeof import('./syntax') = await import(syntaxPath)
              const target = element.firstChild
              if (active && target instanceof Text && target.data === text)
                reset = syntax.paintCode(target, language)
            } catch {
              // Plain text is already readable and copyable offline.
            }
          }, 130)
        }
      },
      { rootMargin: '120px' }
    )
    observer.observe(element)
    return () => {
      active = false
      observer.disconnect()
      window.clearTimeout(timer)
      reset?.()
    }
  }, [label, language, text])
  return (
    <div className="answerBlock" role="group" aria-label={label}>
      <div className="blockTools">
        <CodeXml />
        <span className="clip" title={label}>
          {label}
        </span>
        <button
          type="button"
          className="icon wrapCode"
          title={wrap ? '取消自动换行' : '自动换行'}
          aria-label="自动换行"
          aria-pressed={wrap}
          onClick={() => toggle(!wrap)}
        >
          <WrapText />
        </button>
        <CopyButton text={text} label={label === '纯文本' ? '复制文本' : '复制代码'} />
      </div>
      <pre className={wrap ? 'wrapped' : ''}>
        <code ref={source}>{text}</code>
      </pre>
    </div>
  )
}

// Copy visible labels and values for a spreadsheet, without Markdown syntax.
// "复制回复" still copies the original source, including every destination.
function copyTable(button: HTMLButtonElement) {
  const table = button.closest('table')
  if (!table) return ''
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => {
      const value = (cell.textContent || '').replace(/[\r\n\t]+/g, ' ').trim()
      return /^[=＠@＝]|^[-+＋－](?!\d)/.test(value) ? "'" + value : value
    }).join('\t')
  ).join('\n')
}

function replyLink(url: string | null, body: ReactNode, key: number) {
  const href = answerLink(url)
  if (!href) return body
  return (
    <a
      key={key}
      className="answerLink"
      href={href}
      title={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      referrerPolicy="no-referrer"
    >
      {body}
    </a>
  )
}

// Leave code, link labels, HTML examples and explicit Markdown destinations
// alone. Mask CJK sentence boundaries without shifting linkifier offsets.
function textLinks(text: string): ReactNode {
  if (!/https?:\/\//i.test(text)) return text
  const searchable = text.replace(
    /<[^<>\n]*>|[。！？；，、：「」『』【】（）《》]|[\u3400-\u9fff](?=https?:\/\/)/gi,
    (token) => ' '.repeat(token.length)
  )
  const parts: ReactNode[] = []
  let start = 0
  for (const hit of md.linkify.match(searchable) || []) {
    if (text.slice(hit.index - 2, hit.index) === '](') continue
    const raw = text.slice(hit.index, hit.lastIndex)
    parts.push(text.slice(start, hit.index), replyLink(raw, raw, hit.index))
    start = hit.lastIndex
  }
  if (!start) return text
  parts.push(text.slice(start))
  return parts
}

// Keep the parser's block boundaries, including fences inside lists and quotations.
// All reply text and language labels are rendered as text, never as injected markup.
function renderTokens(tokens: Tokens): ReactNode[] {
  let cursor = 0
  function children(inLink = false): ReactNode[] {
    const nodes: ReactNode[] = []
    while (cursor < tokens.length) {
      const key = cursor
      const token = tokens[cursor++]
      if (token.hidden) continue
      if (token.nesting === -1) break
      if (token.nesting === 1) {
        const body = children(inLink || token.type === 'link_open')
        if (token.type === 'link_open') {
          nodes.push(replyLink(token.attrGet('href'), body.length ? body : token.attrGet('href'), key))
        } else if (token.type === 'table_open') {
          nodes.push(
            <div key={key} className="answerTable" role="region" aria-label="回复表格" tabIndex={0}>
              <table>{body}</table>
            </div>
          )
        } else {
          const start = token.attrGet('start') ?? undefined
          const align = token.attrGet('style')?.match(/^text-align:(left|center|right)$/)?.[1]
          if (token.type === 'th_open' && tokens[cursor]?.type === 'tr_close')
            body.push(<CopyButton key="copy" text={copyTable} label="复制表格" />)
          nodes.push(createElement(token.tag, { key, start, 'data-align': align }, body))
        }
      } else if (token.type === 'inline') nodes.push(renderTokens(token.children ?? []))
      else if (token.type === 'code_block' || token.type === 'fence') {
        // Drop the fence's line separator only; preserve indentation, spaces and blank lines.
        nodes.push(<CodeBlock key={key} text={token.content.replace(/\n$/, '')} info={token.info} />)
      } else if (token.type === 'code_inline') nodes.push(<code key={key}>{token.content}</code>)
      else if (token.type === 'softbreak' || token.type === 'hardbreak') nodes.push(<br key={key} />)
      else if (token.type === 'hr') nodes.push(<hr key={key} />)
      else if (token.type === 'image') nodes.push(token.content || '图片')
      else nodes.push(inLink ? token.content : textLinks(token.content))
    }
    return nodes
  }
  return children()
}
const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="prose">{renderTokens(md.parse(text, {}))}</div>
})

export function NativeUpdates({ messages }: { messages: string[] }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <details className="nativeUpdates" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>执行进度 · {messages.length}</summary>
      {expanded && messages.map((message, i) => <Markdown key={i} text={message} />)}
    </details>
  )
}

export function ModelAnswer({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <>
      <Markdown text={text} />
      <div className="responseTools">
        {text && <CopyButton text={text} caption />}
        {children}
      </div>
    </>
  )
}
