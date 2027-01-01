import fs from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import type { Turn } from '../shared/contracts'

// The size of a rollout is mostly tool output. Read a stable prefix of the
// open file in one pass, keeping only a single record and visible messages.
const MiB = 1024 * 1024
const block = 256 * 1024
const magic = Buffer.from([40, 181, 47, 253])
const maxFrame = 64 * MiB
export class HistoryLimit extends Error {}

function* blocks(fd: number, size: number) {
  for (let at = 0; at < size;) {
    const data = Buffer.allocUnsafe(Math.min(block, size - at))
    const n = fs.readSync(fd, data, 0, data.length, at)
    if (!n) break
    yield data.subarray(0, n)
    at += n
  }
}

// DSH appends independent Zstandard frames. A magic sequence can straddle
// two reads, or appear inside a frame. Only consume a successfully decoded
// candidate. A final frame still being written is left for the next sync.
function* frames(input: Generator<Buffer>) {
  let carry: Buffer = Buffer.alloc(0)
  let search = magic.length
  for (const data of input) {
    const bytes: Buffer = carry.length ? Buffer.concat([carry, data]) : data
    let start = 0
    for (;;) {
      const next = bytes.indexOf(magic, search)
      if (next < 0) break
      if (next - start > maxFrame) throw new HistoryLimit('压缩记录过大')
      try {
        yield zstdDecompressSync(bytes.subarray(start, next), { maxOutputLength: maxFrame })
        start = next
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE')
          throw new HistoryLimit('压缩记录过大')
      }
      search = next + magic.length
    }
    carry = bytes.subarray(start)
    if (carry.length > maxFrame) throw new HistoryLimit('压缩记录过大')
    search = Math.max(magic.length, carry.length - magic.length + 1)
  }
  if (carry.length) {
    try {
      yield zstdDecompressSync(carry, { maxOutputLength: maxFrame })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new HistoryLimit('压缩记录过大')
    }
  }
}

function record(line: Buffer) {
  if (!line.length) return
  // Omit very large tool responses before decoding them as JS strings.
  if (line.length > 65536) {
    const head = line.subarray(0, 512).toString('utf8')
    if (
      /"type"\s*:\s*"response_item"\s*,\s*"payload"\s*:\s*\{\s*"type"\s*:\s*"(?:function_call_output|custom_tool_call_output|reasoning)"/.test(
        head
      )
    )
      return
  }
  try {
    const row = JSON.parse(line.toString('utf8'))
    if (typeof row?.type === 'string') return row
  } catch {
    // In particular, skip a torn JSON record at the end of an active session.
  }
}

export function* readRecords(fd: number, size: number, compressed: boolean) {
  const source = blocks(fd, size)
  const parts: Buffer[] = []
  let bytes = 0
  for (const chunk of compressed ? frames(source) : source) {
    let from = 0
    for (;;) {
      const end = chunk.indexOf(10, from)
      if (end < 0) break
      const part = chunk.subarray(from, end)
      const item = record(parts.length ? Buffer.concat([...parts, part]) : part)
      parts.length = bytes = 0
      if (item) yield item
      from = end + 1
    }
    if (from < chunk.length) {
      parts.push(chunk.subarray(from))
      bytes += chunk.length - from
      if (bytes > maxFrame) {
        const head = parts
          .slice(0, 2)
          .map((b) => b.subarray(0, 512).toString())
          .join('')
        if (
          !/"type"\s*:\s*"(?:function_call_output|custom_tool_call_output|reasoning|tool\/result)"/.test(head)
        )
          throw new HistoryLimit('单条记录过大')
        parts.splice(1) // Ignore the rest of an oversized tool result.
      }
    }
  }
  if (parts.length) {
    const last = record(Buffer.concat(parts))
    if (last) yield last
  }
}

function plain(content: unknown) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((p) => ['text', 'input_text', 'output_text'].includes(p?.type) && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
}

export function append(pairs: Turn[], role: string, text: string, at: number, images = 0) {
  if (
    (!text.trim() && !images) ||
    (role === 'user' &&
      /^\s*(?:<environment_context>|<permissions instructions>|# AGENTS\.md instructions|<turn_aborted>)/.test(
        text
      ))
  )
    return
  const last = pairs.at(-1)
  if (role === 'user') {
    const turn: Turn = { q: text, a: '', at, status: 'done', inherited: true }
    if (images) turn.imageCount = images
    pairs.push(turn)
  } else if (role === 'assistant' && last && text.trim()) {
    last.a = last.a ? last.a + '\n' + text : text
  }
}

// A session may contain both the public event and the corresponding
// response_item. Only coalesce the two representations of the same message,
// never consecutive identical questions or separate messages in one task.
export function transcript(input: Generator<any>, codex: boolean, modified: number, preview = false) {
  const pairs: Turn[] = []
  let title = '',
    task = '',
    index = 0,
    size = 0
  let last: { role: string; text: string; event: boolean } | undefined
  let open = false
  let truncated = false
  for (const row of input) {
    if (row.type === 'session/title' && typeof row.data?.title === 'string') title = row.data.title
    const event = row.type === 'event_msg'
    const m = codex ? row.payload : row.data?.message || row.data
    if (!m) continue
    const at = (codex ? Date.parse(row.timestamp) : Number(row.time)) || modified
    let text = '',
      role = '',
      images = 0,
      progress = false
    if (codex && event) {
      if (m.type === 'task_started') {
        task = typeof m.turn_id === 'string' ? m.turn_id : ''
        index = 0
        last = undefined
        open = false
        continue
      }
      if (m.type === 'task_complete' || m.type === 'turn_aborted') {
        if (
          open &&
          !pairs.at(-1)?.a &&
          m.type === 'task_complete' &&
          typeof m.last_agent_message === 'string'
        )
          append(pairs, 'assistant', m.last_agent_message, at)
        open = false
        last = undefined
        continue
      }
      if (m.type !== 'user_message' && m.type !== 'agent_message') continue
      role = m.type === 'user_message' ? 'user' : 'assistant'
      text = plain(m.message)
      progress = m.phase === 'commentary'
      if (role === 'user' && Array.isArray(m.images)) images = m.images.length
    } else {
      if (codex) {
        if (row.type !== 'response_item' || m.type !== 'message') continue
        role = m.role
        progress = m.phase === 'commentary'
      } else {
        if (row.type !== 'user/message' && row.type !== 'assistant/message') continue
        if (row.type === 'user/message' && m.source?.kind && m.source.kind !== 'user') continue
        role = row.type === 'user/message' ? 'user' : 'assistant'
      }
      if (role !== 'assistant' && role !== 'user') continue
      text = plain(m.content)
      if (role === 'user' && Array.isArray(m.content))
        images = m.content.filter(
          (part: { type?: string }) => part?.type === 'input_image' || part?.type === 'image'
        ).length
    }
    if (codex && last?.event !== event && last?.role === role && last.text === text) {
      if (images && pairs.length) pairs[pairs.length - 1].imageCount = images
      last = undefined
      continue
    }
    last = { role, text, event }
    size += text.length
    if (size > 40 * MiB) throw new HistoryLimit('会话文字过大')
    if (progress) {
      const current = pairs.at(-1)
      if (open && current && text.trim()) (current.updates ||= []).push(text)
      continue
    }
    const count = pairs.length
    append(pairs, role, text, at, images)
    if (pairs.length > count) {
      open = true
      const source = codex ? task && task + '/' + index++ : m.id
      if (typeof source === 'string' && source.length && source.length <= 180)
        pairs[count].sourceTurn = source
    }
    // The chooser needs only a title. A keyed import or project sync always
    // uses a fresh, complete read regardless of how the list was populated.
    if (preview && pairs.length) {
      truncated = true
      break
    }
  }
  return { pairs, title, truncated }
}
