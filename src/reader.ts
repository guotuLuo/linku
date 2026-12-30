import { unzipSync } from 'fflate'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
export type Section = { title: string; text: string }

function xml(bytes: Uint8Array) {
  if (!bytes) throw Error('文档结构不完整')
  const body = new TextDecoder().decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw Error('不支持自定义 XML 实体')
  const root = new DOMParser().parseFromString(body, 'application/xml')
  if (root.querySelector('parsererror')) throw Error('文档格式无效')
  return root
}
const elements = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagNameNS('*', tag))
const plain = (e: Element) =>
  elements(e, 't')
    .map((n) => n.textContent || '')
    .join('')

export async function readDocument(file: File) {
  if (!file.size || file.size > 20 * 1024 * 1024) throw Error('请选择 20 MB 以内的文档')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const sections: Section[] = []
  let length = 0
  function add(title: string, body: string) {
    if (!body.trim()) return
    length += body.length
    if (length > 2e6 || sections.length >= 512) throw Error('文档过长，请拆分后再导入')
    sections.push({ title, text: body.trim() })
  }
  if (/\.pdf$/i.test(file.name)) {
    GlobalWorkerOptions.workerSrc = '/pdf-worker.js'
    const task = getDocument({
      data: bytes,
      isEvalSupported: false,
      disableFontFace: true,
      useWorkerFetch: false,
      useWasm: false,
      stopAtErrors: true,
    })
    try {
      const pdf = await task.promise
      if (pdf.numPages > 400) throw Error('一次最多读取 400 页')
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i)
        const result = await page.getTextContent()
        add(
          '第 ' + i + ' 页',
          result.items.map((p) => ('str' in p ? p.str + (p.hasEOL ? '\n' : '') : '')).join('')
        )
        page.cleanup()
      }
    } finally {
      await task.destroy()
    }
  } else {
    let size = 0
    const files = unzipSync(bytes, {
      filter: (entry) => {
        if (
          !/^(?:word\/document|xl\/(?:workbook|sharedStrings|worksheets\/sheet\d+))\.xml$|^xl\/_rels\/workbook\.xml\.rels$/.test(
            entry.name
          )
        )
          return false
        size += entry.originalSize
        if (size > 24 * 1024 * 1024 || entry.originalSize > 12 * 1024 * 1024) throw Error('文档解压后过大')
        return true
      },
    })
    if (/\.docx$/i.test(file.name)) {
      const paragraphs = elements(xml(files['word/document.xml']), 'p')
        .map(plain)
        .filter((t) => t.trim())
      for (let i = 0; i < paragraphs.length; i += 15)
        add(
          '段落 ' + (i + 1) + '–' + Math.min(i + 15, paragraphs.length),
          paragraphs.slice(i, i + 15).join('\n')
        )
    } else {
      const shared = files['xl/sharedStrings.xml']
        ? elements(xml(files['xl/sharedStrings.xml']), 'si').map(plain)
        : []
      const links = new Map(
        elements(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship').map((r) => [
          r.getAttribute('Id'),
          r.getAttribute('Target'),
        ])
      )
      for (const sheet of elements(xml(files['xl/workbook.xml']), 'sheet')) {
        if ((sheet.getAttribute('state') || 'visible') !== 'visible') continue
        const target = links.get(sheet.getAttribute('r:id'))
        if (!target) continue
        const key = target.startsWith('/') ? target.slice(1) : 'xl/' + target
        if (!files[key]) continue
        const rows = elements(xml(files[key]), 'row').filter((r) => r.getAttribute('hidden') !== '1')
        for (let i = 0; i < rows.length; i += 100) {
          const group = rows.slice(i, i + 100)
          const text = group
            .map((row) =>
              elements(row, 'c')
                .map((c) => {
                  const raw = elements(c, 'v')[0]?.textContent || ''
                  const type = c.getAttribute('t')
                  const val = type === 's' ? shared[Number(raw)] : type === 'inlineStr' ? plain(c) : raw
                  return val ? (c.getAttribute('r') || '') + ' ' + val : ''
                })
                .filter(Boolean)
                .join('\t')
            )
            .join('\n')
          add(
            (sheet.getAttribute('name') || '工作表') +
              ' · 行 ' +
              (group[0].getAttribute('r') || i + 1) +
              '–' +
              (group.at(-1)?.getAttribute('r') || i + group.length),
            text
          )
        }
      }
    }
  }
  if (!sections.length) throw Error('未找到可提取的文字。扫描件可直接上传页面图片。')
  return sections
}
