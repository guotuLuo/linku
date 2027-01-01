import { createHmac, randomBytes } from 'node:crypto'
import type { Activity, Thread } from '../shared/contracts'
import type { PhoneQueue } from '../shared/phone'
import type { StoredDevice } from './types'

type LiveJob = { progress: Activity; steer?: unknown; decide?: unknown; respondInput?: unknown }
const salt = randomBytes(32)

// A token for the displayed order and edit locks, independent of streamed output.
// Keep desktop drafts, attachment names, paths and unrelated entries off the wire.
export function phoneQueue(
  t: Thread,
  d: StoredDevice,
  job: LiveJob | undefined,
  writes: boolean
): PhoneQueue | undefined {
  const last = t.pairs.at(-1),
    rights = d.rights
  if (!last || !rights?.reply) return
  const all = t.queue || []
  const personal = !!(rights.personal && d.relay && d.user === 'owner')
  const editable = !!(
    writes &&
    rights.edit &&
    t.projectId &&
    rights.projects?.includes(t.projectId) &&
    !t.reviewOf
  )
  const canSteer = !!(
    job?.steer &&
    !job.decide &&
    !job.respondInput &&
    !job.progress.compacting &&
    last.status === 'busy' &&
    (!last.write || editable)
  )
  const key = createHmac('sha256', salt)
    .update(
      JSON.stringify([
        d.id,
        t.id,
        last.at,
        t.paused,
        all.map((i) => [i.id, i.text, i.write, i.edit?.id, i.attachments?.map((a) => a.id)]),
      ])
    )
    .digest('base64url')
  return {
    key,
    paused: t.paused,
    canSteer: canSteer || undefined,
    steerWrites: (canSteer && last.write) || undefined,
    full: all.length >= 12 || undefined,
    canAdd: !!((job || (all.length && t.paused)) && !job?.progress.compacting && all.length < 12),
    editing: all.some((i) => i.edit) || undefined,
    items: all
      .filter((i) => personal || i.mobile?.device === d.id)
      .map((i) => {
        const permitted = !i.write || editable
        const compatible =
          i.write === !!last.write && !!i.plan === !!last.plan && i.context === (last.context !== false)
        return {
          id: i.id,
          text: i.text,
          write: i.write,
          attachments: i.attachments?.length,
          editing: !!i.edit || undefined,
          editId: i.edit?.device === d.id ? i.edit.id : undefined,
          canEdit: (permitted && !i.edit && !i.waiting) || undefined,
          canSteer: (canSteer && compatible && !i.edit && !i.attachments?.length) || undefined,
          canResume: !!(t.paused && !job && !i.edit && permitted && i === all[0] && !i.waiting) || undefined,
        }
      }),
  }
}
