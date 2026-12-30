import path from 'node:path'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { zstdDecompressSync } from 'node:zlib'
import type { Project } from '../shared/contracts'

export function directoryKey(dir: string) {
  const full = path.resolve(dir)
  // Codex rollout cwd may use the extended Win32 spelling, while its project roots do not.
  return process.platform === 'win32' ? path.toNamespacedPath(full).toLowerCase() : full
}
type NativeProject = { id: string; roots: { path: string }[] }
export type ProjectReply = {
  data?: NativeProject[]
  nextCursor?: string | null
  project?: NativeProject
  thread?: { id: string; projectId?: string | null }
}
type Request = (method: string, params: object) => Promise<ProjectReply | undefined>
export async function codexProject(project: Project, request: Request) {
  const key = directoryKey(project.dir)
  const matches = (p: NativeProject) =>
    p?.id && p.roots?.some((root) => typeof root.path === 'string' && directoryKey(root.path) === key)
  let cursor: string | undefined
  const seen = new Set<string>()
  do {
    const page = await request('project/list', { limit: 100, cursor })
    if (!Array.isArray(page?.data)) return
    const existing = page.data.find(matches)
    if (existing) return existing.id
    cursor = page.nextCursor || undefined
    if (cursor) {
      if (seen.has(cursor)) return
      seen.add(cursor)
    }
  } while (cursor)
  // Concurrent first turns on the same folder must not create duplicate projects.
  const idempotencyKey = 'bullbear-' + createHash('sha256').update(key).digest('hex')
  const created = await request('project/create', {
    idempotencyKey,
    name: project.name || path.basename(project.dir),
    roots: [{ path: project.dir }],
  })
  if (created?.project && matches(created.project)) return created.project.id
}

function childDir(parent: string, name: string, create = false) {
  const target = path.join(parent, name)
  if (create && !fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o700 })
  if (!fs.lstatSync(target).isDirectory()) throw Error('不是普通目录')
  return target
}

// Copy just one owner-selected rollout. The Codex app server owns indexing, project metadata
// and resume validation. Do not merge state databases, credentials, or the rest of either home.
export function copyRollout(store: string, home: string, scope: string, id: string, project: Project) {
  if (!/^[0-9a-f]{64}$/.test(scope) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
    throw Error('会话标识无效')
  const src = childDir(childDir(childDir(store, 'codex-sessions'), scope), 'sessions')
  let file = '',
    dirs: string[] = []
  for (const year of fs.readdirSync(src).filter((x) => /^\d{4}$/.test(x))) {
    const y = childDir(src, year)
    for (const month of fs.readdirSync(y).filter((x) => /^\d{2}$/.test(x))) {
      const m = childDir(y, month)
      for (const day of fs.readdirSync(m).filter((x) => /^\d{2}$/.test(x))) {
        const folder = childDir(m, day)
        for (const name of fs.readdirSync(folder)) {
          if (!name.startsWith('rollout-') || !name.endsWith('-' + id + '.jsonl')) continue
          if (file) throw Error('存在重复记录')
          file = path.join(folder, name)
          dirs = [year, month, day]
        }
      }
    }
  }
  if (!file || !fs.lstatSync(file).isFile()) throw Error('找不到原记录')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(2 * 1024 * 1024)
    const length = fs.readSync(fd, buf)
    const row = JSON.parse(buf.subarray(0, length).toString('utf8').split('\n', 1)[0])
    const meta = row.payload
    if (
      row.type !== 'session_meta' ||
      meta?.id !== id ||
      directoryKey(meta.cwd) !== directoryKey(project.dir)
    )
      throw Error('会话与项目不符')
    if (meta.account_scoped && meta.creator_account_id) {
      const credentials = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf8'))
      if (credentials?.tokens?.account_id !== meta.creator_account_id) throw Error('账号不符')
    }
  } finally {
    fs.closeSync(fd)
  }
  let parent = childDir(home, 'sessions', true)
  for (const name of dirs) parent = childDir(parent, name, true)
  copyRecord(file, path.join(parent, path.basename(file)))
}

function copyRecord(file: string, dest: string) {
  if (fs.existsSync(dest)) {
    // A previous attempt may have copied successfully before project assignment failed.
    if (
      !fs.lstatSync(dest).isFile() ||
      fs.statSync(dest).size !== fs.statSync(file).size ||
      !equalFiles(file, dest)
    )
      throw Error('本机已有不同记录')
    return
  }
  fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL)
}

function equalFiles(a: string, b: string) {
  const left = fs.openSync(a, 'r')
  try {
    const right = fs.openSync(b, 'r')
    try {
      const x = Buffer.alloc(65536),
        y = Buffer.alloc(65536)
      for (;;) {
        const count = fs.readSync(left, x)
        if (count !== fs.readSync(right, y) || !x.subarray(0, count).equals(y.subarray(0, count)))
          return false
        if (!count) return true
      }
    } finally {
      fs.closeSync(right)
    }
  } finally {
    fs.closeSync(left)
  }
}

// Headless prefixes session IDs, whereas DSH's ACP bridge issues bare UUIDs.
export function validHarnessId(id: unknown): id is string {
  return typeof id === 'string' &&
    /^(?:session-[a-zA-Z0-9-]{1,100}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(id)
}

// A local fallback can hold several conversations for one project. Keep their
// image stores separate so linking one session never copies another's pictures.
export function harnessMedia(store: string, threadId: string) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(threadId)) throw Error('无效的会话标识')
  return path.join(store, 'dsh-media', threadId)
}

function copyHarnessImages(store: string, home: string, threadId: string) {
  const dirs = ['attachments', 'v1', 'objects']
  if (!fs.existsSync(path.join(harnessMedia(store, threadId), ...dirs))) return
  const source = dirs.reduce((dir, part) => childDir(dir, part), childDir(childDir(store, 'dsh-media'), threadId))
  const target = dirs.reduce((dir, part) => childDir(dir, part, true), home)
  for (const bucket of fs.readdirSync(source)) {
    if (!/^[0-9a-f]{2}$/.test(bucket)) throw Error('图片存储格式不匹配')
    const folder = childDir(source, bucket)
    for (const hash of fs.readdirSync(folder)) {
      if (!/^[0-9a-f]{64}$/.test(hash) || !hash.startsWith(bucket)) throw Error('无效的图片引用')
      const file = path.join(folder, hash)
      const stat = fs.lstatSync(file)
      if (!stat.isFile() || stat.size > 52_428_800 || createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== hash)
        throw Error('图片校验失败')
      copyRecord(file, path.join(childDir(target, bucket, true), hash))
    }
  }
}

// Keep the native DSH directory name and its own compressed record intact.
export function copyHarnessSession(store: string, home: string, scope: string, id: string, dir: string, threadId: string) {
  if (!/^[0-9a-f]{64}$/.test(scope) || !validHarnessId(id)) throw Error('无效标识')
  const root = childDir(childDir(store, 'dsh-sessions'), scope)
  const name = 'session.v4.jsonl.zstd'
  const folder = fs
    .readdirSync(root, { withFileTypes: true })
    .find(
      (item) =>
        item.isDirectory() &&
        /^--.+--$/.test(item.name) &&
        fs.existsSync(path.join(root, item.name, id, name))
    )
  if (!folder) throw Error('未找到 DSH 记录')
  const file = path.join(childDir(childDir(root, folder.name), id), name)
  if (!fs.lstatSync(file).isFile()) throw Error('无效的记录')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(2 * 1024 * 1024)
    const bytes = buf.subarray(0, fs.readSync(fd, buf))
    const end = bytes.indexOf(Buffer.from([40, 181, 47, 253]), 4)
    const frame = zstdDecompressSync(end > 0 ? bytes.subarray(0, end) : bytes, {
      maxOutputLength: 2 * 1024 * 1024,
    })
    const head = JSON.parse(frame.toString('utf8').split('\n', 1)[0])
    if (head.type !== 'session' || head.id !== id || directoryKey(head.cwd) !== directoryKey(dir))
      throw Error('项目不符')
  } finally {
    fs.closeSync(fd)
  }
  copyHarnessImages(store, home, threadId)
  const dest = childDir(childDir(childDir(home, 'sessions', true), folder.name, true), id, true)
  copyRecord(file, path.join(dest, name))
}
