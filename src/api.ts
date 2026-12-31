import type { Action, Payload, Result } from '../shared/contracts'

const fragment = new URLSearchParams(location.hash.slice(1))
const key = fragment.get('key')
const pair = fragment.get('pair')
if (location.hash) history.replaceState(null, '', '/')
if (key) sessionStorage.setItem('host', key)
let token = pair ? '' : sessionStorage.getItem('host') || localStorage.getItem('device')

export async function api<K extends Action>(
  name: K,
  body: Payload<K>,
  preview = false,
  signal?: AbortSignal
): Promise<Result<K>> {
  const res = await fetch('/api/' + name, {
    method: 'POST',
    signal,
    keepalive: name === 'save-draft' || name === 'codex-views',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (token || ''),
      'X-Preview': preview ? 'support' : '',
    },
    body: JSON.stringify(body),
  })
  const result = await res.json()
  if (!res.ok) throw Object.assign(new Error(result.error), { status: res.status })
  return result
}
export function hasHost() {
  return Boolean(sessionStorage.getItem('host'))
}
export async function connect(code: string) {
  const result = await api('claim', { code })
  sessionStorage.removeItem('host')
  localStorage.setItem('device', result.token)
  token = result.token
}
export async function corporateLogin() {
  const result = await api('sso', {})
  sessionStorage.removeItem('host')
  localStorage.setItem('device', result.token)
  token = result.token
}
export async function boot() {
  if (pair) await connect(pair)
  if (!token) throw new Error('等待配对')
  if (!hasHost()) return api('state', {})
  const first = await api('watch', {})
  return { ...first.base!, epoch: first.epoch }
}
