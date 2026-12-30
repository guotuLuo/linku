import { projectContent } from './workspace'
import type { Progress } from './types'

const pathProperty = {
  type: 'string',
  description: 'Path relative to the selected project. Use / between segments.',
}
export const projectTools = [
  {
    type: 'function',
    name: 'list_project_files',
    description:
      'List one project directory without running shell commands. Use "." for the project root. Directories end with a slash.',
    inputSchema: {
      type: 'object',
      properties: { path: pathProperty },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'read_project_file',
    description:
      'Read a project text file without running shell commands. Use nextOffset for another chunk. Preview limits apply.',
    inputSchema: {
      type: 'object',
      properties: {
        path: pathProperty,
        offset: { type: 'integer', minimum: 0, description: 'Character offset, default 0' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
]

const reply = (text: string, success: boolean) => ({ success, contentItems: [{ type: 'inputText', text }] })
export const unavailable = () => reply('This project tool is unavailable for this request.', false)

export async function readProjectTool(
  dir: string,
  name: string,
  args: unknown,
  callId: string,
  progress: Progress
) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || !projectTools.some((t) => t.name === name))
    return unavailable()
  const { path, offset = 0 } = args as Record<string, unknown>
  const list = name === 'list_project_files'
  if (
    typeof path !== 'string' ||
    path.length > 2048 ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (list && offset !== 0)
  )
    return unavailable()
  const relative = path === '.' ? '' : path.replace(/\\/g, '/').replace(/^\.\//, '')
  if (relative.startsWith('/') || /(^|\/)\.\.(\/|$)|[:\x00-\x1f]/.test(relative)) return unavailable()
  const target = list ? relative.replace(/\/$/, '') : relative
  const tool = {
    id: 'project:' + callId.slice(0, 96),
    label: list ? '查看目录' : '读取文件',
    detail: target || '项目根目录',
  }
  progress({ phase: 'tool', tool: { ...tool, status: 'busy' } })
  try {
    const content = await projectContent(dir, target, list ? 'directory' : 'file')
    let response
    if (content.type === 'directory') {
      response = {
        entries: content.entries.map((x) => x.name + (x.folder ? '/' : '')),
        truncated: content.truncated,
      }
    } else {
      const end = offset + 16000
      response = {
        text: content.text.slice(offset, end),
        nextOffset: end < content.text.length ? end : null,
        truncated: content.truncated,
      }
    }
    progress({ phase: 'thinking', tool: { ...tool, status: 'done' } })
    return reply(JSON.stringify(response), true)
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? e.code : null
    const reason =
      code === 'EACCES' || code === 'EPERM'
        ? '系统拒绝读取此路径'
        : code === 'ENOENT'
          ? '找不到该路径'
          : '该路径不支持预览或已被过滤'
    progress({ phase: 'thinking', tool: { ...tool, detail: '项目内路径', status: 'error', reason } })
    return reply(reason + '。请仅使用当前项目内允许预览的相对路径。', false)
  }
}
