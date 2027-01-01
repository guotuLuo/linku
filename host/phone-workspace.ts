import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { ChangeSet, Project, RemoteRights } from '../shared/contracts'
import { uuid, type PhoneRequest, type PhoneResult } from '../shared/phone'
import { checkedFolder, privateEntry, projectContent, redact, visiblePart } from './workspace'
import { terminals } from './review'

const maxFile = 8 * 1024 * 1024
const upChunk = 36 * 1024
const downChunk = 384 * 1024
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
function fail(message: string, status = 422): never {
  throw Object.assign(Error(message), { status })
}
function visible(name: string) {
  return (
    name.length <= 255 &&
    visiblePart(name) &&
    !privateEntry.test(name) &&
    !name.startsWith('.') &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|^(?:phone-setup\.json|phone\.bin|relay\.env|desktop\.ini|autorun\.inf)$|~\d+(?:\.|$)/i.test(
      name
    )
  )
}
function relative(s: unknown): s is string {
  if (typeof s !== 'string' || !s || s.length > 2048) return false
  const parts = s.split('/')
  return parts.length <= 64 && parts.every(visible)
}
function inside(dir: string, file: string) {
  const rel = path.relative(dir, file)
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}
// Authorize the project root on the host, then resolve only ordinary descendants.
// Do not follow links or expose the linku data directory inside a parent project.
function resolveDirectory(project: Project, folder: string, store: string) {
  const root = checkedFolder(project.dir)
  if (root.split(path.sep).some((n) => privateEntry.test(n))) fail('此项目不可访问', 403)
  let dir = root
  if (folder && !relative(folder)) fail('此目录不可访问', 403)
  for (const part of folder ? folder.split('/') : []) {
    dir = path.join(dir, part)
    const st = fs.lstatSync(dir)
    if (!st.isDirectory() || st.isSymbolicLink()) fail('此目录不可访问', 403)
  }
  if (path.relative(dir, fs.realpathSync.native(dir)) || inside(store, dir)) fail('此目录不可访问', 403)
  return dir
}

// Keep the encrypted wire response bounded, omit restore metadata and never carry
// the original unredacted hunk array from the local review pane.
export function phoneDiff(change: ChangeSet, project: Project, store: string): ChangeSet {
  const files: ChangeSet['files'] = []
  let budget = 800_000
  let partial = !!change.partial || change.files.length !== change.total
  for (const f of change.files) {
    const location = path.join(project.dir, f.name)
    if (!relative(f.name) || inside(store, location)) {
      partial = true
      continue
    }
    if (files.length >= 100 || budget <= 0) {
      partial = true
      break
    }
    const lines: string[] = []
    let note = f.note
    for (const line of f.lines) {
      const safe = redact(line)
      budget -= Buffer.byteLength(JSON.stringify(safe)) + 1
      if (budget < 0) {
        note = '仅显示部分差异'
        partial = true
        break
      }
      lines.push(safe)
    }
    files.push({ name: f.name, state: f.state, plus: f.plus, minus: f.minus, lines, note })
  }
  return { branch: redact(change.branch).slice(0, 180), files, total: files.length, partial }
}

type Upload = {
  transfer: string
  project: string
  file: string
  total: number
  offset: number
  buffer: Buffer
  timer: NodeJS.Timeout
}
type Shell = {
  project: Project
  terminal: ReturnType<typeof terminals>
  timer: NodeJS.Timeout
  expires: NodeJS.Timeout
}
export function phoneWorkspace(store: string) {
  const uploads = new Map<string, Upload>()
  const shells = new Map<string, Shell>()
  function discard(id: string) {
    const pending = uploads.get(id)
    if (!pending) return
    clearTimeout(pending.timer)
    pending.buffer.fill(0)
    uploads.delete(id)
  }
  function stop(key: string) {
    const shell = shells.get(key)
    if (!shell) return
    clearTimeout(shell.timer)
    clearTimeout(shell.expires)
    shells.delete(key)
    return shell.terminal.stop(shell.project.id)
  }
  function reconcile(id: string, rights?: RemoteRights) {
    const pending = uploads.get(id)
    if (pending && (!rights?.upload || !rights.files || !rights.projects?.includes(pending.project)))
      discard(id)
    for (const [key, shell] of shells) {
      if (key.startsWith(id + ':') && (!rights?.terminal || !rights.projects?.includes(shell.project.id)))
        stop(key)
    }
  }
  async function terminal(device: string, project: Project, r: PhoneRequest, expires: number): Promise<PhoneResult> {
    const key = device + ':' + project.id
    let shell = shells.get(key)
    if (r.action === 'stop') {
      await stop(key)
      return { terminal: { running: false, text: '', revision: '' } }
    }
    if (r.action !== 'send' && r.action !== 'read') fail('请选择终端操作')
    if (r.action === 'send') {
      if (
        typeof r.command !== 'string' ||
        !r.command.trim() ||
        r.command.includes('\0') ||
        r.command.length > 6000
      )
        fail('请输入 1–6000 字符的命令')
      if (!shell) {
        if ([...shells.keys()].filter((k) => k.startsWith(device + ':')).length >= 3)
          fail('请先关闭其他项目的终端', 409)
        shell = {
          project,
          terminal: terminals(),
          expires: setTimeout(() => stop(key), Math.max(1, expires - Date.now())).unref(),
          timer: setTimeout(() => stop(key), 15 * 60_000).unref(),
        }
        shells.set(key, shell)
      }
    }
    if (!shell) return { terminal: { running: false, text: '', revision: '' } }
    if (shell.project !== project) {
      stop(key)
      fail('项目已更改，请重新打开', 409)
    }
    if (r.action === 'send') shell.timer.refresh()
    let text: string
    try {
      text = shell.terminal.run(project, r.command || '', r.action).text
    } catch {
      stop(key)
      fail('终端不可用，请检查项目和电脑上的终端', 409)
    }
    const revision = digest(text)
    return {
      terminal: {
        running: shell.terminal.active(project.id),
        revision,
        text: revision === r.revision ? undefined : text,
      },
    }
  }
  // A single in-memory transfer per device. Only the last, exactly contiguous
  // chunk may create the file. A cancelled import cannot leave a partial file.
  function upload(device: string, project: Project, file: string, r: PhoneRequest): PhoneResult {
    const { transfer, total, offset, data } = r
    if (
      typeof transfer !== 'string' ||
      !uuid.test(transfer) ||
      typeof total !== 'number' ||
      !Number.isSafeInteger(total) ||
      total < 0 ||
      total > maxFile ||
      typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > total ||
      typeof data !== 'string' ||
      data.length > (upChunk * 4) / 3
    )
      fail('文件分块无效，单个文件最大 8 MB')
    const bytes = Buffer.from(data, 'base64url')
    if (bytes.toString('base64url') !== data || bytes.length !== Math.min(upChunk, total - offset))
      fail('文件分块不完整')
    let pending = uploads.get(device)
    if (offset === 0) {
      discard(device)
      if (fs.existsSync(file)) fail('同名文件已存在，请重命名后再上传', 409)
      pending = {
        transfer,
        project: project.id,
        file,
        total,
        offset: 0,
        buffer: Buffer.alloc(total),
        timer: setTimeout(() => discard(device), 60_000).unref(),
      }
      uploads.set(device, pending)
    }
    if (
      !pending ||
      pending.file !== file ||
      pending.project !== project.id ||
      pending.transfer !== transfer ||
      pending.total !== total ||
      pending.offset !== offset
    )
      fail('上传进度已变化，请重新选择文件', 409)
    pending.timer.refresh()
    bytes.copy(pending.buffer, offset)
    pending.offset += bytes.length
    if (pending.offset === total) {
      try {
        const fd = fs.openSync(file, 'wx', 0o600)
        try {
          fs.writeFileSync(fd, pending.buffer)
        } catch {
          const created = fs.fstatSync(fd)
          const current = fs.lstatSync(file)
          if (current.dev === created.dev && current.ino === created.ino) fs.unlinkSync(file)
          fail('写入失败，请检查磁盘空间和目录权限', 409)
        } finally {
          fs.closeSync(fd)
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') fail('同名文件已存在，请重命名后再上传', 409)
        throw e
      } finally {
        discard(device)
      }
    }
    return { offset: offset + bytes.length }
  }
  async function files(device: string, project: Project, r: PhoneRequest): Promise<PhoneResult> {
    try {
      const name = r.path ?? ''
      if (r.op === 'folder') {
        const parent = resolveDirectory(project, name, store)
        const content = await projectContent(project.dir, name, 'directory')
        if (content.type !== 'directory') fail('文件夹不存在', 404)
        const entries = content.entries.filter(
          (e) => visible(e.name) && !inside(store, path.join(parent, e.name))
        )
        return { folder: { entries, truncated: content.truncated } }
      }
      if (!relative(name)) fail('此文件不可访问', 403)
      const parts = name.split('/')
      const leaf = parts.pop()!
      const parent = resolveDirectory(project, parts.join('/'), store)
      const file = path.join(parent, leaf)
      if (r.op === 'upload') return upload(device, project, file, r)
      if (r.op !== 'preview' && r.op !== 'download') fail('请选择文件操作')
      const prior = fs.lstatSync(file, { bigint: true })
      if (
        !prior.isFile() ||
        prior.nlink !== 1n ||
        prior.isSymbolicLink() ||
        path.relative(file, fs.realpathSync.native(file))
      )
        fail('此文件不可访问', 403)
      const fd = fs.openSync(file, 'r')
      try {
        const st = fs.fstatSync(fd, { bigint: true })
        if (!st.isFile() || st.nlink !== 1n || st.dev !== prior.dev || st.ino !== prior.ino)
          fail('文件已改变，请重新打开', 409)
        const revision = digest([st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':'))
        const size = Number(st.size)
        const preview = r.op === 'preview'
        const offset = preview ? 0 : r.offset
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > size)
          fail('下载位置无效')
        if (!preview) {
          if (size > maxFile) fail('单个文件最大 8 MB')
          if (r.revision !== revision) fail('文件已改变，请重新打开', 409)
        }
        const buffer = Buffer.alloc(Math.min(size - offset, preview ? 128 * 1024 : downChunk))
        const count = fs.readSync(fd, buffer, 0, buffer.length, offset)
        const after = fs.fstatSync(fd, { bigint: true })
        if (
          count !== buffer.length ||
          after.size !== st.size ||
          after.mtimeNs !== st.mtimeNs ||
          after.ctimeNs !== st.ctimeNs
        )
          fail('文件已改变，请重新打开', 409)
        if (!preview)
          return { file: { size, revision, data: buffer.toString('base64url') }, offset: offset + count }
        let text: string | undefined
        if (!buffer.includes(0)) {
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(buffer, { stream: count < size })
          } catch {}
        }
        return {
          file: {
            size,
            revision,
            text: text === undefined ? undefined : redact(text),
            truncated: count < size,
          },
        }
      } finally {
        fs.closeSync(fd)
      }
    } catch (e) {
      if (e instanceof Error && 'status' in e) throw e
      fail('无法访问，请检查文件是否存在和目录权限', 409)
    }
  }
  return {
    files,
    terminal,
    drop: (id: string) => reconcile(id),
    reconcile,
    transferring: () => uploads.size > 0,
    active: (project: string) => [...shells.values()].some((s) => s.terminal.active(project)),
    close() {
      for (const id of uploads.keys()) discard(id)
      for (const key of shells.keys()) stop(key)
    },
  }
}
