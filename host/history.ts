import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import * as zlib from 'node:zlib'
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
    }, 30000)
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

// A live rollout can contain a partial last line, tool dumps or multi-MB images.
// A preview only needs messages. Never read an entire unbounded rollout into RAM.
function* records(text: string) {
  for (const line of text.split('\n')) {
    if (!line.trim() || line.length > 4 * MiB) continue
    try {
      const v = JSON.parse(line)
      if (typeof v?.type === 'string') yield v
    } catch {
      // A torn write should not hide earlier completed turns.
    }
  }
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
  projectBatch?: { skip: Set<string> }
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
      const recent = pairs.slice(-200)
      // Missing timestamps fall back to the file mtime. Keep message IDs
      // distinct even when many turns share the same (fractional) mtime.
      let next = Number.MAX_SAFE_INTEGER
      for (let i = recent.length - 1; i >= 0; i--) {
        const turn = recent[i]
        turn.at = Math.min(millis(turn.at) || millis(time), next - 1)
        next = turn.at
      }
      if (result.batch) {
        result.batch.push({ key: tag, nativeId: id, pairs: recent })
        for (const turn of recent) remaining -= turn.q.length + turn.a.length
      } else {
        result.pairs = recent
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
        "SELECT * FROM (SELECT json_extract(m.data,'$.role') role,substr(json_extract(p.data,'$.text'),1,30000) body,m.time_created stamp,p.time_created partstamp FROM message m JOIN part p ON m.id=p.message_id WHERE m.session_id=? AND json_extract(p.data,'$.type')='text' AND coalesce(json_extract(p.data,'$.synthetic'),0)=0 ORDER BY stamp DESC,partstamp DESC LIMIT 600) ORDER BY stamp,partstamp"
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
        const pairs: Turn[] = []
        const parts = messages.all(s.id)
        for (const m of parts) append(pairs, String(m.role), String(m.body || ''), Number(m.stamp))
        add(
          String(s.id),
          String(s.directory),
          String(s.title || ''),
          Number(s.time_updated),
          pairs,
          /^ses_[a-zA-Z0-9_-]{5,96}$/.test(String(s.id)),
          parts.length === 600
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
      const max = compressed ? 32 * MiB : key || projectBatch ? 24 * MiB : MiB
      if (compressed && size > max) continue
      if (Math.min(size, max) > budget) {
        if (!key) result.next = i
        break
      }
      const truncated = size > max
      const headBytes = truncated ? Math.min(max / 2, MiB) : size
      const tailBytes = truncated ? max - headBytes : 0
      try {
        const fd = fs.openSync(file, 'r')
        try {
          // Inspect only the metadata of unrelated Codex logs. Large session_meta
          // records fall through to the normal bounded reader.
          if (projectBatch && codex && !compressed && headBytes > 65536) {
            const prefix = readPart(fd, 0, 65536)
            const end = prefix.indexOf(10)
            if (end >= 0) {
              const dir = JSON.parse(prefix.subarray(0, end).toString()).payload?.cwd
              if (typeof dir === 'string' && directoryKey(dir) !== directoryKey(folder!)) {
                budget -= prefix.length
                continue
              }
            }
          }
          const head = readPart(fd, 0, headBytes)
          budget -= head.length
          const read = chunks(head, compressed)
          const first = read.next().value
          if (!first) continue
          const row = JSON.parse(first.split('\n', 1)[0])
          if (row.type !== (codex ? 'session_meta' : 'session')) continue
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
          let title = names?.get(id) || ''
          const pairs: Turn[] = []
          function collect(text: string, turns: Turn[]) {
            for (const event of records(text)) {
              if (codex && event.type === 'response_item' && event.payload?.type === 'message') {
                const m = event.payload
                if (m.phase !== 'commentary')
                  append(turns, m.role, plain(m.content), Date.parse(event.timestamp) || time)
              }
              if (!codex && ['user/message', 'assistant/message'].includes(event.type)) {
                const m = event.data?.message || event.data
                if (event.type === 'user/message' && m?.source?.kind && m.source.kind !== 'user') continue
                append(
                  turns,
                  m?.role || (event.type === 'user/message' ? 'user' : 'assistant'),
                  plain(m?.content),
                  Number(event.time) || time
                )
              }
              if (event.type === 'session/title' && typeof event.data?.title === 'string')
                title = event.data.title
            }
          }
          collect(first, pairs)
          for (const text of read) collect(text, pairs)
          if (tailBytes) {
            const tail: Turn[] = []
            budget -= tailBytes
            const bytes = readPart(fd, size - tailBytes, tailBytes)
            collect(bytes.subarray(bytes.indexOf(10) + 1).toString(), tail)
            if (tail.length) {
              title ||= pairs[0]?.q || ''
              pairs.splice(0, pairs.length, ...tail)
            }
          }
          if (!pairs.length && codex && truncated) {
            // A first question with an embedded image can exceed the preview.
            const extra = Math.min(size, 8 * MiB, budget)
            if (extra > headBytes) {
              collect(readPart(fd, 0, extra).toString(), pairs)
              budget -= extra
            }
          }
          add(id, dir, title, time, pairs, native, truncated)
          if (key && result.pairs) break
        } finally {
          fs.closeSync(fd)
        }
      } catch {
        continue
      }
    }
  }
  result.rows.sort((a, b) => b.at - a.at)
  return result
}
function plain(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((p) => ['text', 'input_text', 'output_text'].includes(p?.type) && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
}
function append(pairs: Turn[], role: string, text: string, at: number) {
  if (
    !text.trim() ||
    /^\s*(?:<environment_context>|<permissions instructions>|# AGENTS\.md instructions|<turn_aborted>)/.test(
      text
    )
  )
    return
  const last = pairs.at(-1)
  if (role === 'user') pairs.push({ q: text.slice(0, 4000), a: '', at, status: 'done', inherited: true })
  else if (role === 'assistant' && last) last.a = (last.a + '\n' + text).trim().slice(0, 30000)
}
function* chunks(bytes: Buffer, compressed: boolean) {
  if (!compressed) {
    yield bytes.toString()
    return
  }
  const magic = Buffer.from([40, 181, 47, 253])
  let budget = 32000000
  for (let i = 0; i < bytes.length;) {
    const j = bytes.indexOf(magic, i + 4)
    const next = j < 0 ? bytes.length : j
    const frame = zlib.zstdDecompressSync(bytes.subarray(i, next), { maxOutputLength: budget })
    budget -= frame.length
    yield frame.toString()
    if (!budget) break
    i = next
  }
}
