import { moveFocus, useDismissLayer } from './keyboard'
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Search,
  LoaderCircle,
  Plus,
  FolderOpen,
  SlidersHorizontal,
  Cpu,
  UserRound,
  Zap,
} from 'lucide-react'
import { api } from './api'
import { Dialog, EngineIcon } from './ui'

import {
  errorMessage,
  type Engine,
  type Effort,
  type ModelChoice,
  type ModelRow,
  type Save,
  type Snapshot,
} from '../shared/contracts'

// Resolve a new DSH chat from the local catalog. Existing 'default' chats stay on headless.
export const defaults = (engine?: Engine): ModelChoice => ({
  configId: engine === 'DSH' ? '' : 'default',
  model: '',
})
export interface ReasoningOptions {
  image?: boolean
  window?: number
  fast?: boolean
  native?: boolean
  efforts?: string[]
  inherited?: Effort
}
const fallback: ModelRow = { base: '', id: 'default', label: '本机默认配置', models: [] }
export function Quota({ row }: { row: ModelRow }) {
  return (
    <div className="limitInfo">
      <strong>
        <UserRound />
        {row.plan?.toUpperCase()}
      </strong>
      {row.limits?.length ? (
        row.limits.map((w, i) => {
          const duration = w.minutes
            ? w.minutes % 1440 === 0
              ? w.minutes / 1440 + ' 天'
              : w.minutes % 60 === 0
                ? w.minutes / 60 + ' 小时'
                : w.minutes + ' 分钟'
            : '额度 ' + (i + 1)
          const reset = w.reset
            ? new Date(w.reset * 1000).toLocaleString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            : ''
          return (
            <div key={i}>
              <div className="limitLabel">
                <span>
                  {duration} · 剩余 {Math.max(0, 100 - w.used)}%
                </span>
                {reset && <span>{reset} 重置</span>}
              </div>
              <progress value={Math.max(0, 100 - w.used)} max="100" />
            </div>
          )
        })
      ) : (
        <small>当前未返回可用额度</small>
      )}
    </div>
  )
}
// The accounts array belongs to a single workspace snapshot. Never reuse a list
// across snapshots, users or engines. A manual refresh replaces the entry.
type ModelCache = Partial<Record<Engine, ModelRow[] | Promise<ModelRow[]>>>
const catalogs = new WeakMap<Snapshot['accounts'], ModelCache>()
function listModels(engine: Engine, refresh: boolean, accounts?: Snapshot['accounts']) {
  const cache: ModelCache = (accounts && catalogs.get(accounts)) || {}
  if (accounts) catalogs.set(accounts, cache)
  const current = cache[engine]
  if (!refresh && current) return current
  const request = api('catalog', { engine, refresh }).then(
    ({ rows }) => {
      if (cache[engine] === request) cache[engine] = rows
      return rows
    },
    (error) => {
      if (cache[engine] === request) delete cache[engine]
      throw error
    }
  )
  cache[engine] = request
  return request
}

export function ModelPicker({
  engine,
  accounts,
  value,
  onChange,
  disabled,
  compact = false,
  onReasoning,
}: {
  engine: Engine
  accounts?: Snapshot['accounts']
  value: ModelChoice
  onChange: (choice: ModelChoice) => void
  disabled: boolean
  compact?: boolean
  onReasoning?: (options: ReasoningOptions) => void
}) {
  const [rows, setRows] = useState<ModelRow[]>(() => {
      const cached = accounts && catalogs.get(accounts)?.[engine]
      return Array.isArray(cached) ? cached : []
    }),
    [show, setShow] = useState(false),
    [q, filter] = useState('')
  const [active, changeActive] = useState(value.configId),
    [error, setError] = useState('')
  const [busy, setBusy] = useState(false),
    [loading, load] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null),
    popup = useRef<HTMLDivElement>(null),
    sequence = useRef(0),
    container = useRef<HTMLDivElement>(null)
  const chosen = rows.find((r) => r.id === value.configId)
  const missing = engine === 'Codex' && !!value.configId && !chosen && rows.length > 0 && !loading
  const selectedId = value.model || chosen?.base
  const selected = chosen?.models.find((m) => m.id === selectedId)
  const supportsFast = engine === 'Codex' && chosen?.native && selected?.fast
  const fast =
    supportsFast && (value.serviceTier ?? chosen?.configuredTier ?? selected.defaultTier) === 'priority'
  const row = rows.find((r) => r.id === active) || chosen || rows[0] || fallback
  const platforms = rows.length ? rows : [fallback]
  const models = row.models.filter((m) => m.id.toLowerCase().includes(q.trim().toLowerCase()))
  const custom =
    (engine !== 'DSH' || !!rows.length) &&
    /^[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]{0,149}$/.test(q.trim()) &&
    !models.some((m) => m.id === q.trim())
  const reload = async (refresh: boolean) => {
    const seq = ++sequence.current
    setError('')
    try {
      const entry = listModels(engine, refresh, accounts)
      if (!Array.isArray(entry)) load(true)
      const rows = Array.isArray(entry) ? entry : await entry
      if (sequence.current !== seq) return
      setRows(rows)
      const first = rows[0]
      if (!value.configId && first) {
        onChange({ configId: first.id, model: '', label: first.label, base: first.base })
        changeActive(first.id)
      }
    } catch (e) {
      if (sequence.current === seq) setError(errorMessage(e))
    } finally {
      if (sequence.current === seq) load(false)
    }
  }
  useEffect(() => {
    reload(false)
    return () => {
      sequence.current++
    }
  }, [engine])
  useEffect(() => {
    onReasoning?.({
      image: selected?.image,
      window: selected?.window,
      fast: selected?.fast,
      native: chosen?.native,
      efforts: selected?.efforts,
      inherited: chosen?.configuredEffort ?? selected?.defaultEffort,
    })
  }, [selected, chosen, onReasoning])
  // Render local choices immediately. Discovery starts only for the active
  // profile of an open picker, never for every account on session switches.
  const [refreshKey, refreshDirectory] = useState(0)
  const handled = useRef(0)
  const directory = missing && active === value.configId ? undefined : row.directory
  useEffect(() => {
    if (!show || engine !== 'Codex' || !directory || loading) return
    const refresh = refreshKey !== handled.current
    handled.current = refreshKey
    if (!refresh && (directory === 'file' || (directory === 'codex' && row.models.length > 1))) return
    setBusy(true)
    setError('')
    let disposed = false
    api('catalog', { engine, discover: row.id, refresh })
      .then(({ rows: next, notice }) => {
        if (disposed) return
        setRows(next)
        setError(notice ?? '')
        if (accounts) {
          const cache = catalogs.get(accounts)
          if (cache) cache.Codex = next
        }
      })
      .catch((e) => {
        if (!disposed) setError(errorMessage(e))
      })
      .finally(() => {
        if (!disposed) setBusy(false)
      })
    return () => {
      disposed = true
      setBusy(false)
    }
  }, [show, engine, row.id, directory, loading, refreshKey])
  useDismissLayer(container, show, () => setShow(false))
  useEffect(() => {
    if (!show) return
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect(),
        el = popup.current
      if (!rect || !el) return
      const left = compact ? rect.left : rect.right - el.offsetWidth
      el.style.left = Math.max(10, Math.min(left, window.innerWidth - el.offsetWidth - 10)) + 'px'
      const up = rect.top > window.innerHeight - rect.bottom
      el.style.top = up ? 'auto' : rect.bottom + 7 + 'px'
      el.style.bottom = up ? window.innerHeight - rect.top + 7 + 'px' : 'auto'
      el.style.maxHeight =
        Math.max(155, Math.min(470, (up ? rect.top : window.innerHeight - rect.bottom) - 18)) + 'px'
    }
    place()
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
    }
  }, [show, compact])
  const pick = (id: string) => {
    const sameModel = row.id === value.configId && (id || row.base) === selectedId
    onChange({
      configId: row.id,
      model: id,
      label: row.label,
      base: row.base,
      serviceTier: sameModel && supportsFast ? value.serviceTier : undefined,
    })
    setShow(false)
    filter('')
    if (popup.current?.contains(document.activeElement)) anchor.current?.focus({ preventScroll: true })
  }
  const inspect = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await api('subscription', { configId: row.id })
      setRows((old) => old.map((r) => (r.id === row.id ? next : r)))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const label = missing ? '配置未关联' : selectedId || value.base || '默认模型'
  return (
    <div className={'modelChooser ' + (compact ? 'compact' : '')} ref={container}>
      <button
        ref={anchor}
        className="modelToggle"
        type="button"
        title={(chosen?.label || value.label || '本机默认配置') + ' · ' + label + (fast ? ' · 快速模式' : '')}
        aria-label="选择配置和模型"
        aria-expanded={show}
        aria-haspopup="dialog"
        disabled={disabled}
        onKeyDown={(e) => {
          if (!show && ['ArrowUp', 'ArrowDown'].includes(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault()
            e.currentTarget.click()
          }
        }}
        onClick={() => {
          filter('')
          changeActive(value.configId)
          setShow(!show)
        }}
      >
        {fast && <Zap className="fastIndicator" aria-label="快速模式已开启" />}
        <span>{label}</span>
        <ChevronDown />
      </button>
      {show && (
        <div
          className="modelPopup"
          ref={popup}
          role="dialog"
          aria-label="模型与配置"
          onKeyDown={(e) => {
            if (!(e.target instanceof Element)) return
            if (e.target.closest('.profileStrip'))
              moveFocus(e, e.currentTarget, '.profileStrip button', true, true)
            else if (e.target.closest('.catalogSearch, .modelOptions')) {
              if (
                e.key === 'ArrowUp' &&
                e.target === e.currentTarget.querySelector('.modelOptions button:not(:disabled)') &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                !e.shiftKey
              ) {
                e.preventDefault()
                e.currentTarget.querySelector<HTMLInputElement>('.catalogSearch input')?.focus()
              } else moveFocus(e, e.currentTarget, '.modelOptions button')
            }
          }}
        >
          <div className="pickerHeader">
            <span>
              <EngineIcon name={engine} />
              {engine}
            </span>
            <small aria-live="polite">
              {busy
                ? '正在获取模型…'
                : row.directory === 'api' && row.checkedAt
                  ? row.models.length + ' 个可用模型'
                  : '配置与模型'}
            </small>
            <div className="expand" />
            <button
              type="button"
              className="icon"
              title="重新读取本机配置"
              aria-label="重新读取本机配置"
              disabled={busy || loading}
              onClick={() => (engine === 'Codex' && directory ? refreshDirectory((k) => k + 1) : reload(true))}
            >
              <RefreshCw className={loading || busy ? 'spin' : ''} />
            </button>
          </div>
          {missing && active === value.configId && (
            <small className="noneFound" role="status">
              如需继续原会话，请在设置的「引擎与账号」中重新关联原目录。
            </small>
          )}
          <div className="profileStrip">
            {platforms.map((r) => (
              <button
                type="button"
                key={r.id}
                title={r.label}
                aria-pressed={row.id === r.id && !(missing && active === value.configId)}
                onClick={() => {
                  changeActive(r.id)
                  filter('')
                  setError('')
                }}
              >
                {engine === 'DSH' && r.id === 'default' && rows.some((x) => x.id.startsWith('desktop:'))
                  ? 'headless'
                  : engine === 'DSH'
                    ? r.label.replace(/^DSH · /, '')
                    : r.label}
                {r.id === value.configId && <Check />}
              </button>
            ))}
          </div>
          {row.native && directory !== 'file' && (
            <div className="quotaStrip">
              {row.plan && <Quota row={row} />}
              <button className="quotaRead" type="button" onClick={inspect} disabled={busy || loading}>
                {busy ? <LoaderCircle className="spin" /> : <RefreshCw />}
                {row.plan ? '刷新' : '查看套餐与额度'}
              </button>
            </div>
          )}
          <label className="catalogSearch">
            <Search />
            <input
              autoFocus
              value={q}
              placeholder="搜索模型或输入模型 ID"
              aria-label="搜索模型或输入模型 ID"
              onChange={(e) => filter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && q.trim()) {
                  e.preventDefault()
                  if (custom || models.some((m) => m.id === q.trim())) pick(q.trim())
                  else if (models.length === 1) pick(models[0].id)
                }
              }}
            />
          </label>
          {error && <div className="pickerError">{error}</div>}
          <div className="modelOptions scroll" key={row.id}>
            {!row.required && !q.trim() && (engine !== 'DSH' || !!rows.length) && (
              <button
                type="button"
                aria-pressed={value.configId === row.id && !value.model}
                onClick={() => pick('')}
              >
                <SlidersHorizontal />
                <span>跟随配置{row.base && <small>{row.base}</small>}</span>
                {value.configId === row.id && !value.model && <Check />}
              </button>
            )}
            {models.map((m) => (
              <button
                type="button"
                key={m.id}
                title={m.id}
                aria-pressed={value.configId === row.id && value.model === m.id}
                onClick={() => pick(m.id)}
              >
                <Cpu />
                <span>{m.id}</span>
                {value.configId === row.id && value.model === m.id && <Check />}
              </button>
            ))}
            {custom && (
              <button className="customModel" type="button" onClick={() => pick(q.trim())}>
                <Plus />
                <span>
                  使用 {q.trim()}
                  <small>手动指定，未验证可用性</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {!models.length && !custom && (
              <small className="noneFound">
                {loading
                  ? '正在读取可用模型…'
                  : row.required
                    ? '输入此配置支持的模型 ID'
                    : '可输入供应商支持的模型 ID'}
              </small>
            )}
          </div>
          {supportsFast && row.id === value.configId && !q.trim() && (
            <div className="speedSetting">
              <button
                type="button"
                role="switch"
                aria-checked={!!fast}
                aria-label="快速模式"
                title={label + ' · 快速模式'}
                disabled={disabled || busy || loading}
                onClick={() => {
                  onChange({ ...value, serviceTier: fast ? 'default' : 'priority' })
                }}
              >
                <Zap />
                快速模式
                <span aria-hidden="true" className="speedTrack" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
export function Accounts({ data, save }: { data: Snapshot; save: Save }) {
  const [name, rename] = useState(''),
    [message, setMessage] = useState(''),
    [working, setWorking] = useState(false),
    [removing, setRemoving] = useState<string>()
  const target = data.accounts.find((a) => a.id === removing)
  const remove = async (id: string) => {
    setWorking(true)
    setMessage('')
    try {
      await save('remove-account', { id, confirm: true })
      setMessage('已取消关联，原目录和历史记录已保留。')
    } catch (e) {
      setMessage(errorMessage(e))
    } finally {
      setRemoving(undefined)
      setWorking(false)
    }
  }
  const add = async () => {
    setWorking(true)
    setMessage('')
    try {
      const r = await save('add-account', { name })
      if (!r.cancelled) {
        rename('')
        setMessage(
          r.duplicate
            ? '该目录已关联，可在模型菜单中选择。'
            : r.restored
              ? '已恢复原配置，可以继续之前的会话。'
              : '已关联，可在 Codex 模型菜单中选择。'
        )
      }
    } catch (e) {
      setMessage(errorMessage(e))
    } finally {
      setWorking(false)
    }
  }
  return (
    <section className="settingsGroup">
      <h2>Codex 账号与配置</h2>
      <div className="accounts settingsCard settingsStack">
        <small>关联已登录的 CODEX_HOME 目录，登录文件保留在原处。</small>
        <form
          className="spread"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && !working) void add()
          }}
        >
          <input
            placeholder="配置名称，例如 工作账号"
            aria-label="配置名称"
            value={name}
            onChange={(e) => rename(e.target.value)}
            maxLength={32}
          />
          <button className="outline" disabled={!name.trim() || working} type="submit">
            <FolderOpen />
            关联目录
          </button>
        </form>
        {data.accounts.map((a) => (
          <div className="spread" key={a.id}>
            <span>{a.name}</span>
            <button
              className="text"
              title="仅取消关联，不删除文件"
              disabled={working}
              aria-label={'取消关联 ' + a.name}
              onClick={() => setRemoving(a.id)}
            >
              取消关联
            </button>
          </div>
        ))}
        {message && <small role="status">{message}</small>}
      </div>
      {target && (
        <Dialog title="取消关联 Codex 配置？" close={() => !working && setRemoving(undefined)}>
          <div className="profileForm">
            <p>「{target.name}」的登录文件和历史会保留。重新关联原目录后即可继续会话。</p>
            <p>相关队列会暂停，会话编辑授权和手机对这些会话的访问授权会撤销。</p>
            <div className="profileControls">
              <button className="text" disabled={working} onClick={() => setRemoving(undefined)}>
                保留关联
              </button>
              <button className="danger" disabled={working} onClick={() => void remove(target.id)}>
                取消关联
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}
