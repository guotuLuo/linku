import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, LoaderCircle, RefreshCw, Search } from 'lucide-react'
import {
  engines,
  errorMessage,
  type Engine,
  type ModelChoice,
  type ModelRow,
  type NativeHistory,
  type HistorySource,
  type Project,
  type Save,
} from '../shared/contracts'
import { api } from './api'
import { Banner, Dialog, Emblem, EngineIcon, stamp } from './ui'
import { ChoiceGroup } from './motion'
import { moveFocus } from './keyboard'
import './import-history.css'

function directoryLabel(folder: string) {
  const parts = folder.split(/[\\/]/)
  return folder.length > 38 && parts.length > 3
    ? '…' + (folder.includes('\\') ? '\\' : '/') + parts.slice(-2).join(folder.includes('\\') ? '\\' : '/')
    : folder
}

interface Props {
  save: Save
  project?: Project
  engine: Engine
  choice: ModelChoice
  available: Engine[]
  close: () => void
  open: (id: string) => void
}

// A worker returns at most one bounded page. Follow each cursor once so old
// records remain searchable without reading the entire store into the renderer.
async function readSource(
  source: Pick<HistorySource, 'engine' | 'configId'>,
  signal: AbortSignal,
  projectId?: string
) {
  const records = new Map<string, NativeHistory>()
  let offset: number | undefined
  do {
    const result = await api(
      'history',
      { engine: source.engine, configId: source.configId, projectId, offset },
      false,
      signal
    )
    for (const item of result.rows) records.set(item.key, item)
    if (result.next !== undefined && result.next <= (offset ?? 0)) throw Error('无法读取更多会话')
    offset = result.next
  } while (offset !== undefined && !signal.aborted)
  return [...records.values()]
}

export function ImportHistory({ save, project, engine, choice, available, close, open }: Props) {
  const [selected, select] = useState(engine)
  const [batch, setBatch] = useState(false)
  const [all, showAll] = useState(!project)
  const [config, configure] = useState(choice.configId)
  const [model, setModel] = useState(choice.model)
  const [catalog, setCatalog] = useState<ModelRow[]>()
  const [rows, setRows] = useState<NativeHistory[]>()
  const [key, choose] = useState('')
  const [limit, show] = useState(100)
  const [query, search] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, reload] = useState(0)
  const filter = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const projectId = all ? undefined : project?.id
  const option = catalog?.find((c) => c.id === config) || catalog?.[0]
  const configId = option?.id || config || 'default'
  const installed = available.includes(selected)
  const needle = query.trim().toLowerCase()
  const matching = rows?.filter((r) => (r.title + ' ' + r.folder).toLowerCase().includes(needle))
  const visible = matching?.slice(0, limit)
  const item = visible?.find((r) => r.key === key) || visible?.[0]
  const requiresModel = !!option?.required && !item?.linked

  useEffect(() => {
    if (batch) return
    const controller = new AbortController()
    void api('catalog', { engine: selected }, false, controller.signal).then(
      (r) => {
        if (!controller.signal.aborted) setCatalog(r.rows)
      },
      () => {
        if (!controller.signal.aborted) setCatalog([])
      }
    )
    return () => controller.abort()
  }, [selected, refresh, batch])
  useEffect(() => {
    if (batch) return
    const controller = new AbortController()
    setRows(undefined)
    fail('')
    choose('')
    void readSource({ engine: selected, configId }, controller.signal, projectId).then(
      (r) => {
        if (!controller.signal.aborted) setRows(r)
      },
      (e) => {
        if (!controller.signal.aborted) fail(errorMessage(e))
      }
    )
    return () => controller.abort()
  }, [selected, projectId, configId, refresh, batch])
  useEffect(() => {
    filter.current?.focus()
  }, [selected, batch])
  useEffect(() => {
    show(100)
    if (list.current) list.current.scrollTop = 0
  }, [query, rows])
  const reason = item?.archived
    ? '请先在「我」里恢复已归档会话'
    : item?.threadId
      ? ''
      : !installed
        ? '本机引擎未就绪，可导入副本'
        : item && !item.resumable
          ? '此记录只支持导入副本'
          : ''
  const ready = item && !busy && !reason && !!catalog && (!requiresModel || !!model.trim())
  const submit = async (mode: 'resume' | 'copy') => {
    if (!item || busy || (mode === 'resume' && !ready)) return
    setBusy(true)
    fail('')
    try {
      const result = await save('history', {
        engine: selected,
        projectId,
        configId,
        model: mode === 'resume' ? model.trim() : undefined,
        key: item.key,
        mode,
      })
      if (result.id) {
        close()
        open(result.id)
      }
    } catch (err) {
      fail(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      title="导入本机会话"
      close={() => {
        if (!busy) close()
      }}
    >
      <section className="fields nativeHistory" aria-busy={busy}>
        <div className="spread">
          <ChoiceGroup
            className="segments"
            role="group"
            aria-label="会话来源"
            value={batch ? 'all' : selected}
            onKeyDown={(e) => moveFocus(e, e.currentTarget, 'button', true, true)}
          >
            <button aria-pressed={batch} disabled={busy} onClick={() => setBatch(true)}>
              全部
            </button>
            {engines.map((name) => (
              <button
                aria-pressed={!batch && name === selected}
                key={name}
                disabled={busy}
                onClick={() => {
                  if (!batch && name === selected) return
                  setBatch(false)
                  setRows(undefined)
                  setCatalog(undefined)
                  select(name)
                  configure(name === engine ? choice.configId : '')
                  setModel(name === engine ? choice.model : '')
                }}
              >
                <Emblem name={name} />
              </button>
            ))}
          </ChoiceGroup>
          <button
            className="icon"
            aria-label="刷新本机会话"
            title="刷新"
            disabled={busy || (!batch && !rows && !error)}
            onClick={() => reload(refresh + 1)}
          >
            <RefreshCw />
          </button>
        </div>
        {batch ? (
          <BatchHistory {...{ save, busy, setBusy, close, open, refresh }} />
        ) : (
          <>
            {(project || (catalog && catalog.length > 1) || requiresModel) && (
              <div className="historyFilters">
                {project && (
                  <select
                    aria-label="项目范围"
                    value={all ? 'all' : 'project'}
                    disabled={busy}
                    onChange={(e) => showAll(e.target.value === 'all')}
                  >
                    <option value="project">{project.name}</option>
                    <option value="all">全部项目</option>
                  </select>
                )}
                {catalog && catalog.length > 1 && (
                  <select
                    aria-label="续接配置"
                    value={configId}
                    disabled={busy}
                    onChange={(e) => {
                      configure(e.target.value)
                      setModel('')
                    }}
                  >
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                )}
                {requiresModel && (
                  <>
                    <input
                      aria-label="续接模型"
                      placeholder="选择或输入模型 ID"
                      value={model}
                      disabled={busy}
                      list="historyModels"
                      onChange={(e) => setModel(e.target.value)}
                    />
                    <datalist id="historyModels">
                      {option?.models.map((m) => (
                        <option key={m.id} value={m.id} />
                      ))}
                    </datalist>
                  </>
                )}
              </div>
            )}
            <label className="historySearch">
              <Search />
              <input
                ref={filter}
                type="search"
                aria-label="搜索本机会话"
                placeholder="搜索标题或目录"
                value={query}
                disabled={busy}
                onChange={(e) => {
                  search(e.target.value)
                  choose('')
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void submit('resume')
                  } else if (list.current) moveFocus(e, list.current, 'button')
                }}
              />
            </label>
            <div
              className="pickList historyList"
              ref={list}
              role="group"
              aria-label="本机会话"
              onKeyDown={(e) => moveFocus(e, e.currentTarget, 'button')}
            >
              {!error && !rows ? (
                <small role="status">
                  <LoaderCircle className="spin" />
                  读取中…
                </small>
              ) : !error && !matching?.length ? (
                <small role="status">
                  {needle ? '没有匹配的会话' : projectId ? '这个项目暂无会话' : '暂无本机记录'}
                  {projectId && (
                    <button className="text" onClick={() => showAll(true)}>
                      查看全部项目
                    </button>
                  )}
                </small>
              ) : null}
              {visible?.map((r) => (
                <button
                  key={r.key}
                  className="historyItem"
                  disabled={busy}
                  title={r.folder}
                  aria-pressed={r.key === item?.key}
                  onClick={() => {
                    choose(r.key)
                    fail('')
                  }}
                  onFocus={() => choose(r.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && ready && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      void submit('resume')
                    }
                  }}
                >
                  <span>
                    <strong>{r.title}</strong>
                    <small dir="auto">{directoryLabel(r.folder)}</small>
                  </span>
                  <span>
                    <small>{stamp(r.at)}</small>
                    <small>{r.linked ? '已关联' : r.truncated ? '长会话' : r.count + ' 轮'}</small>
                  </span>
                  {r.key === item?.key && <Check />}
                </button>
              ))}
              {matching && matching.length > limit && (
                <button className="text" disabled={busy} onClick={() => show(limit + 100)}>
                  显示更多
                </button>
              )}
            </div>
            <Banner error={error} />
            <div className="historyActions">
              <small>{reason || (item?.linked ? '已在工作台中' : item ? '沿用原项目和上下文' : '')}</small>
              <button
                className="outline"
                title="复制文字记录，在新会话中继续"
                disabled={!item || busy}
                onClick={() => submit('copy')}
              >
                <Copy />
                导入副本
              </button>
              <button className="primary" disabled={!ready} onClick={() => submit('resume')}>
                {busy && <LoaderCircle className="spin" />}
                {item?.linked ? '打开已有会话' : '续接原会话'}
              </button>
            </div>
          </>
        )}
      </section>
    </Dialog>
  )
}

type Indexed = NativeHistory & { source: HistorySource }
function BatchHistory({
  save,
  busy,
  setBusy,
  close,
  open,
  refresh,
}: Pick<Props, 'save' | 'open' | 'close'> & {
  busy: boolean
  setBusy: (value: boolean) => void
  refresh: number
}) {
  const [rows, setRows] = useState<Indexed[]>([])
  const [query, search] = useState('')
  const [checked, choose] = useState(new Set<string>())
  const [status, report] = useState('')
  const [error, fail] = useState('')
  const [scanning, scan] = useState(true)
  const [limit, show] = useState(100)
  const stop = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const filter = useRef<HTMLInputElement>(null)
  const term = query.trim().toLowerCase()
  const matches = rows.filter((r) =>
    [r.title, r.folder, r.source.engine, r.source.label].some((s) => s.toLowerCase().includes(term))
  )
  const marked = rows.filter((r) => checked.has(r.key))
  const pending = matches.filter((r) => !r.archived && !r.threadId && !r.copiedId)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    filter.current?.focus()
    fail('')
    scan(true)
    report('扫描中…')
    choose(new Set())
    setRows([])
    void (async () => {
      const all: Indexed[] = []
      const errors: string[] = []
      const { sources } = await api('history-sources', {}, false, signal)
      for (const source of sources) {
        if (signal.aborted) return
        report('正在扫描 ' + source.label)
        try {
          const page = await readSource(source, signal)
          all.push(...page.map((r) => ({ ...r, source })))
        } catch (err) {
          if (!signal.aborted) errors.push(source.label + ' · ' + errorMessage(err))
        }
      }
      if (!signal.aborted) {
        setRows(all.sort((a, b) => b.at - a.at))
        fail(errors.join('，'))
        report('')
      }
    })()
      .catch((err) => {
        if (!signal.aborted) {
          fail(errorMessage(err))
          report('')
        }
      })
      .finally(() => {
        if (!signal.aborted) scan(false)
      })
    return () => {
      controller.abort()
      stop.current = true
    }
  }, [refresh])
  function toggle(key: string) {
    const next = new Set(checked)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    choose(next)
    report('')
  }
  const resumable = marked.length > 0 && marked.every((r) => r.resumable && r.source.installed)
  async function submit(mode: 'resume' | 'copy') {
    if (busy || !marked.length || scanning || (mode === 'resume' && !resumable)) return
    setBusy(true)
    stop.current = false
    fail('')
    const done = new Map<string, string>()
    const errors: string[] = []
    try {
      for (const [index, r] of marked.entries()) {
        if (stop.current) break
        report('正在导入 ' + (index + 1) + ' / ' + marked.length)
        try {
          const result = await save('history', {
            engine: r.source.engine,
            configId: r.source.configId,
            mode,
            key: r.key,
          })
          if (result.cancelled) break
          if (!result.id) throw Error('未能确认导入结果')
          done.set(r.key, result.id)
          if (marked.length === 1) {
            close()
            open(result.id)
            return
          }
        } catch (err) {
          errors.push(r.title + ' · ' + errorMessage(err))
          if (!(err instanceof Error && 'status' in err && (err.status === 404 || err.status === 422))) break
        }
      }
      setRows((old) =>
        old.map((r) =>
          done.has(r.key) ? { ...r, [mode === 'resume' ? 'threadId' : 'copiedId']: done.get(r.key) } : r
        )
      )
      choose(new Set(marked.filter((r) => !done.has(r.key)).map((r) => r.key)))
      fail(errors.length > 1 ? errors[0] + '，另有 ' + (errors.length - 1) + ' 条未导入' : errors[0] || '')
      report('已导入 ' + done.size + ' / ' + marked.length + ' 条')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <label className="historySearch">
        <Search />
        <input
          type="search"
          ref={filter}
          aria-label="搜索全部本机会话"
          placeholder="搜索标题、项目、账号或引擎"
          value={query}
          disabled={busy}
          onChange={(e) => {
            search(e.target.value)
            show(100)
            if (list.current) list.current.scrollTop = 0
          }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && list.current) moveFocus(e, list.current, 'button')
          }}
        />
      </label>
      <div className="historyBulk">
        <small role="status">
          {status || '共 ' + matches.length + ' 条'}
          {!status && !!marked.length && <span className="compactSelection"> · 已选 {marked.length} 条</span>}
        </small>
        <button
          className="text"
          disabled={busy || scanning || !pending.length}
          onClick={() => {
            choose(new Set([...checked, ...pending.map((r) => r.key)]))
            report('')
          }}
        >
          全选未导入
        </button>
        {!!marked.length && (
          <button
            className="text"
            disabled={busy}
            onClick={() => {
              choose(new Set())
              report('')
            }}
          >
            清空
          </button>
        )}
      </div>
      <div
        ref={list}
        className="pickList historyList"
        role="group"
        aria-label="全部本机会话"
        onKeyDown={(e) => moveFocus(e, e.currentTarget, 'button')}
      >
        {scanning ? (
          <small>
            <LoaderCircle className="spin" />
            读取中…
          </small>
        ) : (
          !matches.length && <small>没有匹配的会话</small>
        )}
        {matches.slice(0, limit).map((r) => {
          const existing = r.threadId || r.copiedId
          return (
            <button
              key={r.key}
              className="historyItem indexedRow"
              aria-pressed={checked.has(r.key)}
              title={r.folder}
              onClick={() => {
                if (r.threadId) {
                  close()
                  open(r.threadId)
                } else toggle(r.key)
              }}
              disabled={busy || r.archived}
            >
              <EngineIcon name={r.source.engine} />
              <span>
                <strong>{r.title}</strong>
                <small>
                  {r.source.label} · {directoryLabel(r.folder)}
                </small>
              </span>
              <span>
                <small>{stamp(r.at)}</small>
                <small>
                  {r.archived
                    ? '已归档'
                    : r.threadId
                      ? '已关联'
                      : existing
                        ? '已复制'
                        : !r.source.installed || !r.resumable
                          ? '仅副本'
                          : r.truncated ? '长会话' : r.count + ' 轮'}
                </small>
              </span>
              {r.threadId ? (
                <ArrowUpRight />
              ) : (
                !r.archived && <span className="historyTick">{checked.has(r.key) && <Check />}</span>
              )}
            </button>
          )
        })}
        {matches.length > limit && (
          <button className="text" onClick={() => show(limit + 100)}>
            显示更多
          </button>
        )}
      </div>
      <Banner error={error} />
      <div className="historyActions">
        <small>
          {marked.length && !resumable
            ? '所选记录中有仅支持副本的会话'
            : marked.length
              ? '已选 ' + marked.length + ' 条'
              : '选择要导入的会话'}
        </small>
        {busy ? (
          <button
            className="outline"
            onClick={() => {
              stop.current = true
            }}
          >
            停止导入
          </button>
        ) : (
          <>
            <button className="outline" disabled={!marked.length} onClick={() => submit('copy')}>
              <Copy />
              {marked.length === 1 && marked[0].copiedId ? '打开副本' : '导入副本'}
            </button>
            <button className="primary" disabled={!resumable} onClick={() => submit('resume')}>
              续接原会话
            </button>
          </>
        )}
      </div>
    </>
  )
}
