// Shared wire formats. Local credentials, executable paths and device tokens stay in host/.
export const engines = ['Codex', 'OpenCode', 'DSH'] as const
export type Engine = (typeof engines)[number]
export const panelLimits = {
  sidebarWidth: { min: 200, max: 520 },
  panelWidth: { min: 232, max: 1280 },
}
export interface Preferences {
  theme: 'system' | 'light' | 'dark'
  start: 'project' | 'chat'
  engine: Engine | 'auto'
  prompts: boolean
  tokens: boolean
  timestamps: boolean
  teamUI: boolean
  sidebarWidth: number | null
  panelWidth: number | null
}
export const defaultPreferences: Preferences = {
  theme: 'system',
  start: 'project',
  engine: 'auto',
  prompts: true,
  tokens: true,
  timestamps: true,
  teamUI: false,
  sidebarWidth: null,
  panelWidth: null,
}
export const efforts = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
  'default',
] as const
export type Effort = (typeof efforts)[number]
// Omitted means inherit the Codex profile. "default" explicitly requests standard service.
export type ServiceTier = 'priority' | 'default'
export const isEngine = (v: unknown): v is Engine => engines.some((name) => name === v)
export const isEffort = (v: unknown): v is Effort => efforts.some((level) => level === v)
export const deviceRoles = ['mobile', 'member', 'support'] as const
export type DeviceRole = (typeof deviceRoles)[number]
export const isDeviceRole = (v: unknown): v is DeviceRole => deviceRoles.some((role) => role === v)
export interface User {
  id: string
  name: string
  role: DeviceRole | 'host'
  device?: string
}
export interface RemoteRights {
  /** A trusted personal iPhone sees existing and future sessions. Sensitive tools
   * still require explicit project grants. Never accepted for web devices. */
  personal?: boolean
  start?: boolean
  projects?: string[]
  edit?: boolean
  answer?: boolean
  diff?: boolean
  files?: boolean
  upload?: boolean
  terminal?: boolean
  models?: boolean
  ids: string[]
  reply: boolean
  approve: boolean
  stop: boolean
}
export interface RemoteTask {
  input?: InputRequest
  steps?: PlanStep[]
  queue?: number
  paused?: Thread['paused']
  changes?: number
  failed?: number
  id: string
  title: string
  engine: Engine
  project?: string
  question: string
  answer: string
  status: Turn['status']
  phase?: Activity['phase']
  approval?: Activity['approval']
  at: number
}
export interface Device {
  relay?: boolean
  rights?: RemoteRights
  seen?: number
  notifications?: boolean
  id: string
  name: string
  role: DeviceRole
  expires: number
}
export interface Invite {
  url: string
  expires: number
  local: boolean
}
export type Memory = { text: string; engine: Engine; configId: string; enabled: boolean }
export type Snippet = { name: string; text: string }
export interface Preset extends ModelChoice {
  engine: Engine
  projectId?: string
  effort?: Effort
  locked?: boolean
  hidden: string[]
  disabled: string[]
}
export interface Capabilities {
  skills: { name: string; source: string }[]
  servers: { name: string; enabled: boolean; status?: string; tools?: number }[]
  binary: string
  login: string
  note?: string
}
export interface Project {
  tree?: { parent: string; branch: string; base: string }
  retired?: boolean
  syncStatus?: 'scanning' | 'incomplete'
  memories?: Memory[]
  id: string
  name: string
  dir: string
  git?: boolean
}
export type ProjectContent =
  | { type: 'directory'; entries: { name: string; folder: boolean }[]; truncated: boolean }
  | { type: 'file'; text: string; truncated: boolean; revision?: string }
export type Account = Pick<Project, 'id' | 'name'>
export interface ModelChoice {
  configId: string
  model: string
  serviceTier?: ServiceTier
  label?: string
  base?: string
}
export interface ModelInfo {
  image?: boolean
  window?: number
  id: string
  efforts?: string[]
  defaultEffort?: Effort
  defaultTier?: ServiceTier
  fast?: boolean
}
export interface Limit {
  used: number
  minutes?: number | null
  reset?: number | null
}
export interface ModelRow {
  id: string
  label: string
  base: string
  models: ModelInfo[]
  configuredEffort?: Effort
  configuredTier?: ServiceTier
  required?: boolean
  native?: boolean
  directory?: 'api' | 'file' | 'codex'
  plan?: string
  limits?: Limit[]
  checkedAt?: number
}
export type Answer = [question: string, answer: string]
export interface Schedule {
  from: string
  to: string
  weekdays: boolean
}
export interface Sharing {
  hours?: Schedule
  expiresAt?: number
  keywords?: string
  teamAuto?: boolean
  internalDraft?: boolean
  qa: Answer[]
  team: boolean
  support: boolean
  auto: boolean
}
export interface AgentForm extends Sharing {
  title: string
  about: string
  engine: Engine
  category: 'own' | 'team' | 'dept'
  revision?: number
  agent?: string
}
export interface AgentSummary {
  id: string
  title: string
  about: string
  topics: string[]
}
interface InternalAgent extends AgentSummary {
  engine: Engine
  author: string
  category: AgentForm['category']
  example?: boolean
}
export type EditableAgent = InternalAgent & Sharing & { edit: true; revision: number }
export type Agent =
  | EditableAgent
  | (InternalAgent & { edit: false } & Partial<Record<keyof Sharing, never>>)
  | (AgentSummary &
      Partial<Record<keyof Sharing | 'edit' | 'engine' | 'author' | 'category' | 'example', never>>)

export type TicketState = 'pending' | 'answered' | 'manual' | 'blocked' | 'sample'
export interface Ticket {
  id: string
  agent: string
  title: string
  question: string
  reply: string
  at: number
  state: TicketState
  type: 'support' | 'team'
}
export interface ReviewTicket extends Ticket {
  autoAnswered?: string
  external?: boolean
  destinations?: { id: string; title: string; revision: number }[]
  routed?: number
  user: string
  owner: string
  author: string
  draft: string
  revision: number
  example?: boolean
}
export type InboxTicket = ReviewTicket & { inbox: true }
export type TicketView = InboxTicket | (Ticket & { inbox?: false; user?: never })

export type Network = 'windows' | 'env' | 'default'
export interface Usage {
  input: number
  output: number
  cached: number
  total: number
  reasoning?: number
  context?: number
  occupied?: number
}
export interface Tool {
  id: string
  label: string
  detail: string
  status: 'busy' | 'done' | 'error' | 'interrupted'
  exit?: number
  reason?: string
  restriction?: 'permission' | 'sandbox'
}
export interface Approval {
  kind: 'file' | 'command'
  detail: string
  reason?: string
}
export type EditDecision = 'turn' | 'session' | 'read'
export const exportFormats = ['md', 'pdf', 'png'] as const
export const fileLimits = {
  exportBytes: 32 * 1024 * 1024,
  count: 8,
  text: 128000,
  images: 4,
  imageBytes: 4 * 1024 * 1024,
  totalImageBytes: 8 * 1024 * 1024,
}
export interface Attachment {
  id: string
  name: string
  type: 'text' | 'image/png' | 'image/jpeg' | 'image/webp'
  size: number
  chars?: number
}
export type Upload = Pick<Attachment, 'name' | 'type'> & { data: string }
export const draftKey = (id?: string, project?: string) =>
  id ? 'thread:' + id : 'project:' + (project || 'free')
export type Pending = {
  // Device grants are live-only. A persisted entry cannot acquire a desktop grant after restart.
  mobile?: { device: string; model?: string; serviceTier?: ServiceTier; effort?: Effort; picked?: boolean }
  waiting?: { model: string; serviceTier?: ServiceTier; effort?: Effort }
  id: string
  text: string
  attachments?: Attachment[]
  edit?: { id: string; text: string; attachments?: Attachment[]; device?: string }
  write: boolean
  plan?: boolean
  context: boolean
  at: number
}
export interface HistorySource {
  engine: Engine
  configId: string
  label: string
  installed: boolean
}
export interface NativeHistory {
  key: string
  title: string
  at: number
  count: number
  folder: string
  truncated?: boolean
  resumable?: boolean
  linked?: boolean
  threadId?: string
  copiedId?: string
  archived?: boolean
}
export type PlanStep = { step: string; status: 'pending' | 'inProgress' | 'completed' }
export type PromptQuestion = {
  id: string
  header: string
  question: string
  isOther?: boolean
  options?: { label: string; description: string }[]
}
export type InputRequest = { requestId: string; questions: PromptQuestion[] }
export interface Activity {
  input?: InputRequest
  steps?: PlanStep[]
  nativeTurn?: string
  canSteer?: boolean
  writerDeadline?: number
  loop?: string
  at: number
  engine: Engine
  phase:
    'starting' | 'connected' | 'thinking' | 'tool' | 'formatting' | 'reconnecting' | 'retry' | 'waitingWriter'
  network?: Network
  actualModel?: string
  attempt?: number
  max?: number
  window?: { context: number; occupied: number }
  usage?: Usage
  compacting?: boolean
  partial?: string
  approval?: Approval & { requestId: string }
}
export type Decision = 'accept' | 'reject'
export interface Turn {
  /** Visible updates and the source message identity from a local transcript. */
  updates?: string[]
  sourceTurn?: string
  resumeBlocked?: boolean
  nativeTurn?: string
  steps?: PlanStep[]
  imported?: boolean
  decisions?: { file: string; hunk: number; action: Decision }[]
  window?: { context: number; occupied: number }
  memoryCount?: number
  initialContext?: string
  compacted?: boolean
  steers?: string[]
  review?: { id: string; count: number; partial: boolean; restored?: string[] }
  plan?: boolean
  imageCount?: number
  attachments?: Attachment[]
  inherited?: boolean
  q: string
  a: string
  at: number
  status: 'busy' | 'done' | 'error'
  duration?: number
  effort?: Effort
  serviceTier?: ServiceTier
  configuredTier?: ServiceTier
  configuredEffort?: Effort
  write?: boolean
  context?: boolean
  network?: Network
  retries?: number
  model?: string
  actualModel?: string
  configLabel?: string
  baseModel?: string
  usage?: Usage
  tools?: (Tool & { at: number; ended?: number })[]
}
// 1.2.x preserved the question but did not distinguish writer conflicts from other resume failures.
export function unsentCodexTurn(p?: Turn) {
  return (
    !!p &&
    p.status === 'error' &&
    p.context !== false &&
    !p.nativeTurn &&
    (p.resumeBlocked === true ||
      p.a === '无法续接原 Codex 会话。请检查所选账号和会话是否仍存在，或新建会话。')
  )
}
export interface NativeSession {
  id: string
  storage: 'native' | 'local'
  scope: string
}
export interface CodexSession extends NativeSession {
  projectId?: string
  projectTools?: boolean
}
export interface RecentFolder {
  id: string
  name: string
  dir: string
}
export interface Thread {
  /** Missing on older conversations, null when explicitly read-only. */
  recentFolder?: RecentFolder | null
  /** Only sent in the lightweight sidebar index. */
  count?: number
  revision?: number
  seenAt?: number
  interrupted?: boolean
  reviewOf?: { thread: string; at: number }
  nativeSync?: number
  id: string
  title: string
  at: number
  engine: Engine
  pairs: Turn[]
  pinned?: boolean
  archived?: boolean
  projectId?: string
  configId?: string
  codexSession?: CodexSession
  dshSession?: NativeSession
  openSession?: NativeSession
  revisionOf?: { root: string; index: number }
  dshPowerShell?: boolean
  queue?: Pending[]
  paused?: 'permission' | 'restart' | 'stopped' | 'failed' | 'blocked' | 'unconfirmed'
  parentId?: string
  sourceKey?: string
  nativeImport?: boolean
  fullHistory?: boolean
  preset?: ModelChoice
  side?: boolean
  privateLocal?: boolean
}
export interface ChangedFile {
  parts?: { lines: string[]; decision?: Decision }[]
  name: string
  state: string
  plus: number
  minus: number
  lines: string[]
  note?: string
}
export interface ChangeSet {
  partial?: boolean
  branch: string
  files: ChangedFile[]
  total: number
}
export interface AuditRow {
  at: number
  action: string
  role: string
  actor: string
  status: number
  target?: string
}
export type Feed = Pick<Snapshot, 'seq' | 'running' | 'activity'> & {
  epoch: string
  base?: Snapshot
  tails?: { id: string; turn: Turn }[]
}
export interface Snapshot {
  presets?: Preset[]
  snippets?: Snippet[]
  preferences?: Preferences
  remote?: {
    name: string
    rights: RemoteRights
    tasks: RemoteTask[]
    notifications: boolean
    teamUI: boolean
  }
  drafts?: Record<string, string>
  draftFiles?: Record<string, Attachment[]>
  seq: number
  user: User
  agents: Agent[]
  tickets: TicketView[]
  threads: Thread[]
  devices: Device[]
  accounts: Account[]
  projects: Project[]
  lastProjectId?: string
  canBrowse: boolean
  canSyncProjects?: boolean
  canUsePowerShell?: boolean
  codexViews?: Record<string, 'held' | 'occupied'>
  canEditProjects?: boolean
  recentFolders?: RecentFolder[]
  recentDraft?: RecentFolder | null
  editGrants?: string[]
  remoteReady: boolean
  phone?: import('./phone').PhoneStatus
  engines: { name: Engine; found: boolean }[]
  running: string[]
  activity: Partial<Record<string, Activity>>
}

type Empty = Record<string, never>
type Selection = { engine: Engine; model?: string; configId?: string; serviceTier?: ServiceTier }
type ById = { id: string }
type DirectoryResult = { cancelled: true; id?: never } | { id: string; cancelled?: false }
type Endpoint<Request, Response = Empty> = { request: Request; response: Response }
export interface Api {
  'auth-options': Endpoint<Empty, { sso: boolean }>
  sso: Endpoint<Empty, { token: string }>
  admin: Endpoint<
    Empty,
    {
      policy: Record<string, boolean | string[]>
      sso: boolean
      recent: AuditRow[]
      bridge: { enabled: boolean; internal: boolean; last?: number; error?: string; waiting: number }
    }
  >
  answer: Endpoint<ById & { requestId: string; answers: string[]; at: number }>
  acknowledge: Endpoint<ById & { at: number }>
  sync: Endpoint<ById, { added: number; updated?: number }>
  capabilities: Endpoint<Selection & { projectId?: string; probe?: boolean }, Capabilities>
  preset: Endpoint<Preset & { remove?: boolean }>
  state: Endpoint<Empty, Snapshot>
  'codex-views': Endpoint<{ ids: string[] }>
  watch: Endpoint<{ seq?: number; epoch?: string; wait?: boolean }, Feed>
  turns: Endpoint<{ ids?: string[] }, { threads: Thread[] }>
  claim: Endpoint<{ code: string }, { token: string }>
  pair: Endpoint<{ name: string; role: DeviceRole }, Invite>
  'cancel-pair': Endpoint<Empty>
  'phone-connect': Endpoint<{ action: 'configure' | 'start' | 'stop' | 'discover' | 'hide'; origin?: string; token?: string }>
  'phone-invite': Endpoint<{ name: string; personal?: boolean }, { id: string; code: string; expires: number }>
  'remote-rights': Endpoint<ById & RemoteRights>
  'remote-action': Endpoint<
    ById & {
      action: 'decide' | 'reply' | 'stop'
      requestId?: string
      allow?: boolean
      question?: string
      at: number
    },
    Empty | ById
  >
  'push-key': Endpoint<Empty, { key: string }>
  'push-subscribe': Endpoint<{ subscription: PushSubscriptionJSON | null }>
  revoke: Endpoint<ById>
  logout: Endpoint<Empty>
  account: Endpoint<import('./account').AccountRequest, import('./account').AccountStatus>
  profile: Endpoint<{ name: string }>
  preferences: Endpoint<Partial<Preferences>>
  'clear-samples': Endpoint<Empty>
  agent: Endpoint<AgentForm>
  publish: Endpoint<{ agent: string; revision: number; question: string; answer: string; confirm: true }>
  transfer: Endpoint<ById & { revision: number; agent: string; targetRevision: number }>
  ask: Endpoint<{ agent: string; question: string }, ById & { status: TicketState }>
  draft: Endpoint<ById & Selection & { revision: number }>
  respond: Endpoint<ById & { revision: number; hold?: boolean; reply?: string }>
  catalog: Endpoint<{ engine: Engine; refresh?: boolean; discover?: string }, { rows: ModelRow[]; notice?: string }>
  diagnose: Endpoint<Empty, { name: Engine; version: string; profiles: number; models: number }[]>
  handoff: Endpoint<
    ById & Selection & { reviewAt?: number; text: string; projectId?: string; confirm: boolean },
    ById
  >
  snippets: Endpoint<{ items: Snippet[] }>
  memories: Endpoint<{ projectId: string; items: Memory[] }>
  compact: Endpoint<ById & { sessionId: string }>
  revise: Endpoint<ById & { index: number; previousAt: number; text: string }, ById>
  'save-file': Endpoint<
    { projectId: string; relative: string; revision: string; text: string },
    ProjectContent
  >
  'live-review': Endpoint<ById, ChangeSet>
  subscription: Endpoint<{ configId: string }, ModelRow>
  'add-account': Endpoint<{ name: string }, DirectoryResult & { restored?: boolean; duplicate?: boolean }>
  'remove-account': Endpoint<ById & { confirm?: boolean }>
  'recent-folder': Endpoint<{ id?: string; target: 'default' | 'desktop' | 'pick' | 'read' }>
  'add-project': Endpoint<Empty, DirectoryResult>
  'select-project': Endpoint<{ projectId: string }>
  'sync-project': Endpoint<{ projectId: string }>
  'move-project': Endpoint<{ projectId: string; beforeId?: string }>
  'project-files': Endpoint<{ projectId: string; relative: string }, ProjectContent>
  review: Endpoint<
    ById & {
      index: number
      scope?: 'session'
      restore?: string[]
      confirm?: string
      decision?: { file: string; hunk: number; action: Decision }
    },
    ChangeSet
  >
  git: Endpoint<
    {
      projectId: string
      action:
        | 'status'
        | 'stage'
        | 'commit'
        | 'push'
        | 'worktree'
        | 'merge-tree'
        | 'clean-tree'
        | 'switch'
        | 'branch'
        | 'unstage'
      value?: string
      confirm?: string
    },
    { text?: string; id?: string; branches?: string[]; current?: string }
  >
  terminal: Endpoint<
    { projectId: string; action: 'read' | 'send' | 'stop'; command?: string; confirm?: string },
    { text: string }
  >
  'find-files': Endpoint<{ projectId: string; query: string }, { files: string[] }>
  changes: Endpoint<{ projectId: string }, ChangeSet>
  'save-draft': Endpoint<{ key: string; text: string }>
  'draft-files': Endpoint<{ key: string; add?: Upload[]; remove?: string }>
  attachment: Endpoint<ById, { data: string }>
  queue: Endpoint<
    ById & {
      action: 'add' | 'begin-edit' | 'edit' | 'cancel-edit' | 'move' | 'remove' | 'resume' | 'steer'
      text?: string
      item?: string
      target?: string
      editId?: string
      fileIds?: string[]
      previousAt?: number
      recentFolder?: string
      confirmWrite?: string
      rememberWrite?: boolean
      context?: boolean
      write?: boolean
      plan?: boolean
    }
  >
  fork: Endpoint<ById & { index: number; side?: boolean; native?: boolean; recoverAt?: number }, ById>
  'history-sources': Endpoint<Record<string, never>, {sources: HistorySource[]}>
  history: Endpoint<
    { engine: Engine; projectId?: string; offset?: number; key?: string; mode?: 'resume' | 'copy'; configId?: string; model?: string },
    { rows: NativeHistory[]; next?: number; id?: string; cancelled?: boolean }
  >
  private: Endpoint<
    Selection & {
      id?: string
      effort?: Effort
      context?: boolean
      projectId?: string
      recentFolder?: string
      write?: boolean
      confirmWrite?: string
      rememberWrite?: boolean
      question?: string
      defer?: boolean
      retry?: boolean
      previousAt?: number
      queued?: string
      images?: string[]
      fileIds?: string[]
      plan?: boolean
    },
    ById
  >
  'update-thread': Endpoint<
    ById & { title?: string; pinned?: boolean; archived?: boolean; dshPowerShell?: boolean }
  >
  'link-native': Endpoint<ById & { sessionId: string }>
  'grant-session-edit': Endpoint<ById & { confirmWrite: string; engine: Engine; configId: string }>
  'revoke-edit': Endpoint<ById>
  'approve-tool': Endpoint<ById & { requestId: string; allow: boolean }>
  'remove-thread': Endpoint<ById>
  stop: Endpoint<ById & { waitingAt?: number }>
}
export type Action = keyof Api
export type Payload<K extends Action> = Api[K]['request']
export type Result<K extends Action> = Api[K]['response']
export type Save = <K extends Action>(name: K, body: Payload<K>) => Promise<Result<K>>
export type Perform = <K extends Action>(name: K, body: Payload<K>) => Promise<Result<K> | null>
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : '操作失败')
