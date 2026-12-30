import { useState } from 'react'
import { Download } from 'lucide-react'
import { Dialog, Banner } from './ui'
import { type Thread, errorMessage } from '../shared/contracts'

type LocalView = {
  postMessage: (message: string) => void
  addEventListener: (event: 'message', fn: (message: MessageEvent) => void) => void
  removeEventListener: (event: 'message', fn: (message: MessageEvent) => void) => void
}
async function save(file: Blob, name: string) {
  const host = window as Window & { __bullBearFrame?: boolean; chrome?: { webview?: LocalView } }
  const view = host.__bullBearFrame && host.chrome?.webview
  if (view) {
    if (file.size > 32 * 1024 * 1024) throw Error('导出文件过大，请选择 Markdown')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(Error('导出文件读取失败'))
      reader.readAsDataURL(file)
    })
    const prefix = 'export:' + crypto.randomUUID() + ':'
    const dot = name.lastIndexOf('.')
    return new Promise<void>((resolve, reject) => {
      const complete = (event: MessageEvent) => {
        if (typeof event.data !== 'string' || !event.data.startsWith(prefix)) return
        view.removeEventListener('message', complete)
        if (event.data === prefix + 'error') reject(Error('无法保存，请检查文件名、扩展名和目录权限'))
        else resolve()
      }
      view.addEventListener('message', complete)
      try {
        view.postMessage(prefix + name.slice(dot + 1) + ':' + name.slice(0, dot) + ':' + data)
      } catch (e) {
        view.removeEventListener('message', complete)
        reject(e)
      }
    })
  }
  const url = URL.createObjectURL(file),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
function encode(canvas: HTMLCanvasElement, format: string) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('导出图像失败'))), format, 0.93)
  )
}
// Place locally rendered pages in a PDF, retaining CJK glyphs without shipping a second font.
function pdf(pages: Blob[]) {
  const parts: BlobPart[] = [],
    offsets: number[] = []
  let offset = 0
  function write(value: string | Blob) {
    parts.push(value)
    offset += typeof value === 'string' ? value.length : value.size
  }
  const begin = (id: number) => {
    offsets[id] = offset
    write(id + ' 0 obj\n')
  }
  write('%PDF-1.4\n')
  begin(1)
  write('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  begin(2)
  write(
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [ ' +
      pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ') +
      ' ] >>\nendobj\n'
  )
  pages.forEach((image, i) => {
    const id = 3 + i * 3
    begin(id)
    write(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 848] /Resources << /XObject << /PageImage ' +
        (id + 1) +
        ' 0 R >> >> /Contents ' +
        (id + 2) +
        ' 0 R >>\nendobj\n'
    )
    begin(id + 1)
    write(
      '<< /Type /XObject /Subtype /Image /Width 1200 /Height 1696 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        image.size +
        ' >>\nstream\n'
    )
    write(image)
    write('\nendstream\nendobj\n')
    begin(id + 2)
    const body = 'q 600 0 0 848 0 0 cm /PageImage Do Q\n'
    write('<< /Length ' + body.length + ' >>\nstream\n' + body + 'endstream\nendobj\n')
  })
  const xref = offset
  write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n')
  for (const n of offsets.slice(1)) write(String(n).padStart(10, '0') + ' 00000 n \n')
  write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
  return new Blob(parts, { type: 'application/pdf' })
}
async function render(thread: Thread, kind: string) {
  const lines = [{ text: thread.title, head: true }]
  for (const p of thread.pairs) {
    const files = (p.attachments || []).map((f) => '附件 · ' + f.name).join('\n')
    lines.push(
      { text: '我', head: true },
      { text: [p.q, files, ...(p.steers || [])].filter(Boolean).join('\n'), head: false },
      { text: thread.engine, head: true },
      { text: p.a || '（尚未完成）', head: false }
    )
  }
  if (kind === 'md')
    return new Blob(
      [lines.map(({ text, head }, i) => (head ? (i ? '## ' : '# ') + text : text)).join('\n\n')],
      { type: 'text/markdown;charset=utf-8' }
    )
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const rows: typeof lines = []
  const font = (head: boolean) => (head ? 'bold ' : '') + '27px "Microsoft YaHei", sans-serif'
  for (const { text, head } of lines) {
    ctx.font = font(head)
    if (head && rows.length) rows.push({ text: '', head: false })
    for (const line of text.replace(/\t/g, '    ').split(/\r?\n/)) {
      let segment = '',
        width = 0
      for (const c of line) {
        const w = ctx.measureText(c).width
        if (width + w > 1030) {
          rows.push({ text: segment, head })
          segment = ''
          width = 0
        }
        segment += c
        width += w
      }
      rows.push({ text: segment, head })
    }
    if (rows.length > (kind === 'png' ? 700 : 7400)) throw Error('会话太长，请导出为 Markdown')
  }
  const per = kind === 'png' ? rows.length : 36,
    pages: Blob[] = []
  for (let n = 0; n < rows.length; n += per) {
    canvas.width = 1200
    canvas.height = kind === 'png' ? 140 + per * 43 : 1696
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    rows.slice(n, n + per).forEach(({ text, head }, i) => {
      ctx.fillStyle = head ? '#3b56ad' : '#20242d'
      ctx.font = font(head)
      ctx.fillText(text, 78, 90 + i * 43, 1050)
    })
    if (kind === 'png') return encode(canvas, 'image/png')
    ctx.font = '20px sans-serif'
    ctx.fillStyle = '#777'
    ctx.fillText('BullBear     /     ' + (1 + pages.length), 78, 1650)
    pages.push(await encode(canvas, 'image/jpeg'))
  }
  return pdf(pages)
}
export function ExportThread({ thread, close }: { thread: Thread; close: () => void }) {
  const [busy, set] = useState(false),
    [error, fail] = useState('')
  return (
    <Dialog title="导出会话" close={close}>
      <section className="fields">
        <strong>{thread.title}</strong>
        <small>
          导出 {thread.pairs.length} 轮问答文字和附件名，不含原文件、工具输出和账号信息。PDF 为分页图像。
        </small>
        <Banner error={error} />
        <div className="transferParts">
          {['md', 'pdf', 'png'].map((kind, i) => (
            <button
              key={kind}
              disabled={busy}
              onClick={async () => {
                set(true)
                try {
                  const result = await render(thread, kind)
                  await save(
                    result,
                    (thread.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 80) || 'BullBear') +
                      '.' +
                      kind
                  )
                  close()
                } catch (e) {
                  fail(errorMessage(e))
                } finally {
                  set(false)
                }
              }}
            >
              <Download />
              {['Markdown', 'PDF', 'PNG 长图'][i]}
            </button>
          ))}
        </div>
      </section>
    </Dialog>
  )
}
