// The HTTPS relay sees a random routing ID and an opaque AES-GCM box.
// Base64url without padding. Combined representation is nonce || ciphertext || tag,
// compatible with CryptoKit AES.GCM.SealedBox(combined:).
import type {
  Activity,
  ChangeSet,
  Effort,
  Engine,
  InputRequest,
  PlanStep,
  RemoteRights,
  ServiceTier,
  Turn,
} from './contracts'

export interface PhoneStatus {
  personalAvailable?: boolean
  discovery?: 'connecting' | 'ready' | 'unavailable' | 'paused'
  provider?: 'google' | 'apple'
  origin: string
  phase: 'off' | 'connecting' | 'online' | 'offline' | 'occupied' | 'refused'
}
export interface PhoneRecord {
  id: string
  title: string
  project?: string
  projectId?: string
  engine: Engine
  model?: string
  at: number
  status: Turn['status']
  phase?: Activity['phase']
  queue?: number
  changes?: number
  tools?: { label: string; status: string }[]
  steps?: PlanStep[]
  approval?: Activity['approval']
  input?: InputRequest
  editable?: boolean
  needs?: 'approval' | 'input'
}
export interface PhoneTurn {
  at: number
  q: string
  a: string
  status: Turn['status']
  changes?: number
  truncated?: boolean
  steers?: string
  textKey?: string
}
export interface PhoneQueue {
  key: string
  paused?: string
  full?: boolean
  editing?: boolean
  canSteer?: boolean
  steerWrites?: boolean
  canAdd?: boolean
  items: {
    id: string
    text: string
    write: boolean
    attachments?: number
    editing?: boolean
    editId?: string
    canEdit?: boolean
    canSteer?: boolean
    canResume?: boolean
  }[]
}
export interface PhoneView {
  provider?: 'google' | 'apple'
  signedIn?: boolean
  /** All metadata pages must belong to the same device grant and project/thread list. */
  pageKey?: string
  next?: number
  revision: string
  name: string
  expires: number
  rights: RemoteRights
  engines: Engine[]
  canOrganize?: boolean
  canSyncProjects?: boolean
  projects: {
    id: string
    name: string
    git?: boolean
    tools?: boolean
    syncStatus?: 'scanning' | 'incomplete'
  }[]
  records: PhoneRecord[]
  thread?: { id: string; turns: PhoneTurn[]; more: boolean; queue?: PhoneQueue }
}
export interface PhoneModels {
  sources?: { key: string; label: string }[]
  unavailable?: boolean
  options: {
    key: string
    label: string
    model: string
    base?: string
    efforts?: Effort[]
    fast?: boolean
    inherited?: Effort
    tier?: ServiceTier
  }[]
  current?: string
  effort?: Effort
  serviceTier?: ServiceTier
}
export interface PhoneLibrarySource {
  id: string
  label: string
  engine: Engine
}
export interface PhoneHistory {
  id: string
  engine: Engine
  title: string
  project?: string
  at: number
  count: number
  resumable: boolean
  addProject?: boolean
  threadId?: string
  copiedId?: string
  archived?: boolean
  truncated?: boolean
}
export interface PhoneResult {
  sources?: PhoneLibrarySource[]
  history?: PhoneHistory[]
  next?: number
  folders?: { id: string; name: string; projectId?: string; root?: boolean }[]
  login?: { ticket: string; url: string }
  turnText?: { kind: string; text: string; next?: number }
  view?: PhoneView
  id?: string
  models?: PhoneModels
  diff?: ChangeSet
  folder?: { entries: { name: string; folder: boolean }[]; truncated: boolean }
  file?: { size: number; revision: string; text?: string; truncated?: boolean; data?: string }
  offset?: number
  terminal?: { running: boolean; text?: string; revision: string }
}
export interface PhoneResponse extends PhoneResult {
  request: string
  epoch: string
  time: number
  error?: string
  status?: number
}
export interface PhoneRequest {
  request: string
  epoch?: string
  time?: number
  revision?: string
  op:
    | 'pair'
    | 'library'
    | 'importHistory'
    | 'projectFolders'
    | 'addProject'
    | 'moveProject'
    | 'syncProject'
    | 'signIn'
    | 'verifySignIn'
    | 'signOut'
    | 'sync'
    | 'send'
    | 'queue'
    | 'turnText'
    | 'decide'
    | 'answer'
    | 'stop'
    | 'logout'
    | 'models'
    | 'diff'
    | 'folder'
    | 'preview'
    | 'download'
    | 'upload'
    | 'terminal'
  queueAction?: 'add' | 'move' | 'begin-edit' | 'edit' | 'cancel-edit' | 'remove' | 'resume' | 'steer'
  queueKey?: string
  item?: string
  target?: string
  editId?: string
  mode?: 'resume' | 'copy'
  ticket?: string
  code?: string
  source?: string
  choice?: string
  effort?: Effort
  serviceTier?: ServiceTier
  scope?: 'turn' | 'session' | 'project'
  path?: string
  offset?: number
  total?: number
  data?: string
  transfer?: string
  action?: 'send' | 'read' | 'stop'
  command?: string
  key?: string
  id?: string
  at?: number
  before?: number
  question?: string
  engine?: Engine
  projectId?: string
  beforeId?: string
  edit?: boolean
  requestId?: string
  allow?: boolean
  answers?: string[]
}
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const encoder = new TextEncoder()
function encode(bytes: Uint8Array) {
  let str = ''
  for (let i = 0; i < bytes.length; i += 0x4000) str += String.fromCharCode(...bytes.subarray(i, i + 0x4000))
  return btoa(str).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function decode(str: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) throw Error('无效的连接数据')
  const raw = atob(str.replaceAll('-', '+').replaceAll('_', '/'))
  const result = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i)
  return result
}
export function newPhoneKey() {
  return encode(crypto.getRandomValues(new Uint8Array(32)))
}
export function phoneKey(value: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(value)) throw Error('无效的配对密钥')
  return crypto.subtle.importKey('raw', decode(value), 'AES-GCM', false, ['encrypt', 'decrypt'])
}
const context = (id: string, direction: 'phone' | 'desktop') =>
  encoder.encode('linku/1/' + direction + '/' + id)
export async function sealPhone(
  key: CryptoKey,
  id: string,
  direction: 'phone' | 'desktop',
  data: PhoneRequest | PhoneResponse
) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  // A title or long reply can be sliced in the middle of an emoji. Swift rejects
  // JSON containing a lone UTF-16 surrogate, even in an otherwise valid page.
  const message = encoder.encode(
    JSON.stringify(data, (_, v) => (typeof v === 'string' ? v.replace(/[\uD800-\uDFFF]/gu, '\uFFFD') : v))
  )
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(id, direction) },
    key,
    message
  )
  const bytes = new Uint8Array(12 + body.byteLength)
  bytes.set(iv)
  bytes.set(new Uint8Array(body), 12)
  return encode(bytes)
}
export async function openPhone(
  key: CryptoKey,
  id: string,
  direction: 'phone' | 'desktop',
  box: string
): Promise<unknown> {
  const bytes = decode(box)
  if (bytes.length < 28) throw Error('连接数据不完整')
  const clear = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: bytes.subarray(0, 12),
      additionalData: context(id, direction),
    },
    key,
    bytes.subarray(12)
  )
  return JSON.parse(new TextDecoder().decode(clear))
}
