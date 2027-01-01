export type UpdateMode = 'auto' | 'notify' | 'manual'
export type UpdateCommand = 'state' | 'check' | 'download' | 'cancel' | 'restart' | 'release' | 'mode'
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'unsupported'
export interface UpdateState {
  current: string
  mode: UpdateMode
  phase: UpdatePhase
  checked?: number
  latest?: string
  notes?: string[]
  received?: number
  bytes?: number
  error?: string
  blocked?: string
  onExit?: boolean
}
export interface UpdateBridge {
  send(command: UpdateCommand, mode?: UpdateMode): Promise<UpdateState>
  subscribe(callback: (state: UpdateState) => void): () => void
}
