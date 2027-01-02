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

// Only real mouse / keyboard actions on reply links get the native handoff.
// Do not expose a general purpose open(url) method to the renderer.
function activateLink(event: MouseEvent) {
  if (!event.isTrusted || event.defaultPrevented || !(event.target instanceof Element)) return
  if (event.button !== (event.type === 'auxclick' ? 1 : 0)) return
  const link = event.target.closest<HTMLAnchorElement>('.prose a.answerLink[href]')
  if (!link) return
  event.preventDefault()
  ipcRenderer.send('linku:answer-link', link.getAttribute('href'))
}
document.addEventListener('click', activateLink)
document.addEventListener('auxclick', activateLink)

// Paint the cover before the first document frame. A restored window,
// a renderer reload or a second window on macOS is not a cold start.
if (process.argv.includes('--linku-cold-start') &&
    (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'reload') {
  const mark = () => document.documentElement.setAttribute('data-cold-start', '')
  if (document.documentElement) mark()
  else {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      observer.disconnect()
      mark()
    })
    observer.observe(document, { childList: true })
  }
}
