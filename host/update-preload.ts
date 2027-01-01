import { contextBridge, ipcRenderer } from 'electron'
import type { UpdateBridge } from '../shared/updates'

// The sandbox never receives IPC events, raw paths, URLs or privilege-bearing handles.
const bridge: UpdateBridge = {
  send(command, mode) {
    return ipcRenderer.invoke('linku:updates', command, mode)
  },
  onOpen(callback) {
    const open = () => callback()
    ipcRenderer.on('linku:open-updates', open)
    void ipcRenderer.invoke('linku:updates', 'listening').catch(() => {})
    return () => ipcRenderer.removeListener('linku:open-updates', open)
  },
  subscribe(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof callback>[0]) =>
      callback(state)
    ipcRenderer.on('linku:update-state', listener)
    return () => ipcRenderer.removeListener('linku:update-state', listener)
  },
}
contextBridge.exposeInMainWorld('linkuUpdates', bridge)
