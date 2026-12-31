import hljs from 'highlight.js/lib/common'
import groovy from 'highlight.js/lib/languages/groovy'
import powershell from 'highlight.js/lib/languages/powershell'
hljs.registerLanguage('groovy', groovy)
hljs.registerLanguage('powershell', powershell)
const aliases: Record<string, string> = {
  tsx: 'typescript',
  jsx: 'javascript',
  vue: 'xml',
  sh: 'bash',
  ps1: 'powershell',
  gradle: 'groovy',
  kt: 'kotlin',
  cs: 'csharp',
  properties: 'ini',
}
export function highlight(path: string, text: string) {
  const ext = path.split('.').pop()?.toLowerCase() || ''
  const language = aliases[ext] || ext
  if (!hljs.getLanguage(language)) return ''
  try {
    return hljs.highlight(text, { language, ignoreIllegals: true }).value
  } catch {
    return ''
  }
}

// Color ranges on the original text node, so searching, selecting and copying
// a reply keep the same offsets. Only the local highlighter emits these spans.
const shades: Record<string, string> = {
  'hljs-keyword': 'keyword',
  'hljs-meta': 'keyword',
  'hljs-selector-tag': 'keyword',
  'hljs-tag': 'keyword',
  'hljs-string': 'string',
  'hljs-attr': 'string',
  'hljs-regexp': 'string',
  'hljs-number': 'number',
  'hljs-literal': 'number',
  'hljs-type': 'number',
  'hljs-built_in': 'name',
  'hljs-name': 'name',
  'hljs-title': 'name',
  'hljs-comment': 'comment',
  'hljs-quote': 'comment',
}
export function paintCode(target: Text, language: string) {
  const markup = highlight(language, target.data)
  if (!markup || /<(?!span class="[\w -]+">|\/span>)/.test(markup)) return
  // Parse in an inert template, never insert this markup into the reply.
  const template = document.createElement('template')
  template.innerHTML = markup
  if (template.content.textContent !== target.data) return
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  const applied: Array<[Highlight, Range]> = []
  let offset = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + (node as Text).length
    const shade = shades[node.parentElement?.classList[0] ?? '']
    if (shade) {
      const key = 'code-' + shade
      const set = CSS.highlights.get(key) ?? new Highlight()
      if (!CSS.highlights.has(key)) CSS.highlights.set(key, set)
      const range = new Range()
      range.setStart(target, offset)
      range.setEnd(target, end)
      set.add(range)
      applied.push([set, range])
    }
    offset = end
  }
  return () => {
    for (const [set, range] of applied) set.delete(range)
  }
}
