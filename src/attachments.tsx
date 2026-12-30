import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FileText,
  ImageIcon,
  Maximize,
  Minus,
  Paperclip,
  Plus,
  Pencil,
  Table2,
  WrapText,
  X,
} from 'lucide-react'
import { errorMessage, fileLimits, type Attachment, type Upload } from '../shared/contracts'
import { api } from './api'
import { CopyButton } from './answer'
import { Dialog } from './ui'

export function largePaste(value: string, currentLength: number) {
  return value.length >= 2000 || currentLength + value.length > 4000 || value.split('\n', 40).length === 40
}

export function pastedText(data: string, files: Attachment[]): Upload {
  const ext = /^(?:#{1,6} |\x60{3}|~~~|[-*+] \[[ xX]\] )/m.test(data) ? '.md' : '.txt'
  let n = 1
  const name = () => '粘贴的文本' + (n > 1 ? ' ' + n : '') + ext
  while (files.some((f) => f.name === name())) n++
  return { name: name(), type: 'text', data }
}

function asDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('无法读取图片'))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
}

async function readFile(file: File): Promise<Upload> {
  const { name, type } = file
  if (type === 'image/png' || type === 'image/jpeg' || type === 'image/webp') {
    if (file.size > fileLimits.imageBytes) throw Error('单张图片不能超过 4 MB')
    return { name, type, data: await asDataUrl(file) }
  }
  if (
    /^(?:image|audio|video)\//i.test(type) ||
    /\.(?:pdf|docx?|pptx?|xlsx?|zip|rar|7z|exe|dll|bin|gz|tar|dat|png|jpe?g|webp|gif|heic)$/i.test(name)
  )
    throw Error(name + ' 格式不支持，请选择文本、代码或 PNG、JPEG、WebP 图片')
  if (!file.size || file.size > fileLimits.text * 4) throw Error('请添加非空文本，最多 128,000 字符')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : 'utf-8'
  let data: string
  try {
    data = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    try {
      if (!/\.(?:txt|md|csv|log|java|groovy|sql|xml|ini|properties|cpp|h)$/i.test(name)) throw Error()
      data = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    } catch {
      throw Error('无法识别 ' + name + '，请转换成 UTF-8 文本')
    }
  }
  if (/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(data)) throw Error(name + ' 不是可读取的文本文件')
  return { name, type: 'text', data }
}

export async function readUploads(inputs: (File | Upload)[], existing: Attachment[]) {
  if (!inputs.length || inputs.length + existing.length > fileLimits.count)
    throw Error('每条消息最多 8 个附件')
  const result: Upload[] = []
  let chars = existing.reduce((n, f) => n + (f.chars || 0), 0)
  const images = existing.filter((f) => f.type !== 'text')
  let count = images.length,
    bytes = images.reduce((n, f) => n + f.size, 0)
  for (const item of inputs) {
    const upload = item instanceof File ? await readFile(item) : item
    if (upload.type === 'text') {
      chars += upload.data.length
      if (chars > fileLimits.text) throw Error('文本附件合计超过 128,000 字符，请分次发送')
    } else {
      bytes += item instanceof File ? item.size : 0
      if (++count > fileLimits.images || bytes > fileLimits.totalImageBytes)
        throw Error('最多 4 张图片，合计不超过 8 MB')
    }
    result.push(upload)
  }
  return result
}

const size = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'
const kind = (file: Attachment) =>
  file.type === 'text'
    ? file.name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase() || '文本'
    : file.type.slice(6).toUpperCase()

function FileIcon({ file }: { file: Attachment }) {
  if (file.type === 'text') {
    const Icon = /^(CSV|TSV)$/.test(kind(file))
      ? Table2
      : /^(TXT|MD|LOG|文本)$/.test(kind(file))
        ? FileText
        : FileCode2
    return (
      <span className="fileType">
        <Icon />
      </span>
    )
  }
  return <Thumbnail id={file.id} />
}

// History polling includes metadata only. Load previews on demand, including after a restart.
function Thumbnail({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [src, setSrc] = useState('')
  useEffect(() => {
    const element = ref.current
    if (!element) return
    let active = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void api('attachment', { id })
        .then((r) => {
          if (active) setSrc(r.data)
        })
        .catch(() => {})
    })
    observer.observe(element)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [id])
  return (
    <span ref={ref} className="fileThumb">
      {src ? <img alt="" src={src} /> : <ImageIcon />}
    </span>
  )
}

type Replace = (file: Attachment, data: string) => Promise<boolean>

function Viewer({
  files,
  initial,
  close,
  replace,
}: {
  files: Attachment[]
  initial: string
  close: () => void
  replace?: Replace
}) {
  const [selected, select] = useState(initial)
  const index = Math.max(
    0,
    files.findIndex((f) => f.id === selected)
  )
  const file = files[index]
  const [loaded, setLoaded] = useState<{ id: string; data?: string; error?: string }>()
  const [wrap, setWrap] = useState(true)
  const [draft, edit] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const available = fileLimits.text - files.reduce((n, f) => n + (f.id === file.id ? 0 : f.chars || 0), 0)
  const cancel = () => {
    if (saving) return
    if (draft === undefined) close()
    else {
      edit(undefined)
      setFailed(false)
    }
  }
  const save = async () => {
    if (!replace || !draft || draft.length > available || saving) return
    setSaving(true)
    try {
      if (await replace(file, draft)) close()
      else setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  const [natural, setNatural] = useState({ w: 0, h: 0 })
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState<number>()
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | undefined>(undefined)
  const fit = natural.w ? Math.min(1, viewport.w / natural.w, viewport.h / natural.h) : 1
  const scale = zoom ?? fit
  const anchor = useRef<{ x: number; y: number; u: number; v: number } | undefined>(undefined)
  const change = (next: number, clientX?: number, clientY?: number) => {
    const area = stage.current
    const image = area?.querySelector('img')?.getBoundingClientRect()
    if (area && image?.width && image.height) {
      const bounds = area.getBoundingClientRect()
      const x = clientX ?? bounds.left + bounds.width / 2
      const y = clientY ?? bounds.top + bounds.height / 2
      anchor.current = {
        x: x - bounds.left,
        y: y - bounds.top,
        u: (x - image.left) / image.width,
        v: (y - image.top) / image.height,
      }
    }
    setZoom(Math.max(Math.min(0.1, fit), Math.min(8, next)))
  }
  useLayoutEffect(() => {
    const point = anchor.current
    const area = stage.current
    const image = area?.querySelector('img')
    if (area && image && point)
      area.scrollTo(point.u * image.width - point.x, point.v * image.height - point.y)
    anchor.current = undefined
  }, [scale])
  const move = (delta: number) => select(files[(index + delta + files.length) % files.length].id)
  useEffect(() => {
    let active = true
    const id = file.id
    setNatural({ w: 0, h: 0 })
    setZoom(undefined)
    void api('attachment', { id })
      .then((r) => {
        if (active) setLoaded({ id, data: r.data })
      })
      .catch((e) => {
        if (active) setLoaded({ id, error: errorMessage(e) })
      })
    return () => {
      active = false
    }
  }, [file.id])
  useLayoutEffect(() => {
    const el = stage.current!
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setViewport({ w: Math.max(1, width - 24), h: Math.max(1, height - 24) })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const view = loaded?.id === file.id ? loaded : undefined
  const picture = file.type !== 'text'
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || draft !== undefined) return
      if (e.key === 'ArrowLeft' && files.length > 1) move(-1)
      else if (e.key === 'ArrowRight' && files.length > 1) move(1)
      else if (picture && (e.key === '+' || e.key === '=')) change(scale * 1.25)
      else if (picture && e.key === '-') change(scale / 1.25)
      else if (picture && e.key === '0') setZoom(undefined)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    const area = stage.current
    if (!area || !picture || !view?.data) return
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY) return
      e.preventDefault()
      change(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY)
    }
    area.addEventListener('wheel', wheel, { passive: false })
    return () => area.removeEventListener('wheel', wheel)
  })
  return createPortal(
    <Dialog title={file.name} close={cancel}>
      <div className="attachmentViewer">
        <div
          className={'fileStage' + (picture ? ' imageStage' : '')}
          ref={stage}
          onPointerDown={(e) => {
            if (
              picture &&
              e.target === e.currentTarget &&
              !e.button &&
              e.nativeEvent.offsetX < e.currentTarget.clientWidth &&
              e.nativeEvent.offsetY < e.currentTarget.clientHeight
            )
              return close()
            if (!picture || e.button !== 0 || !(e.target instanceof HTMLImageElement)) return
            const area = e.currentTarget
            area.setPointerCapture(e.pointerId)
            drag.current = { x: area.scrollLeft + e.clientX, y: area.scrollTop + e.clientY }
          }}
          onPointerMove={(e) => {
            if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY)
          }}
          onLostPointerCapture={() => {
            drag.current = undefined
          }}
          onDoubleClick={(e) => {
            if (picture) {
              if (zoom === undefined) change(fit < 0.99 ? 1 : 2, e.clientX, e.clientY)
              else setZoom(undefined)
            }
          }}
        >
          {draft !== undefined ? (
            <textarea
              className="fileEditor"
              aria-label="编辑附件内容"
              autoFocus
              value={draft}
              readOnly={saving}
              spellCheck={false}
              onChange={(e) => {
                edit(e.target.value)
                setFailed(false)
              }}
            />
          ) : view?.data ? (
            picture ? (
              <img
                alt={file.name}
                draggable={false}
                key={file.id}
                src={view.data}
                onLoad={(e) =>
                  setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
                }
                onError={() => setLoaded({ id: file.id, error: '无法显示此图片' })}
                style={{ width: natural.w ? Math.round(natural.w * scale) : 0 }}
              />
            ) : (
              <pre key={file.id} className={wrap ? 'wrap' : ''}>
                {view.data}
              </pre>
            )
          ) : (
            <span className="fileState">{view?.error || '正在加载…'}</span>
          )}
        </div>
        <div className="viewerBar">
          {draft !== undefined ? (
            <>
              <span role="status" className={draft.length > available || failed ? 'fileError' : ''}>
                {failed ? '保存失败，请核对附件' : draft.length + ' / ' + available}
              </span>
              <div className="viewerGroup">
                <button onClick={cancel} disabled={saving}>
                  取消
                </button>
                <button
                  className="primary"
                  onClick={save}
                  disabled={saving || !draft || draft.length > available}
                >
                  保存修改
                </button>
              </div>
            </>
          ) : (
            <>
              <span className="viewerInfo">
                {kind(file)} · {size(file.size)}
              </span>
              {files.length > 1 && (
                <div className="viewerGroup">
                  <button
                    className="icon"
                    aria-label="上一个附件"
                    title="上一个附件 (←)"
                    onClick={() => move(-1)}
                  >
                    <ChevronLeft />
                  </button>
                  <span>
                    {index + 1} / {files.length}
                  </span>
                  <button
                    className="icon"
                    aria-label="下一个附件"
                    title="下一个附件 (→)"
                    onClick={() => move(1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
              {view?.data &&
                (picture ? (
                  <div className="viewerGroup">
                    <button
                      className="icon"
                      aria-label="缩小"
                      title="缩小 (-)"
                      onClick={() => change(scale / 1.25)}
                    >
                      <Minus />
                    </button>
                    <button className="zoomAmount" title="原始大小" onClick={() => change(1)}>
                      {Math.round(scale * 100)}%
                    </button>
                    <button
                      className="icon"
                      aria-label="放大"
                      title="放大 (+)"
                      onClick={() => change(scale * 1.25)}
                    >
                      <Plus />
                    </button>
                    <button
                      className="icon"
                      aria-label="适应窗口"
                      title="适应窗口 (0)"
                      onClick={() => setZoom(undefined)}
                    >
                      <Maximize />
                    </button>
                  </div>
                ) : (
                  <div className="viewerGroup">
                    {replace && (
                      <button
                        className="icon"
                        aria-label="编辑文本附件"
                        title="编辑文本附件"
                        onClick={() => edit(view.data)}
                      >
                        <Pencil />
                      </button>
                    )}
                    <button
                      className="icon"
                      aria-label="自动换行"
                      title="自动换行"
                      aria-pressed={wrap}
                      onClick={() => setWrap(!wrap)}
                    >
                      <WrapText />
                    </button>
                    <CopyButton text={view.data} label="复制附件内容" caption />
                  </div>
                ))}
            </>
          )}
        </div>
      </div>
    </Dialog>,
    document.body
  )
}

export function Attachments({
  files = [],
  remove,
  replace,
  compact = false,
  disabled = false,
}: {
  files?: Attachment[]
  remove?: (id: string) => void
  replace?: Replace
  compact?: boolean
  disabled?: boolean
}) {
  const [open, show] = useState('')
  if (!files.length) return null
  return (
    <>
      {compact ? (
        <button
          className="queueFiles"
          title="查看附件"
          aria-label="查看排队附件"
          onClick={() => show(files[0].id)}
        >
          <Paperclip />
          {files.length}
        </button>
      ) : (
        <div
          className={'attachmentList' + (remove ? ' draftList' : '')}
          aria-label={remove ? '待发送附件' : '已发送附件'}
        >
          {files.map((file) => (
            <div key={file.id} className="fileChip">
              <button
                className="fileOpen"
                aria-label={'预览 ' + file.name}
                title={file.name}
                onClick={() => show(file.id)}
              >
                <FileIcon file={file} />
                <span className="fileCaption">
                  <strong>{file.name}</strong>
                  <span>
                    {kind(file)} ·{' '}
                    {file.type === 'text' ? file.chars?.toLocaleString() + ' 字符' : size(file.size)}
                  </span>
                </span>
              </button>
              {remove && (
                <button
                  className="icon fileRemove"
                  title="移除附件"
                  aria-label={'移除 ' + file.name}
                  disabled={disabled}
                  onClick={() => remove(file.id)}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {open && (
        <Viewer
          files={files}
          initial={open}
          close={() => show('')}
          replace={disabled ? undefined : replace}
        />
      )}
    </>
  )
}
