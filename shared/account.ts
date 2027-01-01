import type { Preferences } from './contracts'

export type Provider = 'google' | 'apple'
export type ProfilePreferences = Pick<
  Preferences,
  'theme' | 'engine' | 'start' | 'prompts' | 'tokens' | 'timestamps'
>
export interface ProfilePreview {
  ticket: string
  name: string
  at: number
  prefs: ProfilePreferences
  snippets?: number
}
export interface CloudRevision {
  id: string
  at: number
}
export interface AccountStatus {
  local: boolean
  cloud: boolean
  service?: string
  phoneService?: string
  providers?: Provider[]
  identity?: { email: string; provider: Provider }
  remote?: CloudRevision | null
  preview?: ProfilePreview
  message?: string
}
export type AccountRequest =
  | { op: 'state' | 'phone-service' | 'forget' | 'logout' | 'cancel' | 'check' | 'discard' }
  | { op: 'connect'; origin: string; key: string }
  | { op: 'login'; provider: Provider }
  | { op: 'export'; passphrase: string; snippets: boolean }
  | { op: 'import'; passphrase: string }
  | { op: 'upload'; passphrase: string; snippets: boolean; revision: string | null }
  | { op: 'download'; passphrase: string; revision: string }
  | { op: 'remove'; revision: string }
  | { op: 'apply'; ticket: string; snippets: boolean }
