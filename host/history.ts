import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import * as zlib from 'node:zlib'
import type { Engine, NativeHistory, Turn } from '../shared/contracts'
import { codexHome } from './catalog'
import { directoryKey } from './native-project'

export const keyOf = (engine: Engine, id: string) =>
  crypto
    .createHash('sha256')
    .update(engine + '\n' + id)
    .digest('hex')
export function readHistory(engine: Engine, folder?: string, key?: string, root?: string) {
  const result: { rows: NativeHistory[]; pairs?: Turn[] } = { rows: [] }
  function add(id: string, dir: string, title: string, time: number, pairs: Turn[]) {
    if (
      !pairs.length ||
      !id ||
      typeof dir !== 'string' ||
      (folder && directoryKey(folder) !== directoryKey(dir))
    )
      return
    const tag = keyOf(engine, id)
    if (result.rows.some((x) => x.key === tag)) return
    result.rows.push({
      key: tag,
      folder: dir,
      title: (title || pairs[0].q).slice(0, 70),
      count: pairs.length,
      at: time,
    })
    if (key === tag) result.pairs = pairs.slice(-200)
  }
  const home = os.homedir()
  if (engine === 'OpenCode') {
    const file = path.join(
      process.env.OPENCODE_DB ||
        path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'opencode', 'opencode.db')
    )
    if (!fs.existsSync(file)) return result
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const messages = db.prepare(
        "SELECT json_extract(m.data,'$.role') role,json_extract(p.data,'$.text') body,m.time_created stamp FROM message m JOIN part p ON m.id=p.message_id WHERE m.session_id=? AND json_extract(p.data,'$.type')='text' AND coalesce(json_extract(p.data,'$.synthetic'),0)=0 ORDER BY m.time_created,p.time_created LIMIT 600"
      )
      for (const s of db
        .prepare('SELECT id,title,directory,time_updated FROM session ORDER BY time_updated DESC LIMIT 200')
        .all()) {
        if (folder && path.relative(folder, String(s.directory))) continue
        const pairs: Turn[] = []
        for (const m of messages.all(s.id))
          append(pairs, String(m.role), String(m.body || ''), Number(m.stamp))
        add(String(s.id), String(s.directory), String(s.title), Number(s.time_updated), pairs)
        if (key && result.pairs) break
      }
    } finally {
      db.close()
    }
  } else {
    const base = path.join(
      engine === 'Codex' ? root || codexHome() : process.env.DSH_HOME || path.join(home, '.dsh'),
      'sessions'
    )
    const files: { file: string; time: number; size: number }[] = []
    let remaining = 6000
    function walk(dir: string, depth: number) {
      if (depth > 5 || remaining <= 0 || !fs.existsSync(dir) || fs.lstatSync(dir).isSymbolicLink()) return
      for (const f of fs.readdirSync(dir, { withFileTypes: true }).reverse()) {
        if (--remaining < 0) break
        const file = path.join(dir, f.name)
        if (f.isDirectory()) walk(file, depth + 1)
        else if (f.isFile() && /\.jsonl(?:\.zstd)?$/i.test(f.name)) {
          const info = fs.statSync(file)
          if (info.size < 32 * 1024 * 1024) files.push({ file, time: info.mtimeMs, size: info.size })
        }
      }
    }
    walk(base, 0)
    let budget = 96 * 1024 * 1024
    for (const { file, time, size } of files.sort((a, b) => b.time - a.time).slice(0, 200)) {
      if (size > budget) continue
      budget -= size
      try {
        let dir = '',
          id = '',
          title = ''
        const pairs: Turn[] = []
        const input = fs.readFileSync(file)
        for (const chunk of chunks(input, file.endsWith('.zstd'))) {
          for (const line of chunk.split('\n')) {
            if (!line.trim()) continue
            const row = JSON.parse(line)
            if (row.type === 'session_meta' || row.type === 'session') {
              const meta = row.payload || row
              dir = meta.cwd
              id = meta.id
            }
            if (engine === 'Codex' && row.type === 'response_item' && row.payload?.type === 'message') {
              const m = row.payload
              if (m.phase !== 'commentary')
                append(pairs, m.role, plain(m.content), Date.parse(row.timestamp) || time)
            }
            if (engine === 'DSH' && ['user/message', 'assistant/message'].includes(row.type)) {
              const m = row.data?.message || row.data
              if (row.type === 'user/message' && m?.source?.kind && m.source.kind !== 'user') continue
              append(
                pairs,
                m?.role || (row.type === 'user/message' ? 'user' : 'assistant'),
                plain(m?.content),
                Number(row.time) || time
              )
            }
            if (row.type === 'session/title') title = row.data?.title || ''
          }
        }
        add(id, dir, title, time, pairs)
        if (key && result.pairs) break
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
