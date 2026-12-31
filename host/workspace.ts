import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import type { ChangeSet, ChangedFile, Tool, Usage, ProjectContent } from '../shared/contracts'
const exec = promisify(execFile)
export async function git(dir: string, args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  for (const k of Object.keys(env)) if (k.startsWith('BULLBEAR_')) delete env[k]
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_EXTERNAL_DIFF']) delete env[k]
  try {
    const r = await exec(
      'git',
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args],
      {
        cwd: dir,
        windowsHide: true,
        timeout: 9000,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        env,
      }
    )
    return r.stdout
  } catch (e) {
    throw Error(
      e instanceof Error && 'code' in e && e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
        ? '工作区变更过多，请在本机 Git 查看。'
        : '无法读取 Git 仓库。请检查 Git 安装及所选目录。'
    )
  }
}
function projectRoot(dir: string) {
  const root = fs.realpathSync.native(dir)
  if (!fs.statSync(root).isDirectory() || root === path.parse(root).root)
    throw Error('请选择一个本地子文件夹')
  return root
}
async function isGitRoot(root: string) {
  // Never use a parent repository as the workspace for a selected subfolder.
  if (!fs.existsSync(path.join(root, '.git'))) return false
  try {
    const gitRoot = (await git(root, ['rev-parse', '--show-toplevel'])).trim()
    return path.relative(root, fs.realpathSync.native(gitRoot)) === ''
  } catch {
    return false
  }
}
function checkedFolder(dir: string) {
  const cwd = projectRoot(dir)
  if (path.relative(dir, cwd)) throw Error('文件夹已更改，请重新选择')
  return cwd
}
export function redact(s: string) {
  return s
    .replace(
      /((?:token|password|authorization|secret|api[_-]?key)\s*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"']+/gi,
      '$1***'
    )
    .replace(/(?:sk-[\w-]{12,}|gh[pousr]_[\w-]{10,}|Bearer\s+[\w.-]{8,})/gi, '***')
}
const sensitive =
  /^(?:.*\/)?(?:\.env(?:\..+)?|\.npmrc|\.netrc|auth\.json|\.?credentials(?:\..+)?|id_(?:rsa|ed25519|ecdsa)|.*\.(?:pem|key|pfx|p12))$/i
export function visiblePart(name: string) {
  return (
    !!name &&
    !/[\\/:<>"|?*\x00-\x1f]|[. ]$/.test(name) &&
    !sensitive.test(name) &&
    !/^(?:\.git|\.svn|\.hg|\.ssh|\.aws|\.gnupg|node_modules|con|prn|aux|nul|com\d|lpt\d)$/i.test(name)
  )
}

// The explorer and the project reader share the same directory and link checks.
// A directory-only tool must never open a file, even if it was passed the wrong path.
export const privateEntry =
  /^(?:\.codex|\.dsh|\.config|\.opencode|\.azure|\.kube|\.docker|\.gnupg|\.git-credentials|\.pypirc|\.yarnrc(?:\.yml)?|BullBear-(?:Desktop|Web)-Data|auth\.json|secrets?(?:\..+)?|.*\.(?:kdbx|jks|keystore|p8))$/i
const revisionOf = (b: Buffer) => createHash('sha256').update(b).digest('hex')

// Compare the original bytes (including the BOM and line endings) before replacing an existing file.
export function saveText(root: string, relative: string, revision: string, text: string) {
  const parts = relative.split('/')
  if (
    !parts.length ||
    parts.length > 64 ||
    relative.length > 2048 ||
    parts.some((p) => !visiblePart(p) || privateEntry.test(p))
  )
    throw Error('此路径不可编辑')
  let file = checkedFolder(root)
  for (const part of parts) {
    file = path.join(file, part)
    if (fs.lstatSync(file).isSymbolicLink() || path.relative(file, fs.realpathSync.native(file)))
      throw Error('路径发生变化')
  }
  const verify = () => {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 131072) throw Error('文件不可编辑')
    const bytes = fs.readFileSync(file)
    if (revisionOf(bytes) !== revision) throw Error('文件已在其他地方修改，请重新打开后再保存')
    const original = bytes.toString('utf8')
    if (
      /\r(?!\n)/.test(original) ||
      (/\r\n/.test(original) && /(?<!\r)\n/.test(original)) ||
      !bytes.equals(Buffer.from(original)) ||
      original.includes('\0') ||
      redact(original) !== original ||
      original.split('\n').length > 1200
    )
      throw Error('仅可编辑完整的 UTF-8 文件')
    return { original, mode: stat.mode }
  }
  const { original, mode } = verify()
  const result =
    (original.startsWith('\ufeff') ? '\ufeff' : '') +
    text.replace(/^\ufeff/, '').replace(/\r?\n/g, original.includes('\r\n') ? '\r\n' : '\n')
  if (
    /\r(?!\n)/.test(result) ||
    result.includes('\0') ||
    Buffer.byteLength(result) > 131072 ||
    result.split('\n').length > 1200
  )
    throw Error('仅支持 128 KiB、1200 行以内的文本')
  if (result === original) return
  const tmp = path.join(path.dirname(file), '.bullbear-' + randomUUID() + '.tmp')
  const fd = fs.openSync(tmp, 'wx', mode)
  try {
    try {
      fs.writeFileSync(fd, result)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    verify()
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
export async function projectContent(
  dir: string,
  relative: string,
  kind?: ProjectContent['type']
): Promise<ProjectContent> {
  const root = checkedFolder(dir)
  const parts = relative ? relative.split('/') : []
  const visible = (name: string) => visiblePart(name) && (!kind || !privateEntry.test(name))
  if (relative.length > 2048 || parts.length > 64 || !parts.every(visible)) throw Error('路径不可预览')
  let location = root
  for (const part of parts) {
    location = path.join(location, part)
    const st = await fs.promises.lstat(location)
    if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())) throw Error('不支持预览链接或特殊文件')
  }
  if (path.relative(location, await fs.promises.realpath(location))) throw Error('路径不可预览')
  if ((await fs.promises.stat(location)).isDirectory()) {
    if (kind === 'file') throw Error('请选择文本文件')
    const items = await fs.promises.readdir(location, { withFileTypes: true })
    const entries = items
      .filter((item) => visible(item.name) && !item.isSymbolicLink() && (item.isDirectory() || item.isFile()))
      .map((item) => ({ name: item.name, folder: item.isDirectory() }))
      .sort(
        (a, b) =>
          Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      )
    return { type: 'directory', entries: entries.slice(0, 400), truncated: entries.length > 400 }
  }
  if (kind === 'directory') throw Error('请选择文件夹')
  const file = await fs.promises.open(location, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.nlink !== 1) throw Error('文件不可预览')
    const buffer = Buffer.alloc(128 * 1024)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const text = buffer.toString('utf8', 0, bytesRead)
    if (text.includes('\0')) throw Error('仅支持文本预览')
    const lines = text.split(/\r?\n/, 1201)
    return {
      type: 'file',
      text: redact(lines.slice(0, 1200).join('\n')),
      ...(!kind &&
      stat.size === bytesRead &&
      lines.length <= 1200 &&
      !parts.some((n) => privateEntry.test(n)) &&
      redact(text) === text &&
      buffer.subarray(0, bytesRead).equals(Buffer.from(text)) &&
      !/\r(?!\n)/.test(text) &&
      !(/\r\n/.test(text) && /(?<!\r)\n/.test(text))
        ? { revision: revisionOf(buffer.subarray(0, bytesRead)) }
        : {}),
      truncated: stat.size > bytesRead || lines.length > 1200,
    }
  } finally {
    await file.close()
  }
}
async function changes(dir: string): Promise<ChangeSet> {
  const cwd = checkedFolder(dir)
  if (!(await isGitRoot(cwd))) throw Error('仅 Git 仓库根目录支持查看代码变更')
  const branch = (await git(cwd, ['branch', '--show-current'])).trim() || 'HEAD'
  const status = await git(cwd, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'])
  const all = status.split('\0').filter(Boolean)
  const files: ChangedFile[] = []
  let bytes = 0
  for (const row of all.slice(0, 45)) {
    const name = row.slice(3),
      state = row.slice(0, 2).trim()
    const file: ChangedFile = { name, state, plus: 0, minus: 0, lines: [] }
    files.push(file)
    const location = path.resolve(cwd, name)
    const rel = path.relative(cwd, location)
    if (path.isAbsolute(rel) || rel.startsWith('..') || sensitive.test(name)) {
      file.note = '已隐藏内容'
      continue
    }
    if (bytes >= 340000) {
      file.note = '已达到预览上限'
      continue
    }
    try {
      const stat = await fs.promises.lstat(location).catch(() => null)
      if (
        stat &&
        (!stat.isFile() ||
          stat.isSymbolicLink() ||
          stat.nlink !== 1 ||
          stat.size > 524288 ||
          path.relative(location, await fs.promises.realpath(location)) !== '')
      ) {
        file.note = '链接、目录或大文件未展开'
        continue
      }
      let patch
      if (state === '??' || state.startsWith('A')) {
        const text = await fs.promises.readFile(location, 'utf8')
        if (text.includes('\0')) {
          file.note = '二进制文件'
          continue
        }
        patch = text
          ? text
              .replace(/\r?\n$/, '')
              .split(/\r?\n/)
              .map((s) => '+' + s)
              .join('\n')
          : ''
      } else {
        const diff = await git(cwd, [
          '--literal-pathspecs',
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--no-renames',
          '--no-color',
          '--unified=3',
          'HEAD',
          '--',
          name,
        ])
        const start = diff.indexOf('\n@@')
        if (start < 0) {
          file.note = '没有可预览的文本差异'
          continue
        }
        patch = diff.slice(start + 1).trimEnd()
      }
      for (const line of patch.split(/\r?\n/)) {
        if (line.startsWith('+')) file.plus++
        if (line.startsWith('-')) file.minus++
        if (file.lines.length >= 600 || bytes >= 340000) {
          file.note = '仅显示部分差异'
          continue
        }
        const safe = redact(line.slice(0, 900))
        bytes += safe.length + 1
        file.lines.push(safe)
      }
    } catch {
      file.note = '暂时无法读取此文件'
    }
  }
  return { branch, files, total: all.length }
}
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0)
export interface TokenCounts {
  input_tokens?: number
  inputTokens?: number
  input?: number
  output_tokens?: number
  outputTokens?: number
  output?: number
  cached_input_tokens?: number
  cachedInputTokens?: number
  cache?: { read?: number; write?: number }
  reasoning_output_tokens?: number
  reasoning?: number
  total?: number
  totalTokens?: number
}
function usage(x: TokenCounts): Usage {
  const input = num(x.input_tokens ?? x.inputTokens ?? x.input)
  const output = num(x.output_tokens ?? x.outputTokens ?? x.output)
  const cached = num(x.cached_input_tokens ?? x.cache?.read ?? x.cachedInputTokens)
  const reasoning = num(x.reasoning_output_tokens ?? x.reasoning)
  // Codex includes cached input and reasoning in its input and output totals.
  return {
    input,
    output,
    cached,
    reasoning,
    total:
      num(x.total ?? x.totalTokens) ||
      input + output + (x.cache ? cached + num(x.cache?.write) + reasoning : 0),
  }
}
export interface AgentItem {
  aggregatedOutput?: string
  type?: string
  id?: string
  callID?: string
  status?: string
  command?: string
  tool?: string
  exit_code?: number
  exitCode?: number
  text?: string
  changes?: { path: string; diff: string; kind?: { move_path?: string } }[]
  state?: { title?: string; status?: string; input?: ToolInput }
}
interface ToolInput {
  filePath?: string
  file_path?: string
  path?: string
  command?: string
  input?: string
  patchText?: string
}
export interface HarnessEvent {
  type: string
  callId?: string
  tool?: string
  input?: ToolInput
  status?: string
  result?: unknown
  error?: { code?: string; name?: string; message?: string } | string
  exitCode?: number
}
function toolEvent(item: AgentItem | undefined, running = false): Tool | null {
  if (!item) return null
  const kind = item.type
  let label = '',
    detail: string | undefined = '',
    status = item.status
  if (kind === 'command_execution') {
    label = '执行命令'
    detail = item.command
  } else if (kind === 'file_change') {
    label = '更改文件'
    detail = (item.changes || []).map((c) => String(c.path)).join('\n')
  } else if (kind === 'mcp_tool_call') {
    label = '工具调用'
    detail = item.tool
  } else if (kind === 'tool') {
    const name = String(item.tool || '工具').slice(0, 55)
    const input = item.state?.input
    if (['edit', 'write', 'apply_patch', 'multiedit'].includes(name)) label = '更改文件'
    else if (['pwsh', 'bash'].includes(name)) label = '执行命令'
    else if (name === 'read') label = '读取文件'
    else label = '调用 ' + name
    if (name === 'apply_patch') {
      const patch = input?.input || input?.patchText
      if (typeof patch === 'string')
        detail = [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)]
          .map((m) => m[1])
          .join('\n')
    }
    detail ||= input?.filePath || input?.file_path || input?.path || input?.command || item.state?.title
    status = item.state?.status
  } else return null
  const failed =
    ['failed', 'error', 'declined'].includes(status || '') ||
    (Number.isInteger(item.exit_code) && item.exit_code !== 0)
  const output = failed && kind === 'command_execution' ? item.aggregatedOutput || '' : ''
  const reason =
    /sandbox provisioning pipe|app runtime provisioning service|windows sandbox:|sandbox setup failed/i.test(
      output
    )
      ? 'Windows 沙箱启动失败，命令未执行'
      : item.exit_code === -1 && /CreateProcess|failed to (?:create|launch|spawn)/i.test(output)
        ? '命令未能正常启动'
        : undefined
  return {
    id: String(item.id || item.callID || label).slice(0, 96),
    label,
    detail: redact(String(detail || '').slice(0, 800)),
    status: failed ? 'error' : running || status === 'running' ? 'busy' : 'done',
    exit: Number.isInteger(item.exit_code) ? item.exit_code : undefined,
    ...(reason ? { reason } : {}),
  }
}
// DSH may report a completed PowerShell tool with a non-zero command exit code.
// Map diagnostics to fixed labels. Never persist its raw output or file contents.
function harnessResult(tool: Tool, event: HarnessEvent): Tool {
  const text = typeof event.result === 'string' ? event.result : ''
  const match = tool.label === '执行命令' && /\[exit code:\s*(-?\d+)\]\s*$/i.exec(text)
  const exit = Number.isInteger(event.exitCode) ? event.exitCode : match ? Number(match[1]) : undefined
  const result: Tool = { ...tool, status: 'done', ...(exit !== undefined ? { exit } : {}) }
  if (event.status === 'completed' && !exit && !event.error) return result
  if (['cancelled', 'canceled', 'interrupted'].includes(event.status || '')) {
    return { ...result, status: 'interrupted' }
  }
  result.status = 'error'
  const err = event.error
  const info = [
    event.status,
    typeof err === 'string' ? err : [err?.name, err?.code, err?.message].join(' '),
    text.slice(0, 1600),
    text.slice(-500),
  ].join(' ')
  if (
    tool.label === '执行命令' &&
    event.status !== 'completed' &&
    /(?:set|grant|apply|update|write|configure)[\w -]{0,30}(?:acl|dacl|access control|security (?:descriptor|info))|SetNamedSecurityInfo|sandbox.{0,36}(?:setup|initializ|prepar|provision|startup)|(?:prepare|initialize|set up|start).{0,32}sandbox|沙箱.{0,15}(?:启动|初始化|设置)|设置.{0,8}(?:ACL|目录权限)/i.test(
      info
    )
  ) {
    result.restriction = 'sandbox'
    result.reason = 'PowerShell 沙箱初始化失败，命令未启动'
  } else if (/approval|declined|reject|not approved|审批|未批准/i.test(info)) {
    result.restriction = 'permission'
    result.reason = '工具请求未获批准'
  } else if (
    /access (?:is )?denied|permission denied|EACCES|EPERM|forbidden|not allowed|blocked|outside (?:the )?workspace|unauthorizedaccess|拒绝访问|访问被拒绝|没有权限/i.test(
      info
    )
  ) {
    result.restriction = 'permission'
    result.reason = '工具访问受限，请检查项目范围和目录权限'
  } else if (/commandnotfound|not recognized|无法将.+识别为/i.test(info)) result.reason = '找不到命令'
  else if (/FS_NOT_FOUND|pathnotfound|ENOENT|cannot find path|找不到路径/i.test(info))
    result.reason = '文件或目录不存在'
  else if (/timed? ?out|timeout|超时/i.test(info)) result.reason = '工具执行超时'
  else if (exit) result.reason = '命令返回非零退出码'
  else result.reason = 'DSH 工具执行失败'
  return result
}
// DSH reports the arguments and the outcome separately. Keep only the safe summary in history.
export function harnessTools() {
  const pending = new Map<string, Tool>()
  return (event: HarnessEvent): Tool | null => {
    const id = event.callId
    if (!id || typeof id !== 'string') return null
    if (event.type === 'tool_call') {
      const tool = toolEvent({ type: 'tool', id, tool: event.tool, state: { input: event.input } }, true)
      if (tool) pending.set(id, tool)
      return tool
    }
    if (event.type !== 'tool_result') return null
    const tool = pending.get(id)
    pending.delete(id)
    return tool ? harnessResult(tool, event) : null
  }
}
export { changes, projectRoot, checkedFolder, isGitRoot, usage, toolEvent }
