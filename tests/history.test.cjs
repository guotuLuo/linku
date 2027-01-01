require('./isolated-homes.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { randomUUID } = require('node:crypto')
const { zstdCompressSync } = require('node:zlib')
const { keyOf, scanHistory } = require('../build/host/history')
const { reconcileHistory } = require('../build/host/reconcile')

const line = (row) => JSON.stringify(row) + '\n'
const msg = (role, content, phase) =>
  line({ type: 'response_item', payload: { type: 'message', role, content, phase } })
const event = (type, fields) => line({ type: 'event_msg', payload: { type, ...fields } })
function fixture(t, engine = 'Codex') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'linku-rollout-'))
  t.after(() => fs.promises.rm(home, { recursive: true, force: true, maxRetries: 3 }))
  const id = randomUUID(),
    cwd = path.join(home, '中文项目')
  const dir = path.join(home, 'sessions', engine === 'Codex' ? '2026' : id)
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(cwd)
  const file = path.join(dir, engine === 'Codex' ? 'rollout-test-' + id + '.jsonl' : 'session.v4.jsonl.zstd')
  const meta = line({ type: 'session_meta', payload: { cwd, id } })
  const key = keyOf(engine, id)
  const read = () => scanHistory(engine, cwd, key, home)
  return { home, file, id, cwd, meta, key, read }
}

test('native transcript keeps the middle of a huge live rollout, long turns, split Unicode and more than 200 questions', async (t) => {
  const { home, file, id, cwd, meta, key, read } = fixture(t)
  const first = '开始🙂'.repeat(1800),
    body = '长回答汉字🚀'.repeat(9000)
  const block = line({
    type: 'response_item',
    payload: { type: 'function_call_output', output: 'x'.repeat(5 * 1024 * 1024) },
  })
  fs.writeFileSync(file, meta + msg('user', first) + msg('assistant', body) + block.repeat(3))
  let text = ''
  for (let i = 0; i < 310; i++) text += msg('user', '问题' + i) + msg('assistant', '结果' + i)
  fs.appendFileSync(file, text + block.repeat(3))
  // Force one UTF8 character across a block boundary.
  const fill =
    256 * 1024 -
    ((fs.statSync(file).size +
      Buffer.byteLength(msg('user', '').split('"content":"')[0] + '"content":"') +
      1) %
      (256 * 1024))
  fs.appendFileSync(
    file,
    msg('user', 'a'.repeat(fill) + '😊') + msg('assistant', '结尾') + '{"type":"unfinished"'
  )
  const list = await scanHistory('Codex', cwd, undefined, home)
  assert.equal(list.rows[0].truncated, true)
  const batch = await scanHistory('Codex', cwd, undefined, home, 'default', 0, { skip: new Set() })
  const full = await read()
  assert.equal(full.nativeId, id)
  assert.equal(full.rows[0].count, 312)
  assert.equal(full.pairs[0].q, first)
  assert.equal(full.pairs[0].a, body)
  assert.equal(full.pairs[150].a, '结果149')
  assert.equal(full.pairs.at(-1).q, 'a'.repeat(fill) + '😊')
  assert.equal(full.pairs.at(-1).a, '结尾')
  assert.deepEqual(full.pairs, batch.batch[0].pairs)
  assert.ok(full.pairs.every((v, i, all) => i === 0 || v.at > all[i - 1].at))
  const check = await scanHistory('Codex', cwd, key, home, 'default', 0, undefined, true)
  assert.equal(check.nativeId, id)
  assert.equal(check.pairs, undefined)
  const other = await scanHistory('Codex', home, key, home, 'default', 0, undefined, true)
  assert.equal(other.nativeId, undefined)
})

test('Codex message and event variants coalesce without losing repeated user prompts, steering or final fallbacks', async (t) => {
  const { file, meta, read } = fixture(t)
  fs.writeFileSync(
    file,
    meta +
      event('task_started', { turn_id: 'original' }) +
      msg('developer', 'hidden') +
      msg('user', '<environment_context>not a message') +
      msg('user', 'same') +
      event('user_message', { message: 'same' }) +
      msg('assistant', 'checking', 'commentary') +
      event('agent_message', { phase: 'commentary', message: 'checking' }) +
      event('user_message', { message: 'same' }) +
      msg('user', 'same') +
      event('agent_message', { message: 'final' }) +
      msg('assistant', 'final', 'final_answer') +
      event('task_complete', { last_agent_message: 'final' }) +
      event('task_started', { turn_id: 'another' }) +
      event('user_message', { message: 'only event' }) +
      event('task_complete', { last_agent_message: 'fallback' }) +
      event('task_started', { turn_id: 'third' }) +
      msg('user', [{ type: 'input_image', image_url: 'data:image/png;base64,AAAA' }]) +
      msg('assistant', 'image reply') +
      msg('user', 'interrupted') +
      event('turn_aborted', {})
  )
  const { pairs } = await read()
  assert.deepEqual(
    pairs.map((p) => [p.q, p.a]),
    [
      ['same', ''],
      ['same', 'final'],
      ['only event', 'fallback'],
      ['', 'image reply'],
      ['interrupted', ''],
    ]
  )
  assert.deepEqual(pairs[0].updates, ['checking'])
  assert.notEqual(pairs[0].sourceTurn, pairs[1].sourceTurn)
  assert.equal(pairs[3].imageCount, 1)
  assert.doesNotMatch(JSON.stringify(pairs), /hidden|base64|not a message/)
})

test('DSH scans separate frames, split JSON/UTF8, runtime context, >32 MiB decoded and torn final frame', async (t) => {
  const { file, cwd, id, read } = fixture(t, 'DSH')
  const frame = (value) => zstdCompressSync(Buffer.from(value))
  const say = (type, content, kind = 'user') =>
    line({ type: type + '/message', data: { message: { role: type, content, source: { kind } } } })
  fs.writeFileSync(file, frame(line({ type: 'session', cwd, id })))
  const unicode = Buffer.from(say('user', '问题🙂一'))
  const mid = unicode.indexOf(Buffer.from('🙂')) + 1
  const tool = frame(line({ type: 'tool/result', data: 'x'.repeat(1024 * 1024) }))
  fs.appendFileSync(
    file,
    Buffer.concat([
      frame(unicode.subarray(0, mid)),
      frame(unicode.subarray(mid)),
      frame(say('user', 'internal', 'runtime-context')),
      frame(say('assistant', '一')),
      ...Array(35).fill(tool),
      frame(say('user', '二') + say('assistant', '答二')),
      frame(say('user', 'tail')).subarray(0, 8),
    ])
  )
  const { pairs, nativeId } = await read()
  assert.equal(nativeId, id)
  assert.deepEqual(
    pairs.map((p) => [p.q, p.a]),
    [
      ['问题🙂一', '一'],
      ['二', '答二'],
    ]
  )
})

test('repair handles old head/tail gaps, edits and identical questions without replacing a local response', () => {
  const remote = (q, a, at) => ({ q, a, at, status: 'done', inherited: true })
  const a = 'x'.repeat(31000),
    q = 'y'.repeat(5000)
  const turns = [
    remote('same', 'r', 1),
    remote(q, a, 2),
    remote('same', 'r', 3),
    remote('same', 'new', 4),
    remote('notes local', 'local answer', 5),
    remote('later', 'external', 6),
  ]
  const own = {
    q: 'local',
    a: 'local answer',
    status: 'done',
    at: 5,
    review: { id: 'review' },
    model: 'mine',
  }
  const failure = { q: 'failed', a: 'failure', at: 3.5, status: 'error' }
  for (const prior of [
    [remote(q.slice(0, 4000), a.slice(0, 30000), 2), turns[2], failure, remote('same', '', 4), own],
    [turns[2], failure, turns[3], own],
  ]) {
    const thread = { nativeImport: true, pairs: prior }
    const { pairs, positions } = reconcileHistory(thread, turns)
    assert.equal(pairs.length, 7)
    assert.equal(pairs[1].a, a)
    assert.equal(pairs[1].q, q)
    assert.equal(pairs[4].a, 'new')
    assert.equal(pairs[positions[prior.indexOf(failure)]], failure)
    assert.equal(pairs[5], own)
    assert.equal(pairs[6].a, 'external')
    const again = reconcileHistory({ ...thread, pairs }, turns)
    assert.deepEqual(again.pairs, pairs)
    assert.equal(again.added + again.updated, 0)
    assert.equal(reconcileHistory(thread, [remote('unrelated', 'answer', 77)]), undefined)
  }
})
