import { useEffect, useState } from 'react'
import { Dialog, Banner } from './ui'
import { errorMessage, fileLimits, type Upload } from '../shared/contracts'
import type { Section } from './reader'
const modulePath = '/reader.js'
const doc = (file: File | Upload): file is File =>
  file instanceof File && /\.(pdf|docx|xlsx)$/i.test(file.name)
export const hasDocuments = (files: (File | Upload)[]) => files.some(doc)
type Source = { file: File; sections: Section[] }
export function DocumentInput({
  inputs,
  close,
  add,
}: {
  inputs: (File | Upload)[]
  close: () => void
  add: (files: (File | Upload)[]) => void
}) {
  const [sources, load] = useState<Source[]>(),
    [error, fail] = useState('')
  const [chosen, select] = useState(new Set<Section>())
  useEffect(() => {
    let live = true
    async function read() {
      if (inputs.length > fileLimits.count) throw Error('最多 8 个附件')
      const reader: typeof import('./reader') = await import(modulePath)
      const docs: Source[] = []
      let size = 0
      for (const file of inputs.filter(doc)) {
        if (!live) return
        const sections = await reader.readDocument(file)
        size += sections.reduce((n, s) => n + s.text.length, 0)
        if (size > 3e6) throw Error('文字过多，请分批导入')
        docs.push({ file, sections })
      }
      if (live) {
        load(docs)
        if (size <= 110000) select(new Set(docs.flatMap((d) => d.sections)))
      }
    }
    read().catch((e) => {
      if (live) fail(errorMessage(e) || '无法提取文档，请检查文件格式')
    })
    return () => {
      live = false
    }
  }, [inputs])
  const result: Upload[] = []
  for (const src of sources || []) {
    const data = src.sections
      .filter((section) => chosen.has(section))
      .map((s) => '【' + s.title + '】\n' + s.text)
      .join('\n\n')
    if (data) result.push({ type: 'text', name: src.file.name.slice(0, 95) + '.txt', data })
  }
  const length = result.reduce((n, item) => n + item.data.length, 0)
  return (
    <Dialog title="选择文档内容" close={close}>
      <section className="fields">
        <Banner error={error} />
        {!sources && !error && <small>正在本机提取文字…</small>}
        {sources?.map(({ file, sections }, i) => (
          <div className="readSections" key={i}>
            <div className="spread">
              <strong>{file.name}</strong>
              <button
                onClick={() => {
                  const updated = new Set(chosen),
                    clear = sections.every((s) => updated.has(s))
                  for (const s of sections)
                    if (clear) updated.delete(s)
                    else updated.add(s)
                  select(updated)
                }}
              >
                {sections.every((s) => chosen.has(s)) ? '取消全选' : '全选'}
              </button>
            </div>
            {sections.map((s, j) => (
              <div className="partRow" key={j}>
                <input
                  type="checkbox"
                  aria-label={s.title}
                  checked={chosen.has(s)}
                  onChange={(e) => {
                    const next = new Set(chosen)
                    if (e.target.checked) next.add(s)
                    else next.delete(s)
                    select(next)
                  }}
                />
                <details>
                  <summary>
                    {s.title}
                    <small> · {s.text.length.toLocaleString()} 字</small>
                  </summary>
                  <pre>{s.text}</pre>
                </details>
              </div>
            ))}
          </div>
        ))}
        <small>仅将勾选的文字添加为 TXT 附件，发送前可编辑。表格读取单元格值，不执行公式。</small>
      </section>
      <footer>
        <small>{length.toLocaleString()} / 128,000 字</small>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={!length || length > fileLimits.text}
          onClick={() => {
            close()
            add([...inputs.filter((f) => !doc(f)), ...result])
          }}
        >
          添加所选
        </button>
      </footer>
    </Dialog>
  )
}
