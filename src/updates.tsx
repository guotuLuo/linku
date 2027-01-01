import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronDown,
  X,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  RotateCw,
} from 'lucide-react'
import type { UpdateBridge, UpdateCommand, UpdateMode, UpdateState } from '../shared/updates'
import './updates.css'

declare global {
  interface Window {
    linkuUpdates?: UpdateBridge
  }
}

const bridge = window.linkuUpdates
const listeners = new Set<() => void>()
let latest: UpdateState | undefined
function changed(state: UpdateState) {
  latest = state
  for (const fn of listeners) fn()
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function visible() {
  return latest?.phase === 'ready' || latest?.phase === 'available'
}
if (bridge) {
  bridge.subscribe(changed)
  void bridge.send('state').then(changed, () => {})
}

export function UpdateBadge() {
  const show = useSyncExternalStore(subscribe, visible)
  return show ? <span className="updateDot" title="有可用更新" aria-label="有可用更新" /> : null
}

const mb = (value = 0) => (value / 1048576).toFixed(1) + ' MB'
const recent = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

export function Updates() {
  const state = useSyncExternalStore(subscribe, () => latest)
  const [error, setError] = useState('')
  const invoke = (cmd: UpdateCommand, mode?: UpdateMode) => {
    setError('')
    void bridge?.send(cmd, mode).then(changed, () => setError('未能连接桌面更新服务，请稍后重试。'))
  }
  useEffect(() => {
    invoke('state')
    if (state?.phase !== 'ready') return
    const id = setInterval(() => invoke('state'), 2500)
    return () => clearInterval(id)
  }, [state?.phase])
  if (!state) return <small role="status">{error || '正在读取版本…'}</small>
  const { phase, mode, latest: version, current, blocked, notes, checked, bytes, received } = state
  const progress = phase === 'downloading' || phase === 'verifying'
  const installing = phase === 'installing',
    ready = phase === 'ready',
    available = phase === 'available'
  const message = error || state.error
  const phaseText = {
    idle: '当前版本 v' + current,
    checking: '正在检查更新…',
    available: '发现新版本 v' + version,
    current: '已是最新版本',
    downloading: '正在下载 v' + version,
    verifying: '正在校验更新包…',
    ready: 'v' + version + ' 已准备好',
    installing: '正在安装 v' + version,
    unsupported: '此版本请从发布页更新',
  }[phase]
  return (
    <>
      <section className="settingsGroup appUpdate">
        <h2>linku</h2>
        <div className="settingsCard">
          <div className="prefRow updateStatus">
            <img alt="" src="/icon-192.png" />
            <div>
              <strong aria-live="polite">{phaseText}</strong>
              <small>
                {phase !== 'idle' && '当前版本 v' + current}
                {checked &&
                  !progress &&
                  !installing &&
                  (phase === 'idle' ? '' : ' · ') + '上次检查 ' + recent(checked)}
                {phase === 'idle' && !checked && '尚未检查更新'}
              </small>
            </div>
            {phase === 'unsupported' || (state.needsInstall && (ready || available)) ? (
              <button className="outline" onClick={() => invoke('release')}>
                查看发布页
                <ArrowUpRight />
              </button>
            ) : ready ? (
              <button disabled={!!blocked} className="primary" onClick={() => invoke('restart')}>
                重启并更新
                <RotateCw />
              </button>
            ) : available ? (
              <button className="primary" onClick={() => invoke('download')}>
                {message ? '重新下载' : '下载更新'}
                <ArrowDownToLine />
              </button>
            ) : phase === 'checking' || phase === 'downloading' ? (
              <button className="outline" onClick={() => invoke('cancel')}>
                取消
                <X />
              </button>
            ) : installing || progress ? (
              <button className="outline" disabled>
                {installing ? '安装中' : '校验中'}
                <LoaderCircle className="spin" />
              </button>
            ) : (
              <button className="outline" onClick={() => invoke('check')}>
                检查更新
                <RefreshCw />
              </button>
            )}
          </div>
          {state.location && (
            <div className="prefRow runningLocation">
              <div>
                <strong>正在运行的应用</strong>
                <small dir="ltr">{state.location}</small>
              </div>
              <button className="outline" onClick={() => invoke('reveal')}>
                在访达中显示
                <FolderOpen />
              </button>
            </div>
          )}
          {state.needsInstall && (
            <div className="updateHint" role="status">
              请将 linku.app 拖入「应用程序」，按 ⌘Q 退出后从那里打开，才能安装更新。
            </div>
          )}
          {progress && (
            <div className="updateProgress">
              <progress
                aria-label="更新下载进度"
                max={bytes}
                value={phase === 'downloading' ? received : undefined}
              />
              <small>
                {mb(received)} / {mb(bytes)}
              </small>
            </div>
          )}
          {(message || blocked) && (
            <div className="updateHint" role="alert">
              {message || blocked}
              {message && !progress && !installing && phase !== 'checking' && phase !== 'idle' && (
                <button className="text" onClick={() => invoke('check')}>
                  重新检查
                </button>
              )}
            </div>
          )}
          {notes?.length && version && phase !== 'checking' ? (
            <div className="updateNotes">
              <strong>更新内容</strong>
              <ul>
                {notes.map((note, i) => (
                  <li key={i}>{note}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>
      {phase !== 'unsupported' && (
        <section className="settingsGroup appUpdate">
          <h2>更新偏好</h2>
          <div className="settingsCard">
            <div className="prefRow">
              <div>
                <strong>更新方式</strong>
                <small>
                  {mode === 'auto'
                    ? state.needsInstall
                      ? '当前只能检查新版本。'
                      : state.onExit
                        ? '后台下载，退出时有未完成的任务、队列或草稿会暂缓安装。'
                        : '后台下载，准备好后在这里重启并更新。'
                    : mode === 'notify'
                      ? '发现新版本时，在「我」旁显示提示。'
                      : '只在点击检查更新时连接 GitHub。'}
                </small>
              </div>
              <div className="prefSelect">
                <select
                  aria-label="更新方式"
                  value={mode}
                  disabled={installing}
                  onChange={(e) => invoke('mode', e.target.value as UpdateMode)}
                >
                  <option value="auto">自动更新</option>
                  <option value="notify">仅检查</option>
                  <option value="manual">手动</option>
                </select>
                <ChevronDown aria-hidden="true" />
              </div>
            </div>
            <div className="prefRow">
              <div>
                <strong>版本记录</strong>
                <small>GitHub Releases</small>
              </div>
              <button className="outline" onClick={() => invoke('release')}>
                查看发布页
                <ArrowUpRight />
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  )
}
