import { useLayoutEffect, useState } from 'react'

type Caption = {
  postMessage: (
    action: 'frame:light' | 'frame:dark' | 'frame:minimize' | 'frame:maximize' | 'frame:close'
  ) => void
  addEventListener: (name: 'message', receive: (e: MessageEvent) => void) => void
  removeEventListener: (name: 'message', receive: (e: MessageEvent) => void) => void
}

const host = window as Window & { __bullBearFrame?: boolean; chrome?: { webview?: Caption } }
const caption = host.__bullBearFrame ? host.chrome?.webview : undefined
const root = document.documentElement

export function syncFrameTheme() {
  caption?.postMessage(root.dataset.theme === 'dark' ? 'frame:dark' : 'frame:light')
}

// Electron supplies its own overlay. A regular browser and older WebView2
// versions keep their own title bars and never acquire the desktop insets.
export function WindowControls({ modal = false }: { modal?: boolean }) {
  const [maximized, setMaximized] = useState(() => root.classList.contains('maximized'))
  useLayoutEffect(() => {
    if (!caption) return
    const receive = (e: MessageEvent) => {
      if (e.data !== 'frame:maximized' && e.data !== 'frame:normal') return
      const full = e.data === 'frame:maximized'
      root.classList.toggle('maximized', full)
      setMaximized(full)
    }
    caption.addEventListener('message', receive)
    if (!modal) {
      root.classList.add('native', 'webview')
      syncFrameTheme()
    }
    return () => caption.removeEventListener('message', receive)
  }, [modal])
  if (!caption) return null
  const label = maximized ? '向下还原' : '最大化'
  return (
    <div className="windowControls" role="group" aria-label="窗口控制">
      <button
        type="button"
        aria-label="最小化"
        title="最小化"
        onClick={() => caption.postMessage('frame:minimize')}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M1 6.5h10" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => caption.postMessage('frame:maximize')}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          {maximized ? (
            <path d="M3.5 3.5v-2h7v7h-2m-7-5h7v7h-7z" />
          ) : (
            <rect x="1.5" y="1.5" width="9" height="9" rx=".85" />
          )}
        </svg>
      </button>
      <button
        type="button"
        aria-label="关闭窗口"
        title="关闭窗口"
        onClick={() => caption.postMessage('frame:close')}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="m1.5 1.5 9 9m0-9-9 9" />
        </svg>
      </button>
    </div>
  )
}
