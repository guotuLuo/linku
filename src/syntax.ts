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
