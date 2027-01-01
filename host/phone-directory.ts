import { createECDH, hkdfSync, randomUUID } from 'node:crypto'
import type { PhoneStatus } from '../shared/phone'

export type PersonalGrant = { owner: string; slot: string }
export type Listing = PersonalGrant & {
  invitation: string
  relay: string
  desktopKey: string
}

export interface DirectoryAccess {
  binding(): string | undefined
  exchange(
    op: 'publish' | 'read' | 'remove',
    listing: Listing,
    signal?: AbortSignal
  ): Promise<string | undefined>
}

// A listing is opt-in, scoped to a verified account and used for one pairing.
// The service sees public keys and the relay address, never an invitation secret.
// The relay still accepts only authenticated packets on the existing channel.
export function phoneDirectory(access: DirectoryAccess | undefined, changed: () => void) {
  type Offer = {
    entry: Listing
    agreement: ReturnType<typeof createECDH>
    controller: AbortController
    expires: number
    reading: boolean
    last: number
  }
  let offer: Offer | undefined
  let phase: PhoneStatus['discovery']
  let timer: ReturnType<typeof setTimeout> | undefined
  function set(value: PhoneStatus['discovery']) {
    if (value !== phase) {
      phase = value
      changed()
    }
  }
  function stop(remove = true) {
    const old = offer
    offer = undefined
    clearTimeout(timer)
    old?.controller.abort()
    set(undefined)
    if (remove && old && access && old.entry.owner === access.binding()) {
      // The host invalidates the offer first, even when the DB is offline.
      void access.exchange('remove', old.entry, AbortSignal.timeout(1800)).catch(() => {})
    }
  }
  function live(item: Offer) {
    return item === offer && item.entry.owner === access?.binding()
  }
  function start(grant: PersonalGrant, relay: string) {
    if (!access || grant.owner !== access.binding()) return
    stop(false)
    const agreement = createECDH('prime256v1')
    const entry = {
      ...grant,
      relay,
      desktopKey: agreement.generateKeys().toString('base64url'),
      invitation: randomUUID(),
    }
    const current: Offer = {
      entry,
      agreement,
      expires: 0,
      controller: new AbortController(),
      reading: false,
      last: 0,
    }
    offer = current
    set('connecting')
    void publish(current)
  }
  async function publish(item: Offer) {
    if (!access || !live(item)) return
    try {
      await access.exchange('publish', item.entry, item.controller.signal)
      if (!live(item)) return
      item.expires = Date.now() + 14 * 60000
      set('ready')
      timer = setTimeout(() => {
        if (live(item)) start({ owner: item.entry.owner, slot: item.entry.slot }, item.entry.relay)
      }, 12 * 60000)
    } catch {
      if (!live(item)) return
      set('unavailable')
      timer = setTimeout(() => void publish(item), 90000)
    }
    timer?.unref()
  }
  async function claim(id: string) {
    const item = offer
    if (
      !item ||
      id !== item.entry.invitation ||
      !live(item) ||
      !access ||
      item.reading ||
      Date.now() >= item.expires ||
      Date.now() - item.last < 1500
    )
      return
    item.reading = true
    item.last = Date.now()
    try {
      const peer = await access.exchange('read', item.entry, item.controller.signal)
      if (!peer || !live(item) || !/^[A-Za-z0-9_-]{87}$/.test(peer) || peer === item.entry.desktopKey) return
      const remote = Buffer.from(peer, 'base64url')
      if (remote[0] !== 4) return
      const secret = item.agreement.computeSecret(remote)
      const key = Buffer.from(hkdfSync('sha256', secret, id, 'linku/1/account-pairing', 32)).toString(
        'base64url'
      )
      const { owner, slot, relay } = item.entry
      return {
        key,
        owner,
        consume() {
          if (!live(item) || Date.now() >= item.expires) return false
          start({ owner, slot }, relay)
          return true
        },
      }
    } finally {
      item.reading = false
    }
  }
  return { start, stop, claim, state: () => phase }
}
