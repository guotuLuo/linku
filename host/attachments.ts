import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileLimits, type Attachment, type Engine, type Upload } from '../shared/contracts'
import type { Workspace } from './types'
import { privateEntry, visiblePart } from './workspace'

function fail(message: string, status = 422): never {
  throw Object.assign(new Error(message), { status })
}

function checkLimits(files: Attachment[]) {
  const images = files.filter((f) => f.type !== 'text')
  if (files.length > fileLimits.count) fail('每条消息最多添加 8 个附件')
  if (
    images.length > fileLimits.images ||
    images.reduce((n, f) => n + f.size, 0) > fileLimits.totalImageBytes
  )
    fail('每条消息最多 4 张图片，合计不超过 8 MB')
  if (files.reduce((n, f) => n + (f.chars || 0), 0) > fileLimits.text)
    fail('文本附件合计超过 128,000 字符，请分次发送')
}

function decode(input: Upload) {
  if (
    !input ||
    typeof input.name !== 'string' ||
    !input.name.trim() ||
    input.name.length > 255 ||
    !visiblePart(input.name) ||
    privateEntry.test(input.name) ||
    typeof input.data !== 'string'
  )
    fail('文件名无效或属于受保护的配置文件')
  const { name, type, data } = input
  let bytes: Buffer
  if (type === 'text') {
    if (!data || data.length > fileLimits.text || /[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(data))
      fail('请添加非空文本，单条消息最多 128,000 字符')
    bytes = Buffer.from(data, 'utf8')
    if (bytes.toString('utf8') !== data) fail('无法识别文本编码')
  } else {
    const prefix = 'data:' + type + ';base64,'
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type) || !data.startsWith(prefix))
      fail('仅支持 PNG、JPEG 和 WebP 图片')
    const value = data.slice(prefix.length)
    bytes = Buffer.from(value, 'base64')
    if (bytes.length > fileLimits.imageBytes) fail('单张图片不能超过 4 MB')
    const valid =
      type === 'image/png'
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : type === 'image/jpeg'
          ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    if (!valid || bytes.toString('base64') !== value) fail('图片数据无效')
  }
  const file: Attachment = {
    id: randomUUID(),
    name,
    type,
    size: bytes.length,
    chars: type === 'text' ? data.length : undefined,
  }
  return { file, bytes }
}

export function validateEngine(engine: Engine, files?: Attachment[]) {
  if (engine === 'DSH' && files?.some((f) => f.type !== 'text'))
    fail('当前 DSH 通道只接收文字，请移除图片或切换引擎')
}

// A request must name precisely the draft visible at submission. Never take an arbitrary file ID
// supplied by a client, or pick up a local draft when the request came from a linked device.
export function selectedFiles(engine: Engine, files: Attachment[] = [], ids: unknown) {
  if (!Array.isArray(ids) || files.length !== ids.length || files.some((f, i) => f.id !== ids[i]))
    fail('附件已变化，请核对后再发送', 409)
  validateEngine(engine, files)
  return files.length ? files : undefined
}

function references(state: Workspace) {
  const result = new Map<string, Attachment>()
  const add = (files?: Attachment[]) => files?.forEach((f) => result.set(f.id, f))
  for (const group of Object.values(state.draftFiles || {})) add(group)
  for (const t of state.threads) {
    for (const p of t.pairs) add(p.attachments)
    for (const item of t.queue || []) {
      add(item.attachments)
      add(item.edit?.attachments)
    }
  }
  return result
}

// Only metadata goes into workspace.json and state polling. Names are presentation data,
// never filesystem paths. Files move from drafts to queue entries and turns by reference.
export function attachmentStore(dir: string, initial: Workspace) {
  const root = path.join(dir, 'attachments')
  let index = references(initial)
  function location(file: Attachment) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(file.id) || !fs.lstatSync(root).isDirectory())
      fail('附件位置无效')
    const ext =
      file.type === 'text'
        ? /\.md$/i.test(file.name)
          ? 'md'
          : 'txt'
        : file.type === 'image/png'
          ? 'png'
          : file.type === 'image/jpeg'
            ? 'jpg'
            : 'webp'
    return path.join(root, file.id + '.' + ext)
  }
  function remove(file: Attachment) {
    try {
      fs.unlinkSync(location(file))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error('本机附件未能清理')
    }
  }
  function read(file: Attachment) {
    try {
      const filename = location(file)
      const stat = fs.lstatSync(filename)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.size || stat.size > fileLimits.imageBytes)
        fail('文件已变化')
      const bytes = fs.readFileSync(filename)
      return file.type === 'text'
        ? bytes.toString('utf8')
        : 'data:' + file.type + ';base64,' + bytes.toString('base64')
    } catch {
      fail('本机附件丢失或已变化，请重新添加', 404)
    }
  }
  return {
    committed(state: Workspace) {
      const next = references(state)
      for (const [id, file] of index) if (!next.has(id)) remove(file)
      index = next
    },
    preview(id: string) {
      const file = index.get(id)
      if (!file) fail('附件已不存在', 404)
      return read(file)
    },
    change(current: Attachment[], add: unknown, removeId: unknown, persist: (files: Attachment[]) => void) {
      // A text edit replaces one reference atomically. A queued original remains intact until save.
      let replace = -1
      if (removeId !== undefined) {
        replace = current.findIndex((f) => f.id === removeId)
        if (replace < 0) fail('附件已变化', 409)
        if (add === undefined) {
          persist(current.filter((f) => f.id !== removeId))
          return
        }
        const old = current[replace]
        if (
          old.type !== 'text' ||
          !Array.isArray(add) ||
          add.length !== 1 ||
          add[0]?.type !== 'text' ||
          add[0]?.name !== old.name
        )
          fail('只能修改草稿中的文本附件')
      }
      if (
        !Array.isArray(add) ||
        !add.length ||
        (replace < 0 && current.length + add.length > fileLimits.count)
      )
        fail('每条消息最多添加 8 个附件')
      const pending = add.map(decode)
      const files = [...current]
      if (replace < 0) files.push(...pending.map((p) => p.file))
      else files[replace] = pending[0].file
      checkLimits(files)
      const written: Attachment[] = []
      try {
        fs.mkdirSync(root, { recursive: true, mode: 0o700 })
        for (const { file, bytes } of pending) {
          const fd = fs.openSync(location(file), 'wx', 0o600)
          written.push(file)
          try {
            fs.writeFileSync(fd, bytes)
          } finally {
            fs.closeSync(fd)
          }
        }
        persist(files)
      } catch (err) {
        for (const file of written) remove(file)
        if (err instanceof Error && 'status' in err) throw err
        fail('无法保存本机附件，请检查磁盘空间和权限', 500)
      }
    },
    message(files: Attachment[] = []) {
      checkLimits(files)
      const images: string[] = []
      const parts: string[] = []
      for (const file of files) {
        const data = read(file)
        if (file.type === 'text')
          parts.push('--- 附件：' + file.name + ' ---\n' + data + '\n--- 附件结束 ---')
        else images.push(data)
      }
      return {
        images,
        text: parts.length ? '\n\n以下为用户提供的文件内容，作为本轮参考资料。\n' + parts.join('\n\n') : '',
      }
    },
  }
}
