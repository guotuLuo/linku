import { randomUUID } from 'node:crypto'
import type { StoredDevice, Workspace } from './types'
import { phoneQueue } from './phone-queue'
import { allowed, emptyRights } from './mobile'
import type { Activity, Engine, Turn, Thread } from '../shared/contracts'
import type { PhoneView, PhoneRecord, PhoneTurn } from '../shared/phone'

// Stable for the displayed immutable turn only, even when imported turns share
// timestamps. A replaced turn invalidates a partially loaded reader.
const textKeys = new WeakMap<Turn, string>()
function textKey(turn: Turn) {
  let key = textKeys.get(turn)
  if (!key) {
    key = randomUUID()
    textKeys.set(turn, key)
  }
  return key
}
function prefix(value: string, length: number) {
  if (value.length <= length) return value
  const code = value.charCodeAt(length - 1)
  return value.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length)
}
export function phoneText(t: Thread, key: string, offset: number) {
  const p = t.pairs.find((turn) => textKeys.get(turn) === key)
  if (!p || p.status === 'busy' || offset < 0 || !Number.isSafeInteger(offset)) return
  const contents = [p.q, p.steers?.join('\n\n') || '', p.a]
  let start = 0
  const total = contents.reduce((n, c) => n + c.length, 0)
  for (const [index, value] of contents.entries()) {
    if (offset < start + value.length) {
      const text = prefix(value.slice(offset - start), 32768)
      const next = offset + text.length
      return { kind: ['question', 'steers', 'answer'][index], text, next: next < total ? next : undefined }
    }
    start += value.length
  }
}

export function phoneView(
  state: Workspace,
  phone: StoredDevice,
  jobs: Map<string, { progress: Activity; steer?: unknown; decide?: unknown; respondInput?: unknown }>,
  revision: string,
  engines: Engine[],
  approvals: boolean,
  writes: boolean,
  id?: string,
  before?: number,
  terminal = false,
  offset = 0,
  sync?: ReadonlyMap<string, 'scanning' | 'incomplete'>
): PhoneView {
  const rights = { ...(phone.rights || emptyRights) }
  if (!approvals) {
    rights.approve = false
    rights.answer = false
  }
  if (!writes) {
    rights.edit = false
    rights.upload = false
  }
  if (!terminal || !writes) rights.terminal = false
  const activeProjects = new Map(state.projects.filter((p) => !p.retired).map((p) => [p.id, p]))
  const projects = [...activeProjects.values()]
    .filter((p) => rights.personal || rights.projects?.includes(p.id))
    .map(({ id, name, git }) => {
      const tools = !!rights.projects?.includes(id)
      return {
        id,
        name,
        git: tools && rights.diff ? git : undefined,
        tools: tools ? undefined : false,
        syncStatus: rights.personal ? sync?.get(id) : undefined,
      }
    })
  const records: PhoneRecord[] = []
  let thread: PhoneView['thread']
  for (const t of state.threads) {
    const last = t.pairs.at(-1)
    if (!last || !allowed(phone, t)) continue
    const project = t.projectId ? activeProjects.get(t.projectId) : undefined
    if (t.projectId && !project) continue
    const job = jobs.get(t.id)?.progress,
      active = t.id === id
    records.push({
      id: t.id,
      title: t.title,
      project: project?.name,
      projectId:
        project && (rights.personal || rights.projects?.includes(project.id)) ? project.id : undefined,
      engine: t.engine,
      at: Math.trunc(last.at),
      model: last.actualModel || last.model || last.baseModel,
      status: last.status,
      phase: job?.phase,
      queue: t.queue?.length,
      changes: last.review?.count,
      editable: !!(rights.edit && project && rights.projects?.includes(project.id) && !t.reviewOf),
      tools: active ? last.tools?.slice(-12).map(({ label, status }) => ({ label, status })) : undefined,
      steps: active
        ? (job?.steps || last.steps)?.slice(0, 32).map((s) => ({ ...s, step: s.step.slice(0, 500) }))
        : undefined,
      needs:
        project && rights.approve && job?.approval
          ? 'approval'
          : rights.answer && job?.input
            ? 'input'
            : undefined,
      approval: active && project && rights.approve ? job?.approval : undefined,
      input: active && rights.answer ? job?.input : undefined,
    })
    if (!active || offset) continue
    // Return only the selected page. No paths, draft text, attachment bytes, native
    // session IDs, raw tool commands/output or configuration objects cross this boundary.
    const turns: PhoneTurn[] = []
    let i = t.pairs.length - 1,
      remaining = 100000
    // Older imports may share a fractional file mtime. Normalize on the
    // wire without rewriting the user's existing history or skipping a page.
    let next = Number.MAX_SAFE_INTEGER
    for (; i >= 0 && turns.length < 16; i--) {
      const p = t.pairs[i]
      const at = Math.min(Math.trunc(p.at), next - 1)
      next = at
      if (before !== undefined && at >= before) continue
      const text = (p === last && job?.partial) || p.a
      const q = prefix(p.q, 4000),
        a = prefix(text, 60000)
      const guides = p.steers?.join('\n\n') || '',
        steers = prefix(guides, 12000)
      const length = q.length + a.length + steers.length
      if (length > remaining) break
      remaining -= length
      const clipped = q.length !== p.q.length || a.length !== text.length || steers.length !== guides.length
      turns.unshift({
        q,
        a,
        at,
        status: p.status,
        changes: rights.diff ? p.review?.count : undefined,
        steers: steers || undefined,
        truncated: clipped || undefined,
        textKey: clipped && p.status !== 'busy' ? textKey(p) : undefined,
      })
    }
    thread = {
      id: t.id,
      turns,
      more: i >= 0,
      queue: before === undefined ? phoneQueue(t, phone, jobs.get(t.id), writes) : undefined,
    }
  }
  // Keep encrypted replies below the relay's 2 MiB frame ceiling even
  // after bulk imports. Swift joins whole pages before rendering or pruning drafts.
  const end = offset + 512
  records.sort((a, b) => b.at - a.at)
  const page = records.slice(offset, end)
  rights.ids = page.map((t) => t.id)
  rights.projects = projects.filter((p) => p.tools !== false).map((p) => p.id)
  return {
    revision,
    name: phone.name,
    expires: phone.expires,
    rights,
    canOrganize: rights.personal || undefined,
    canSyncProjects: (rights.personal && !!sync) || undefined,
    projects: projects.slice(offset, end),
    engines: rights.start ? engines : [],
    records: page,
    next: Math.max(records.length, projects.length) > end ? end : undefined,
    thread,
  }
}
