import type {
  Activity,
  Attachment,
  Approval,
  CodexSession,
  NativeSession,
  Device,
  Engine,
  Effort,
  ServiceTier,
  ModelRow,
  Network,
  Preferences,
  Project,
  ReviewTicket,
  Sharing,
  Thread,
  Tool,
} from '../shared/contracts'

export interface StoredAgent extends Sharing {
  id: string
  title: string
  engine: Engine
  owner: string
  author: string
  about: string
  revision: number
  example: boolean
}
export interface StoredDevice extends Device {
  phoneKey?: string
  ownerBinding?: string
  realm?: string
  assertion?: string
  push?: import('web-push').PushSubscription
  hash: string
  user: string
}
export interface Workspace {
  presets?: import('../shared/contracts').Preset[]
  snippets?: import('../shared/contracts').Snippet[]
  version: 1
  preferences?: Preferences
  seq: number
  name: string
  agents: StoredAgent[]
  tickets: ReviewTicket[]
  threads: Thread[]
  devices: StoredDevice[]
  accounts: Project[]
  /** Original profile ID -> local directory fingerprint. Never part of a snapshot or profile export. */
  detachedAccounts?: Record<string, string>
  projects: Project[]
  lastProjectId?: string
  recentDraft?: Thread['recentFolder']
  drafts?: Record<string, string>
  draftFiles?: Record<string, Attachment[]>
  assertions?: Record<string, number>
  delivery?: Record<string, { ticket: string; receipt: string; sent?: number; drafted?: boolean }>
}
export interface Executable {
  exe: string
  env?: NodeJS.ProcessEnv
  prefix?: string[]
}
export type Installed = Record<Engine, Executable | null>
export interface LocalModel extends ModelRow {
  home?: string
  profile?: string
  provider?: string
  scope?: string
}
export interface Config {
  disabled?: string[]
  skills?: { name: string; path: string }[]
  id: string
  label: string
  model: string
  serviceTier?: ServiceTier
  configuredTier?: ServiceTier
  configuredEffort?: Effort
  base?: string
  profile?: string
  provider?: string
  home?: string
}
export interface Connection {
  name?: Network
  options?: NodeJS.ProcessEnv
}
export type Progress = (
  update: Partial<Omit<Activity, 'at' | 'engine' | 'approval'>> & { tool?: Tool }
) => void
export type Approve = (request: Approval) => Promise<boolean>
export interface CodexWriter {
  release: () => void
  closed: Promise<void>
}
export interface SessionOptions {
  viewOnly?: boolean
  retain?: (writer: CodexWriter) => boolean
  store: string
  existing?: CodexSession
  linkOnly?: boolean
  fork?: { lastTurnId?: string; anchor?: { q: string; a: string } }
  waitForWriter?: boolean
  plan?: boolean
  resetPlan?: boolean
  compact?: boolean
  title: string
  bind: (session: CodexSession) => void
}
export interface HarnessSession {
  chatOnly?: boolean
  store: string
  threadId: string
  instructions: string
  existing?: NativeSession
  bind: (session: NativeSession) => void
}
export interface RunOptions {
  dshSession?: HarnessSession
  openSession?: Pick<HarnessSession, 'store' | 'existing' | 'bind'>
  images?: string[]
  askUser?: (
    questions: import('../shared/contracts').PromptQuestion[],
    signal: AbortSignal
  ) => Promise<string[]>
  registerSteer?: (send: (message: string) => Promise<void>) => void
  session?: SessionOptions
  config?: Partial<Config>
  project?: Project
  recentDir?: string
  write?: boolean
  effort?: Effort
  approve?: Approve
  progress?: Progress
  patch?: string | string[]
  disablePowerShell?: boolean
}
export interface ProjectOptions extends RunOptions {
  runtime?: import('./codex-runtime').CodexRuntime
  chatOnly?: boolean
  project: Project
  write: boolean
  config: Partial<Config>
  effort: Effort
  env: NodeJS.ProcessEnv
  network?: Network
  progress: Progress
}
export type ChooseDirectory = (kind: 'project' | 'account') => Promise<string | null>
