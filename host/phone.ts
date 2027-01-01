import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { personalRights } from './mobile'
import { phoneDirectory, type DirectoryAccess, type PersonalGrant } from './phone-directory'
import type { StoredDevice } from './types'
import {
  newPhoneKey,
  openPhone,
  phoneKey,
  sealPhone,
  uuid,
  type PhoneRequest,
  type PhoneResult,
  type PhoneResponse,
  type PhoneStatus,
} from '../shared/phone'

export interface Vault {
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}
type Config = { origin: string; token: string; enabled: boolean; grant?: PersonalGrant }
interface Options {
  dir: string
  vault: Vault
  changed: () => void
  device: (id: string) => StoredDevice | undefined
  accept: (device: StoredDevice) => void
  handle: (device: StoredDevice, body: PhoneRequest, check: () => void) => Promise<PhoneResult>
  disconnected?: () => void
  directory?: DirectoryAccess
}
function config(origin: unknown, token: unknown, enabled = true): Config {
  if (typeof origin !== 'string' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw Error('请检查中转地址和连接密钥')
  let u
  try {
    u = new URL(origin)
  } catch {
    throw Error('请填写 HTTPS 地址')
  }
  if (
    (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) ||
    u.pathname !== '/' ||
    u.hash ||
    u.search ||
    u.username ||
    u.password
  )
    throw Error('请输入独立的 HTTPS 地址')
  return { origin: u.origin, token, enabled }
}

// No listener, reverse proxy or desktop access token. The relay cannot pick an API,
// a filesystem path or a launcher. A device key authenticates one device only.
export function phoneLink({ dir, vault, changed, device, accept, handle, disconnected, directory }: Options) {
  const registry = phoneDirectory(directory, changed)
  const file = path.join(dir, 'phone.bin')
  const setup = path.join(dir, 'phone-setup.json')
  let settings: Config | undefined, socket: WebSocket | undefined
  let reconnect: ReturnType<typeof setTimeout> | undefined, tick: ReturnType<typeof setInterval> | undefined
  let phase: PhoneStatus['phase'] = 'off',
    attempts = 0,
    epoch = randomUUID()
  let wake: (() => void) | undefined
  let invite: { id: string; name: string; expires: number; key: string; personal: boolean } | undefined
  const used = new Map<string, number>()
  const status = (): PhoneStatus => ({
    phase,
    origin: settings?.origin ?? '',
    discovery:
      settings?.grant && settings.grant.owner === directory?.binding()
        ? registry.state() || 'paused'
        : undefined,
  })
  const update = (value: PhoneStatus['phase']) => {
    if (phase !== value) {
      phase = value
      if (phase === 'online' && settings?.grant) registry.start(settings.grant, settings.origin)
      else registry.stop()
      changed()
    }
  }
  function save(next: Config) {
    fs.writeFileSync(file + '.new', vault.encryptString(JSON.stringify(next)), { mode: 0o600, flush: true })
    fs.renameSync(file + '.new', file)
    settings = next
  }
  function cancel() {
    invite = undefined
  }
  function detach() {
    registry.stop()
    disconnected?.()
    epoch = randomUUID()
    used.clear()
    cancel()
    clearTimeout(reconnect)
    clearInterval(tick)
    wake = undefined
    const previous = socket
    socket = undefined
    if (previous && previous.readyState < 2) previous.close()
  }
  async function processBox(id: string, box: string, ws: WebSocket) {
    const pending = invite?.id === id ? invite : undefined
    const dev = pending ? undefined : device(id)
    const claim = !pending && !dev ? await registry.claim(id) : undefined
    const raw =
      pending?.key ||
      claim?.key ||
      (dev?.phoneKey && vault.decryptString(Buffer.from(dev.phoneKey, 'base64')))
    if (!raw) return
    const key = await phoneKey(raw)
    const data = (await openPhone(key, id, 'phone', box)) as PhoneRequest
    if (typeof data?.request !== 'string' || !uuid.test(data.request) || ws !== socket) return
    const response: PhoneResponse = { request: data.request, epoch, time: Date.now() }
    if (pending || claim) {
      if (
        (pending && (invite !== pending || pending.expires <= Date.now())) ||
        data.op !== 'pair' ||
        typeof data.key !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(data.key) ||
        data.key === raw
      )
        return
      // No await between consuming the invitation and persisting the new device.
      if (claim && !claim.consume()) return
      if (pending) cancel()
      accept({
        id,
        name: pending?.name || '我的 iPhone',
        ownerBinding: claim?.owner,
        role: 'mobile',
        user: 'owner',
        relay: true,
        hash: '',
        phoneKey: vault.encryptString(data.key).toString('base64'),
        expires: Date.now() + 7 * 86400000,
        rights:
          pending?.personal || claim
            ? personalRights()
            : { ids: [], reply: false, approve: false, stop: false },
      })
      response.id = id
    } else {
      if (!dev || device(id) !== dev) return
      const check = () => {
        if (socket !== ws || device(id) !== dev) throw Object.assign(Error('设备已断开'), { status: 403 })
      }
      try {
        const now = Date.now()
        if (data.op !== 'sync') {
          if (
            data.epoch !== epoch ||
            typeof data.time !== 'number' ||
            !Number.isSafeInteger(data.time) ||
            Math.abs(data.time - now) > 90000
          )
            throw Object.assign(Error('连接已更新，请刷新后再操作'), { status: 409 })
        }
        // Initial sync learns the clock and epoch. Deduplicate encrypted reads
        // too, but do not require an epoch before the first successful sync.
        for (const [key, expires] of used) if (expires < now) used.delete(key)
        const stamp = id + ':' + data.request
        if (used.has(stamp) || used.size >= 4096)
          throw Object.assign(Error('操作已处理，请刷新'), { status: 409 })
        used.set(stamp, data.op === 'sync' ? now + 90000 : data.time! + 90000)
        const payload = await handle(dev, data, check)
        if (data.op !== 'logout') check()
        Object.assign(response, payload)
      } catch (e) {
        const status = e instanceof Error && 'status' in e && typeof e.status === 'number' ? e.status : 500
        response.status = status
        response.error = status < 500 && e instanceof Error ? e.message : '电脑暂时无法处理请求'
      }
    }
    return sealPhone(key, id, 'desktop', response)
  }
  function connect() {
    if (!settings?.enabled || socket) return
    clearTimeout(reconnect)
    const { origin, token } = settings
    update('connecting')
    function retry(code?: number) {
      if (code === 4003) {
        update('refused')
        return
      }
      const occupied = code === 4009
      update(occupied ? 'occupied' : 'offline')
      const delay = occupied ? 30000 : Math.min(12000, 1000 * 2 ** Math.min(attempts++, 4))
      reconnect = setTimeout(connect, delay + Math.random() * 500)
      reconnect.unref()
    }
    let ws: WebSocket
    try {
      ws = new WebSocket(origin.replace(/^http/, 'ws') + '/v1/desktop')
    } catch {
      retry()
      return
    }
    socket = ws
    let alive = Date.now(),
      active = 0
    // A machine reboot can silently drop TCP. Waiting for the close handshake
    // here can stall forever. Retire the socket first so late events are inert.
    function retire(code?: number) {
      if (socket !== ws) return
      socket = undefined
      wake = undefined
      clearInterval(tick)
      disconnected?.()
      retry(code)
      if (ws.readyState < 2) ws.close()
    }
    function probe() {
      if (socket !== ws) return
      const age = Date.now() - alive
      if (age < 0 || age >= (phase === 'online' ? 21000 : 14000)) return retire()
      if (ws.readyState === 1 && phase === 'online') ws.send('{"ping":true}')
    }
    wake = probe
    tick = setInterval(probe, 7000)
    tick.unref()
    ws.onopen = () => {
      if (socket === ws) ws.send(JSON.stringify({ token }))
    }
    ws.onerror = () => retire()
    ws.onclose = ({ code }) => retire(code)
    ws.onmessage = async (event) => {
      if (socket !== ws || typeof event.data !== 'string' || event.data.length > 85000) return
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      if (msg?.ready === true) {
        attempts = 0
        alive = Date.now()
        update('online')
        return
      }
      if (msg?.pong === true) {
        alive = Date.now()
        return
      }
      if (
        phase !== 'online' ||
        active >= 24 ||
        typeof msg?.request !== 'string' ||
        !uuid.test(msg.request) ||
        typeof msg.id !== 'string' ||
        !uuid.test(msg.id) ||
        typeof msg.box !== 'string'
      )
        return
      active++
      let box
      try {
        box = await processBox(msg.id, msg.box, ws)
      } catch {
        /* Do not leak decrypt errors or device state. */
      } finally {
        active--
      }
      if (socket === ws && ws.readyState === 1) ws.send(JSON.stringify({ request: msg.request, box }))
    }
  }
  return {
    status,
    cancel,
    start() {
      try {
        if (fs.existsSync(file)) {
          const old = JSON.parse(vault.decryptString(fs.readFileSync(file)))
          settings = config(old.origin, old.token, old.enabled === true)
          if (
            typeof old.grant?.owner === 'string' &&
            old.grant.owner === directory?.binding() &&
            typeof old.grant.slot === 'string' &&
            uuid.test(old.grant.slot)
          )
            settings.grant = { owner: old.grant.owner, slot: old.grant.slot }
        } else if (fs.existsSync(setup)) {
          const info = fs.lstatSync(setup)
          if (!info.isFile() || info.size > 4096) throw Error()
          const options = JSON.parse(fs.readFileSync(setup, 'utf8'))
          save(config(options.origin, options.token, options.enabled === true))
          fs.unlinkSync(setup)
        }
        connect()
      } catch {
        update('refused')
      }
    },
    hide() {
      registry.stop()
      if (settings?.grant) {
        save({ ...settings, grant: undefined })
        changed()
      }
    },
    discover() {
      const owner = directory?.binding()
      if (!owner || !settings || phase !== 'online') throw Error('请先登录并连接中转服务')
      const grant = settings.grant?.owner === owner ? settings.grant : { owner, slot: randomUUID() }
      save({ ...settings, grant })
      registry.start(grant, settings.origin)
    },
    control(action: unknown, origin: unknown, token: unknown) {
      const next = action === 'configure' ? config(origin, token) : settings
      if (!next || !['configure', 'start', 'stop'].includes(String(action))) throw Error('请先配置中转服务')
      save({ ...next, enabled: action !== 'stop' })
      detach()
      attempts = 0
      if (action === 'stop') update('off')
      else connect()
      changed()
    },
    issue(name: string, personal = false) {
      if (!settings || phase !== 'online') throw Error('请先连接中转服务')
      const id = randomUUID(),
        expires = Date.now() + 300000,
        key = newPhoneKey()
      invite = { id, name, expires, key, personal }
      return { id, code: ['linku1', settings.origin, id, key].join('|'), expires }
    },
    resume() {
      if (!settings?.enabled || phase === 'refused') return
      if (wake) wake()
      else connect()
    },
    close: detach,
  }
}
