import { ChoiceGroup } from './motion'
import { useEffect, useState } from 'react'
import { api } from './api'
import { defaults, ModelPicker, type ReasoningOptions } from './providers'
import { Switch, Banner, EngineIcon } from './ui'
import {
  type Engine,
  type Snapshot,
  type Save,
  type Preset,
  type Capabilities,
  type ModelChoice,
  type Effort,
  isEffort,
  errorMessage,
} from '../shared/contracts'

export function preferred(data: Snapshot, engine: Engine, projectId?: string, configId?: string) {
  const matches = (x: Preset) => x.engine === engine && (!configId || x.configId === configId)
  return (
    (projectId && data.presets?.find((x) => x.projectId === projectId && matches(x))) ||
    data.presets
      ?.slice()
      .reverse()
      .find((x) => !x.projectId && matches(x))
  )
}

export function Profiles({ data, save }: { data: Snapshot; save: Save }) {
  const [folder, select] = useState(''),
    [engine, pick] = useState<Engine>(data.engines.find((e) => e.found)?.name || 'Codex')
  const projectId = folder || undefined
  const current = preferred(data, engine, projectId)
  return (
    <section className="settingsGroup">
      <h2>模型与工具</h2>
      <div className="opsBox settingsCard">
        <label className="prefRow">
          应用范围
          <select
            aria-label="应用范围"
            value={folder}
            onChange={(e) => {
              select(e.target.value)
              const v = data.presets?.find((x) => x.projectId === e.target.value)
              if (v) pick(v.engine)
            }}
          >
            <option value="">账号默认值</option>
            {data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <ChoiceGroup value={engine} className="segments profileTabs">
          {data.engines.map((e) => (
            <button key={e.name} aria-pressed={engine === e.name} onClick={() => pick(e.name)}>
              <EngineIcon name={e.name} />
              {e.name}
            </button>
          ))}
        </ChoiceGroup>
        <ProfileEditor key={folder + engine} {...{ current, engine, data, projectId, save }} />
      </div>
    </section>
  )
}
function ProfileEditor({
  current,
  data,
  projectId,
  engine,
  save,
}: {
  current?: Preset
  data: Snapshot
  projectId?: string
  engine: Engine
  save: Save
}) {
  const [choice, choose] = useState<ModelChoice>(current || defaults(engine)),
    [effort, setEffort] = useState<Effort>(current?.effort || 'default')
  const [cap, show] = useState<Capabilities>(),
    [error, fail] = useState(''),
    [msg, notice] = useState(''),
    [busy, wait] = useState(false)
  const [reason, options] = useState<ReasoningOptions>({})
  const [locked, lock] = useState(!!current?.locked),
    [hidden, hide] = useState(current?.hidden || []),
    [disabled, disable] = useState(current?.disabled || [])
  const configId = choice.configId
  const load = async (probe: boolean) => {
    if (!configId) return
    wait(true)
    fail('')
    try {
      show(await api('capabilities', { engine, configId, projectId, probe }))
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    show(undefined)
    void load(false)
  }, [configId])
  const toggle = (list: string[], name: string) =>
    list.includes(name) ? list.filter((n) => n !== name) : [...list, name]
  const persist = async (remove = false) => {
    wait(true)
    fail('')
    notice('')
    try {
      await save('preset', {
        engine,
        configId,
        model: choice.model,
        serviceTier: choice.serviceTier,
        effort,
        projectId,
        hidden,
        disabled,
        locked,
        remove,
      })
      notice(remove ? '已恢复默认值' : '已保存，新会话使用此配置')
      if (remove) {
        hide([])
        disable([])
        lock(false)
        choose(defaults(engine))
        setEffort('default')
      }
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="prefRow">
        <div>
          配置与模型<small>{choice.label || engine}</small>
        </div>
        <ModelPicker
          {...{ engine }}
          accounts={data.accounts}
          value={choice}
          onReasoning={options}
          disabled={busy}
          onChange={(v) => {
            notice('')
            if (v.configId !== configId) {
              const p = preferred(data, engine, projectId, v.configId)
              hide(p?.hidden || [])
              disable(p?.disabled || [])
              lock(!!p?.locked)
              setEffort(p?.effort || 'default')
              if (p && !v.model) v = p
            }
            choose(v)
          }}
        />
      </div>
      {engine === 'Codex' && (
        <label className="prefRow">
          推理等级
          <select
            value={effort}
            onChange={(e) => {
              const v = e.target.value
              if (isEffort(v)) setEffort(v)
            }}
          >
            <option value="default">跟随配置</option>
            {(reason.efforts || ['low', 'medium', 'high'])
              .filter((v) => v !== 'default')
              .map((v) => (
                <option key={v}>{v}</option>
              ))}
          </select>
        </label>
      )}
      {projectId && <Switch label="锁定项目配置" detail="仅允许此引擎、账号和模型" on={locked} set={lock} />}
      <div className="prefRow">
        <div>
          引擎连接 · {cap?.login}
          <small>{cap?.note || cap?.binary}</small>
        </div>
        <button className="outline" disabled={busy || !configId} onClick={() => load(true)}>
          检测连接
        </button>
      </div>

      {cap && (
        <>
          <details className="capList" open>
            <summary>
              Skills · {cap.skills.length}
              <small>用 $ 或 / 快速选择</small>
            </summary>
            <section>
              {cap.skills.map((s) => (
                <Switch
                  key={s.name}
                  label={s.name}
                  detail={s.source}
                  on={!hidden.includes(s.name)}
                  set={() => {
                    notice('')
                    hide(toggle(hidden, s.name))
                  }}
                />
              ))}
            </section>
          </details>
          <details className="capList" open>
            <summary>
              MCP · {cap.servers.length}
              <small>{engine === 'DSH' ? '由本机 DSH 管理' : '仅在 linku 中生效'}</small>
            </summary>
            <section>
              {cap.servers.map((s) => {
                const desc =
                  (!s.enabled || disabled.includes(s.name) ? '已停用' : s.status || '已配置') +
                  (s.tools !== undefined ? ' · ' + s.tools + ' 个工具' : '')
                return !s.enabled || engine === 'DSH' ? (
                  <div className="prefRow" key={s.name}>
                    {s.name}
                    <small>{desc}</small>
                  </div>
                ) : (
                  <Switch
                    key={s.name}
                    label={s.name}
                    detail={desc}
                    on={!disabled.includes(s.name)}
                    set={() => {
                      notice('')
                      disable(toggle(disabled, s.name))
                    }}
                  />
                )
              })}
            </section>
          </details>
        </>
      )}
      <Banner error={error} />
      <div className="inline saveOps">
        <small className="grow">{msg}</small>
        <button disabled={busy} onClick={() => persist(true)}>
          重置此配置
        </button>
        <button className="primary" disabled={busy || !configId} onClick={() => persist()}>
          保存配置
        </button>
      </div>
    </>
  )
}
