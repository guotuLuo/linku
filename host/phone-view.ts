import type { StoredDevice, Workspace } from './types'
import { allowed, emptyRights } from './mobile'
import type { Activity, Engine } from '../shared/contracts'
import type { PhoneView, PhoneRecord, PhoneTurn } from '../shared/phone'

export function phoneView(
  state: Workspace,
  phone: StoredDevice,
  jobs: Map<string, { progress: Activity }>,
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
      const q = p.q.slice(0, 4000),
        a = text.slice(0, 60000)
      if (q.length + a.length > remaining) break
      remaining -= q.length + a.length
      turns.unshift({
        q,
        a,
        at,
        status: p.status,
        changes: rights.diff ? p.review?.count : undefined,
        truncated: q.length !== p.q.length || a.length !== text.length || undefined,
      })
    }
    thread = { id: t.id, turns, more: i >= 0 }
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
