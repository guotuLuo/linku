import { useEffect, useRef, useState } from 'react'
import { Check, Copy, LoaderCircle, RefreshCw, Search } from 'lucide-react'
import {
  engines,
  errorMessage,
  type Engine,
  type ModelChoice,
  type ModelRow,
  type NativeHistory,
  type Project,
  type Save,
} from '../shared/contracts'
import { api } from './api'
import { Banner, Dialog, Emblem, stamp } from './ui'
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

export function ImportHistory({ save, project, engine, choice, available, close, open }: Props) {
  const [selected, select] = useState(engine)
  const [all, showAll] = useState(!project)
  const [config, configure] = useState(choice.configId)
  const [model, setModel] = useState(choice.model)
  const [catalog, setCatalog] = useState<ModelRow[]>()
  const [rows, setRows] = useState<NativeHistory[]>()
  const [key, choose] = useState('')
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
  const item = matching?.find((r) => r.key === key) || matching?.[0]
  const requiresModel = !!option?.required && !item?.linked

  useEffect(() => {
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
  }, [selected, refresh])
  useEffect(() => {
    const controller = new AbortController()
    setRows(undefined)
    fail('')
    choose('')
    void api('history', { engine: selected, projectId, configId }, false, controller.signal).then(
      (r) => {
        if (!controller.signal.aborted) setRows(r.rows)
      },
      (e) => {
        if (!controller.signal.aborted) fail(errorMessage(e))
      }
    )
    return () => controller.abort()
  }, [selected, projectId, configId, refresh])
  useEffect(() => {
    filter.current?.focus()
  }, [selected])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, rows])
  const reason = !installed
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
            value={selected}
            onKeyDown={(e) => moveFocus(e, e.currentTarget, 'button', true, true)}
          >
            {engines.map((name) => (
              <button
                aria-pressed={name === selected}
                key={name}
                disabled={busy}
                onClick={() => {
                  if (name === selected) return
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
            disabled={busy || (!rows && !error)}
            onClick={() => reload(refresh + 1)}
          >
            <RefreshCw />
          </button>
        </div>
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
          {matching?.map((r) => (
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
      </section>
    </Dialog>
  )
}
