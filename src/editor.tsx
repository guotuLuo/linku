import { useEffect, useState, useRef, useMemo } from 'react'
import { Pencil, Quote } from 'lucide-react'
import { api } from './api'
import { Banner, Dialog } from './ui'
import { errorMessage, type ProjectContent } from '../shared/contracts'
type FileView = Extract<ProjectContent, { type: 'file' }>
const modulePath = '/syntax.js'
type Syntax = typeof import('./syntax')
export function Source({
  file,
  path,
  projectId,
  writable,
  quote,
  update,
}: {
  file: FileView
  path: string
  projectId: string
  writable: boolean
  quote: (s: string) => void
  update: (v: ProjectContent) => void
}) {
  const [module, ready] = useState<Syntax>()
  const [draft, open] = useState<FileView>()
  const [value, edit] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [discard, ask] = useState(false)
  const [range, select] = useState<[number, number]>()
  const body = useRef<HTMLDivElement>(null),
    gutter = useRef<HTMLPreElement>(null)
  const paint = useRef<HTMLPreElement>(null)
  const painted = useMemo(
    () => (module && draft && value.length < 50000 ? module.highlight(path, value) : ''),
    [module, draft, path, value]
  )
  const sync = (el: HTMLTextAreaElement) => {
    if (gutter.current) gutter.current.scrollTop = el.scrollTop
    if (paint.current) {
      paint.current.scrollTop = el.scrollTop
      paint.current.scrollLeft = el.scrollLeft
    }
  }
  const lines = useMemo(() => file.text.split('\n'), [file.text])
  const colors = useMemo(
    () => lines.map((l) => (module && l.length < 5000 ? module.highlight(path, l) : '')),
    [module, path, lines]
  )
  useEffect(() => {
    import(modulePath).then(ready, () => {})
  }, [])
  const start = range ? Math.min(...range) : -1,
    end = range ? Math.max(...range) : -1
  const cite = () => {
    if (!range) return
    quote(
      '@' +
        (path.includes(' ') ? JSON.stringify(path) : path) +
        '#L' +
        (start + 1) +
        (start === end ? '' : '-L' + (end + 1)) +
        '\n' +
        '\x60\x60\x60\n' +
        lines.slice(start, end + 1).join('\n') +
        '\n\x60\x60\x60\n'
    )
    select(undefined)
  }
  const dismiss = () => {
    if (busy) return
    if (value !== draft?.text && !discard) {
      ask(true)
      return
    }
    open(undefined)
    fail('')
    ask(false)
  }
  const save = async () => {
    if (!draft?.revision || busy || value === draft.text) return
    wait(true)
    try {
      const result = await api('save-file', {
        projectId,
        relative: path,
        text: value,
        revision: draft.revision,
      })
      update(result)
      open(undefined)
      ask(false)
      select(undefined)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="sourceBar">
        <button title="点击行号，按 Shift 扩选" disabled={!range} onClick={cite}>
          <Quote />
          {range ? '引用 L' + (start + 1) + (start === end ? '' : '–' + (end + 1)) : '引用选中行'}
        </button>
        <button
          disabled={!writable || !file.revision}
          title={!file.revision ? '文件包含敏感内容、被截断或编码不支持' : '编辑文件'}
          onClick={() => {
            open(file)
            edit(file.text)
          }}
        >
          <Pencil />
          编辑文件
        </button>
      </div>
      <div
        ref={body}
        className="codeLines sourcePreview"
        onMouseUp={() => {
          const s = window.getSelection()
          if (!s?.isCollapsed && s?.rangeCount) {
            const find = (node: Node | null) =>
              (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-row]')
                ?.dataset.row
            const a = find(s.anchorNode),
              b = find(s.focusNode)
            if (
              a !== undefined &&
              b !== undefined &&
              body.current?.contains(s.getRangeAt(0).commonAncestorContainer)
            )
              select([+a, +b])
          }
        }}
      >
        {lines.map((line, i) => (
          <div key={i} data-row={i} className={start <= i && end >= i ? 'picked' : ''}>
            <i
              role="button"
              tabIndex={0}
              aria-label={'第 ' + (i + 1) + ' 行'}
              title="Shift 连选"
              onClick={(e) => select([e.shiftKey && range ? range[0] : i, i])}
              onKeyDown={(e) => {
                if (e.key === 'Enter') select([e.shiftKey && range ? range[0] : i, i])
              }}
            >
              {i + 1}
            </i>
            {colors[i] ? <code dangerouslySetInnerHTML={{ __html: colors[i] }} /> : <code>{line}</code>}
          </div>
        ))}
      </div>
      {draft && (
        <Dialog title={'编辑 · ' + path} close={dismiss}>
          <div className="fileEdit">
            <pre ref={gutter} aria-hidden>
              {value
                .split('\n')
                .map((_, i) => i + 1)
                .join('\n')}
            </pre>
            <pre
              ref={paint}
              aria-hidden
              className="editorPaint"
              dangerouslySetInnerHTML={{ __html: painted ? painted + '\n' : '' }}
            />
            <textarea
              className={painted ? 'painted' : undefined}
              autoFocus
              spellCheck={false}
              wrap="off"
              aria-label="编辑代码"
              value={value}
              onScroll={(e) => sync(e.currentTarget)}
              onChange={(e) => {
                edit(e.target.value)
                ask(false)
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  void save()
                }
              }}
            />
          </div>
          <Banner error={error} />
          <footer>
            {discard && <small>有未保存的改动</small>}
            <button onClick={dismiss} disabled={busy}>
              {discard ? '放弃改动' : '取消'}
            </button>
            <button onClick={() => ask(false)} hidden={!discard}>
              继续编辑
            </button>
            <button className="primary" disabled={busy || value === draft.text} onClick={save}>
              保存文件
            </button>
          </footer>
        </Dialog>
      )}
    </>
  )
}
