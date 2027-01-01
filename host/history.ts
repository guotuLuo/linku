import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { append, readRecords, transcript, HistoryLimit } from './transcript'
import { Worker } from 'node:worker_threads'
import type { Engine, NativeHistory, Turn } from '../shared/contracts'
import { directoryKey, validHarnessId } from './native-project'

const MiB = 1024 * 1024
const millis = (at: number) => (Number.isSafeInteger(Math.trunc(at)) && at > 0 ? Math.trunc(at) : 0)
export const keyOf = (engine: Engine, id: string, account = 'default') =>
  crypto
    .createHash('sha256')
    .update(engine + '\n' + id + (engine === 'Codex' && account !== 'default' ? '\n' + account : ''))
    .digest('hex')

interface History {
  rows: NativeHistory[]
  next?: number
  incomplete?: boolean
  pairs?: Turn[]
  // This never leaves the host. A renderer only supplies the opaque selection key.
  nativeId?: string
  batch?: { key: string; nativeId: string; pairs: Turn[] }[]
}

let readers = 0
export function scanHistory(...args: Parameters<typeof readHistory>): Promise<History> {
  if (readers >= 3) return Promise.reject(Error('正在读取其他会话，请稍后重试'))
  return new Promise<History>((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'history-worker' + path.extname(__filename)), {
      workerData: args,
      env: Object.fromEntries(
        ['HOME', 'USERPROFILE', 'CODEX_HOME', 'DSH_HOME', 'XDG_DATA_HOME', 'OPENCODE_DB'].flatMap((k) =>
          process.env[k] ? [[k, process.env[k]]] : []
        )
      ),
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    })
    readers++
    const timer = setTimeout(() => {
      reject(Error('读取会话超时，请在对应项目中重试'))
      void worker.terminate()
    }, 120000)
    let received = false
    worker.once('message', (value: History) => {
      received = true
      resolve(value)
    })
    worker.once('error', () => reject(Error('无法读取本机记录，请检查配置和目录权限')))
    worker.once('exit', () => {
      readers--
      clearTimeout(timer)
      if (!received) reject(Error('读取会话未完成，请稍后重试'))
    })
  })
}

const codexFilename = (file: string) =>
  /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:_[0-9a-f-]{36})?\.jsonl$/i.exec(
    path.basename(file)
  )?.[1]

function readPart(fd: number, start: number, length: number) {
  const bytes = Buffer.alloc(length)
  return bytes.subarray(0, fs.readSync(fd, bytes, 0, length, start))
}

function codexIndex(home: string) {
  const names = new Map<string, string>()
  const file = path.join(home, 'session_index.jsonl')
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile()) return names
    const fd = fs.openSync(file, 'r')
    try {
      const n = Math.min(stat.size, 3 * MiB)
      for (const line of readPart(fd, stat.size - n, n)
        .toString()
        .split('\n')) {
        try {
          const row = JSON.parse(line)
          if (typeof row.id === 'string' && typeof row.thread_name === 'string')
            names.set(row.id, row.thread_name.trim().slice(0, 70))
        } catch {}
      }
    } finally {
      fs.closeSync(fd)
    }
  } catch {}
  return names
}

function accountId(home: string) {
  try {
    const file = path.join(home, 'auth.json')
    const stat = fs.lstatSync(file)
    if (stat.isFile() && stat.size < MiB) {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'))?.tokens?.account_id
      if (typeof value === 'string') return value
    }
  } catch {}
}

export function readHistory(
  engine: Engine,
  folder?: string,
  key?: string,
  root?: string,
  account = 'default',
  offset = 0,
  projectBatch?: { skip: Set<string>; only?: Set<string> },
  identityOnly = false
) {
  const result: History = { rows: [] }
  if (projectBatch) {
    if (!folder || key || engine === 'OpenCode') throw Error('请选择要同步的项目')
    result.batch = []
  }
  let remaining = 2 * MiB
  function add(
    id: string,
    dir: string,
    title: string,
    time: number,
    pairs: Turn[],
    resumable: boolean,
    truncated = false
  ) {
    if (
      !pairs.length ||
      !id ||
      typeof dir !== 'string' ||
      (folder && directoryKey(folder) !== directoryKey(dir))
    )
      return
    resumable = resumable && path.isAbsolute(dir) && !dir.includes('\0')
    if (projectBatch && !resumable) return
    const tag = keyOf(engine, id, account)
    if ((key && key !== tag) || result.rows.some((x) => x.key === tag)) return
    result.rows.push({
      key: tag,
      folder: dir,
      title: (title || pairs[0].q).replace(/\s+/g, ' ').trim().slice(0, 70),
      count: pairs.length,
      at: millis(time),
      truncated: truncated || undefined,
      resumable,
    })
    if (key === tag || result.batch) {
      // Missing timestamps fall back to the file mtime. Keep message IDs
      // distinct even when many turns share the same (fractional) mtime.
      let next = Number.MAX_SAFE_INTEGER
      for (let i = pairs.length - 1; i >= 0; i--) {
        const turn = pairs[i]
        turn.at = Math.min(millis(turn.at) || millis(time), next - 1)
        next = turn.at
      }
      if (result.batch) {
        result.batch.push({ key: tag, nativeId: id, pairs })
        for (const turn of pairs)
          remaining -= turn.q.length + turn.a.length + (turn.updates?.join('').length || 0)
      } else {
        result.pairs = pairs
        if (resumable) result.nativeId = id
      }
    }
  }
  const home = os.homedir()
  if (engine === 'OpenCode') {
    const file =
      process.env.OPENCODE_DB ||
      path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode', 'opencode.db')
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) return result
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const messages = db.prepare(
        "SELECT * FROM (SELECT json_extract(m.data,'$.role') role,json_extract(p.data,'$.text') body,m.time_created stamp,p.time_created partstamp FROM message m JOIN part p ON m.id=p.message_id WHERE m.session_id=? AND json_extract(p.data,'$.type')='text' AND coalesce(json_extract(p.data,'$.synthetic'),0)=0 ORDER BY stamp DESC,partstamp DESC" +
          (key ? '' : ' LIMIT 600') +
          ') ORDER BY stamp,partstamp'
      )
      // Page the source, not only the matches. A project with older records
      // may have no entries on the first page. Keyed lookups must find them too.
      const sessions = 'SELECT id,title,directory,time_updated FROM session ORDER BY time_updated DESC,id'
      const index = key
        ? db.prepare(sessions).iterate()
        : db.prepare(sessions + ' LIMIT 201 OFFSET ?').all(offset)
      let scanned = 0
      for (const s of index) {
        if (!key && scanned++ === 200) {
          result.next = offset + 200
          break
        }
        if (key && keyOf(engine, String(s.id)) !== key) continue
        if (folder && directoryKey(folder) !== directoryKey(String(s.directory))) continue
        const native = /^ses_[a-zA-Z0-9_-]{5,96}$/.test(String(s.id))
        if (key && identityOnly) {
          if (native && path.isAbsolute(String(s.directory))) result.nativeId = String(s.id)
          break
        }
        const pairs: Turn[] = []
        let parts = 0
        for (const m of messages.iterate(s.id)) {
          append(pairs, String(m.role), String(m.body || ''), Number(m.stamp))
          parts++
        }
        add(
          String(s.id),
          String(s.directory),
          String(s.title || ''),
          Number(s.time_updated),
          pairs,
          native,
          !key && parts === 600
        )
        if (key && result.pairs) break
      }
    } finally {
      db.close()
    }
  } else {
    const codex = engine === 'Codex'
    const storage =
      root ||
      (codex
        ? process.env.CODEX_HOME || path.join(home, '.codex')
        : process.env.DSH_HOME || path.join(home, '.dsh'))
    const names = codex ? codexIndex(storage) : undefined
    const owner = codex ? accountId(storage) : undefined
    const files: { file: string; time: number; size: number }[] = []
    // Page actual logs below. Counting directory entries here silently drops
    // older projects before they can be reached by a page or a keyed lookup.
    function walk(dir: string, depth: number) {
      if (depth > 5 || !fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        if (f.isDirectory()) walk(path.join(dir, f.name), depth + 1)
        else if (f.isFile() && /\.jsonl(?:\.zstd)?$/i.test(f.name)) {
          const file = path.join(dir, f.name)
          // On a targeted import avoid re-reading hundreds of unrelated transcripts.
          const hint = codex
            ? codexFilename(file)
            : f.name === 'session.v4.jsonl.zstd' && validHarnessId(path.basename(dir))
              ? path.basename(dir)
              : ''
          if (projectBatch && (!hint || projectBatch.skip.has(keyOf(engine, hint, account)))) continue
          if (projectBatch?.only && (!hint || !projectBatch.only.has(keyOf(engine, hint, account)))) continue
          if (key && hint && keyOf(engine, hint, account) !== key) continue
          const info = fs.lstatSync(file, { throwIfNoEntry: false })
          if (info?.isFile()) files.push({ file, time: info.mtimeMs, size: info.size })
        }
      }
    }
    walk(path.join(storage, 'sessions'), 0)
    let budget = 224 * MiB
    files.sort((a, b) => b.time - a.time || a.file.localeCompare(b.file))
    for (let i = key ? 0 : offset; i < files.length; i++) {
      if (result.rows.length >= 200 || remaining <= 0 || budget <= 0 || (!key && i - offset >= 800)) {
        if (!key) result.next = i
        break
      }
      const { file, time, size } = files[i]
      const compressed = file.endsWith('.zstd')
      const full = !!key || !!projectBatch
      // The page budget controls how many sources one worker handles, never
      // how much of a selected session it reads. Always finish the first file.
      if (!key && i > offset && Math.min(size, full ? size : MiB) > budget) {
        result.next = i
        break
      }
      try {
        const fd = fs.openSync(file, 'r')
        try {
          // Inspect metadata before reading the rest of this source.
          const input = readRecords(fd, size, compressed)
          const row = input.next().value
          if (row?.type !== (codex ? 'session_meta' : 'session')) continue
          const meta = row.payload || row
          const dir = meta.cwd,
            id = meta.id
          if (
            typeof id !== 'string' ||
            !id ||
            typeof dir !== 'string' ||
            (folder && directoryKey(folder) !== directoryKey(dir)) ||
            (key && keyOf(engine, id, account) !== key)
          )
            continue
          if (
            codex &&
            meta.account_scoped &&
            meta.creator_account_id &&
            owner &&
            owner !== meta.creator_account_id
          )
            continue
          if (codex ? meta.source?.subagent : meta.delegationDepth > 0) continue
          const native = codex
            ? codexFilename(file) === id
            : validHarnessId(id) &&
              path.basename(path.dirname(file)) === id &&
              path.basename(file) === 'session.v4.jsonl.zstd'
          if (projectBatch && !native) continue
          if (key && identityOnly) {
            if (native && path.isAbsolute(dir) && !dir.includes('\0')) result.nativeId = id
            break
          }
          const { title, pairs, truncated } = transcript(input, codex, time, !full && size > MiB)
          budget -= full ? size : Math.min(size, MiB)
          add(id, dir, title || names?.get(id) || '', time, pairs, native, truncated)
          if (key && result.pairs) break
        } finally {
          fs.closeSync(fd)
        }
      } catch (err) {
        if (err instanceof HistoryLimit || projectBatch) result.incomplete = true
      }
    }
  }
  result.rows.sort((a, b) => b.at - a.at)
  return result
}
