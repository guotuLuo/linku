import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { HistorySource, NativeHistory, Project } from '../shared/contracts'
import type { PhoneResult } from '../shared/phone'
import type { StoredDevice } from './types'
import { directoryKey } from './native-project'
import { checkedFolder, privateEntry, visiblePart } from './workspace'

type Root = { name: string; dir: string }
type Reference =
  | { kind: 'directory'; dir: string }
  | { kind: 'source'; source: HistorySource }
  | { kind: 'session'; source: HistorySource; key: string; folder: string }
type Index = {
  entries: Map<string, Reference>
  handles: Map<string, string>
  expires: number
  rights: StoredDevice['rights']
}
function stale(): never {
  throw Object.assign(Error('选择已失效，请重新打开列表'), { status: 409 })
}
const visible = (name: string) =>
  !name.startsWith('.') &&
  visiblePart(name) &&
  !privateEntry.test(name) &&
  !/^(?:AppData|Library|Windows|ProgramData|\$Recycle\.Bin|System Volume Information)$/i.test(name) &&
  !/[\u202a-\u202e\u2066-\u2069]/.test(name)
const same = (a: string, b: string) => directoryKey(a) === directoryKey(b)
const local = (dir: string) =>
  path.isAbsolute(dir) && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(dir))

// Untrusted phones never supply a computer path, native ID, account directory or
// model configuration. Opaque handles expire when the device or its grant changes.
export function phoneLibrary(places: Root[], projects: () => Project[], store: string) {
  const indexes = new WeakMap<StoredDevice, Index>()
  function open(device: StoredDevice) {
    let index = indexes.get(device)
    if (!index || index.expires < Date.now() || index.rights !== device.rights) {
      index = { entries: new Map(), handles: new Map(), expires: 0, rights: device.rights }
      indexes.set(device, index)
    }
    const current = index
    current.expires = Date.now() + 15 * 60 * 1000
    function remember(key: string, value: Reference) {
      const handle = current.handles.get(key) || randomUUID()
      current.entries.set(handle, value)
      current.handles.set(key, handle)
      if (current.handles.size > 32000) {
        const [old, id] = current.handles.entries().next().value!
        current.handles.delete(old)
        current.entries.delete(id)
      }
      return handle
    }
    function lookup<K extends Reference['kind']>(handle: unknown, kind: K) {
      const item = typeof handle === 'string' && current.entries.get(handle)
      if (!item || item.kind !== kind) stale()
      return item as Extract<Reference, { kind: K }>
    }
    function project(dir: string) {
      return projects().find((p) => !p.retired && same(p.dir, dir))
    }
    function roots() {
      const available = new Map<string, Root>()
      for (const item of [...places, ...projects().filter((p) => !p.retired)]) {
        const dir = item.dir
        if (!local(dir)) continue
        try {
          if (!same(dir, checkedFolder(dir))) continue
          if (!available.has(directoryKey(dir))) available.set(directoryKey(dir), item)
        } catch {
          /* Never offer a missing or redirected root. */
        }
      }
      return Array.from(available.values())
    }
    function eligible(dir: string, list: Root[], includeRoot = false) {
      if (!local(dir) || same(dir, store) || directoryKey(dir).startsWith(directoryKey(store) + path.sep))
        return false
      return list.some((root) => {
        const rel = path.relative(root.dir, dir)
        if (!rel) return includeRoot || !!project(dir)
        return !path.isAbsolute(rel) && rel.split(path.sep).every(visible)
      })
    }
    function validate(dir: string, includeRoot = false) {
      if (!eligible(dir, roots(), includeRoot)) stale()
      try {
        if (!same(dir, checkedFolder(dir)) || fs.lstatSync(dir).isSymbolicLink()) stale()
      } catch {
        stale()
      }
      return dir
    }
    function folderRow(dir: string, name: string, root = false) {
      return {
        id: remember('dir:' + directoryKey(dir), { kind: 'directory', dir }),
        name,
        projectId: project(dir)?.id,
        root: root || undefined,
      }
    }
    return {
      directory(handle: unknown) {
        return validate(lookup(handle, 'directory').dir)
      },
      async folders(handle: unknown, offset: number): Promise<PhoneResult> {
        if (handle === undefined)
          return { folders: roots().map((root) => folderRow(root.dir, root.name, true)) }
        const dir = validate(lookup(handle, 'directory').dir, true)
        try {
          const entries = (await fs.promises.readdir(dir, { withFileTypes: true }))
            .filter(
              (entry) =>
                entry.isDirectory() &&
                !entry.isSymbolicLink() &&
                visible(entry.name) &&
                !same(path.join(dir, entry.name), store)
            )
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
          validate(dir, true)
          const end = offset + 200
          return {
            folders: entries.slice(offset, end).map((s) => folderRow(path.join(dir, s.name), s.name)),
            next: entries.length > end ? end : undefined,
          }
        } catch {
          throw Object.assign(Error('无法读取此文件夹，请在电脑检查访问权限'), { status: 422 })
        }
      },
      sources(list: HistorySource[]) {
        return list.map((source) => ({
          id: remember('source:' + source.engine + ':' + source.configId, { kind: 'source', source }),
          label: source.label,
          engine: source.engine,
        }))
      },
      source(handle: unknown) {
        return lookup(handle, 'source').source
      },
      catalog(source: HistorySource, rows: NativeHistory[]) {
        const list = roots()
        return rows.map((row) => {
          const dir = normalizeHistoryPath(row.folder)
          const existing = local(dir) ? project(dir) : undefined
          const allowed = !!(source.installed && row.resumable && eligible(dir, list))
          const name = path.basename(dir)
          return {
            id: remember('session:' + row.key, { kind: 'session', source, key: row.key, folder: dir }),
            engine: source.engine,
            title: row.title,
            at: Math.trunc(row.at),
            count: row.count,
            project: existing?.name || (allowed && visible(name) ? name : undefined),
            resumable: allowed || !!row.threadId,
            addProject: (allowed && !existing && !row.threadId) || undefined,
            threadId: row.threadId,
            copiedId: row.copiedId,
            archived: row.archived,
            truncated: row.truncated,
          }
        })
      },
      session(handle: unknown) {
        return lookup(handle, 'session')
      },
      confirm(expected: string, actual: string) {
        if (!same(expected, actual)) stale()
        validate(actual)
      },
    }
  }
  return { open, drop: (device: StoredDevice) => indexes.delete(device) }
}

export function normalizeHistoryPath(dir: string) {
  return process.platform === 'win32' ? dir.replace(/^\\\\\?\\(?=[a-z]:\\)/i, '') : dir
}
