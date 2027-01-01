import webpush from 'web-push'
import fs from 'node:fs'
import path from 'node:path'
import type { StoredDevice } from './types'
import type { Thread, RemoteRights } from '../shared/contracts'
export const emptyRights: RemoteRights = { ids: [], reply: false, approve: false, stop: false }
export const personalRights = (): RemoteRights => ({
  personal: true,
  ids: [],
  projects: [],
  reply: true,
  start: true,
  models: true,
  approve: false,
  stop: false,
})
export const allowed = (d: StoredDevice, t: Thread) =>
  d.role === 'mobile' &&
  d.expires > Date.now() &&
  !t.archived &&
  ((d.relay === true && d.user === 'owner' && d.rights?.personal === true) ||
    (!t.privateLocal && !!d.rights?.ids.includes(t.id)))
export function subscription(obj: unknown) {
  const v = obj as Partial<webpush.PushSubscription> | null
  if (!v || typeof v.endpoint !== 'string' || v.endpoint.length > 3000 || !v.keys) return
  try {
    const uri = new URL(v.endpoint)
    if (
      uri.protocol !== 'https:' ||
      uri.username ||
      uri.password ||
      uri.port ||
      uri.hash ||
      !/^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/.test(
        uri.hostname
      )
    )
      return
    const { auth, p256dh } = v.keys
    if (
      typeof auth !== 'string' ||
      typeof p256dh !== 'string' ||
      !/^[a-zA-Z0-9_-]{22}={0,2}$/.test(auth) ||
      !/^[a-zA-Z0-9_-]{87}=?$/.test(p256dh)
    )
      return
    return { endpoint: uri.href, keys: { auth, p256dh } }
  } catch {
    return
  }
}
export function notifications(dir: string) {
  const file = path.join(dir, 'notification-key.json')
  function keys(): webpush.VapidKeys {
    if (!fs.existsSync(file))
      fs.writeFileSync(file, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600, flag: 'wx' })
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  }
  return {
    key: () => keys().publicKey,
    send(devices: StoredDevice[], type: 'approval' | 'complete' | 'error' | 'inbox') {
      for (const d of devices) {
        if (!d.push || !subscription(d.push) || d.expires <= Date.now()) continue
        try {
          void webpush
            .sendNotification(d.push, type, {
              TTL: 120,
              timeout: 5000,
              vapidDetails: { subject: 'mailto:notifications@bullbear.invalid', ...keys() },
            })
            .catch((e) => {
              if (e.statusCode === 410 || e.statusCode === 404) delete d.push
            })
        } catch {}
      }
    },
  }
}
