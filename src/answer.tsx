import { createElement, memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CircleAlert, CodeXml, Copy, WrapText } from 'lucide-react'
import MarkdownIt from 'markdown-it'

const md = new MarkdownIt({ html: false, breaks: true, linkify: false }).disable([
  'image',
  'link',
  'autolink',
])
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
  text: string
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
        const ok = await writeText(text, e.currentTarget)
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

// Keep the parser's block boundaries, including fences inside lists and quotations.
// All reply text and language labels are rendered as text, never as injected markup.
function renderTokens(tokens: Tokens): ReactNode[] {
  let cursor = 0
  function children(): ReactNode[] {
    const nodes: ReactNode[] = []
    while (cursor < tokens.length) {
      const key = cursor
      const token = tokens[cursor++]
      if (token.hidden) continue
      if (token.nesting === -1) break
      if (token.nesting === 1) {
        const start = token.attrGet('start')
        const align = token.attrGet('style')?.match(/^text-align:(left|center|right)$/)?.[1]
        nodes.push(createElement(token.tag, { key, start: start ?? undefined, align }, children()))
      } else if (token.type === 'inline') nodes.push(renderTokens(token.children ?? []))
      else if (token.type === 'code_block' || token.type === 'fence') {
        // Drop the fence's line separator only; preserve indentation, spaces and blank lines.
        nodes.push(<CodeBlock key={key} text={token.content.replace(/\n$/, '')} info={token.info} />)
      } else if (token.type === 'code_inline') nodes.push(<code key={key}>{token.content}</code>)
      else if (token.type === 'softbreak' || token.type === 'hardbreak') nodes.push(<br key={key} />)
      else if (token.type === 'hr') nodes.push(<hr key={key} />)
      else nodes.push(token.content)
    }
    return nodes
  }
  return children()
}
const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="prose">{renderTokens(md.parse(text, {}))}</div>
})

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
