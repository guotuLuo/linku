import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from './api'
import { Dialog, Banner, Emblem } from './ui'
import { ModelPicker, defaults, Quota } from './providers'
import {
  errorMessage,
  type Snapshot,
  type Thread,
  type ModelRow,
  type Result,
  type Perform,
  type Usage,
} from '../shared/contracts'

export function Handoff({
  data,
  thread,
  index,
  open,
  close,
  perform,
}: {
  perform: Perform
  data: Snapshot
  thread: Thread
  index: number
  open: (id: string) => void
  close: () => void
}) {
  const targets = data.engines.filter((e) => e.found && e.name !== thread.engine)
  const [to, choose] = useState(targets[0]?.name),
    [choice, model] = useState(defaults(to))
  const [included, include] = useState([index]),
    [error, fail] = useState(''),
    [pending, wait] = useState(false)
  const turns = thread.pairs.slice(0, index + 1)
  const build = (ids: number[]) =>
    turns
      .map((p, i) => (ids.includes(i) ? '问题：' + p.q + '\n回复：' + p.a : ''))
      .filter(Boolean)
      .join('\n\n')
  const [value, edit] = useState(() => build([index])),
    [edited, mark] = useState(false)
  return (
    <Dialog title="交给其他 Agent" close={close}>
      <section className="fields">
        <div className="inline choices">
          {targets.map((e) => (
            <button
              key={e.name}
              aria-pressed={e.name === to}
              onClick={() => {
                choose(e.name)
                model(defaults(e.name))
              }}
            >
              {e.name}
            </button>
          ))}
          {to && (
            <ModelPicker key={to} engine={to} value={choice} onChange={model} disabled={pending} compact />
          )}
        </div>
        {!to && <small>请先连接其他引擎</small>}
        <details>
          <summary>选取历史 · {included.length} 轮</summary>
          <div className="pickList">
            {turns.map(
              (p, i) =>
                p.status === 'done' && (
                  <label className="pinLine" key={i}>
                    <input
                      disabled={edited}
                      type="checkbox"
                      checked={included.includes(i)}
                      onChange={(e) => {
                        const next = e.target.checked ? [...included, i] : included.filter((x) => x !== i)
                        include(next)
                        edit(build(next))
                      }}
                    />
                    <span className="clip">{p.q}</span>
                  </label>
                )
            )}
          </div>
        </details>
        <label className="field">
          接力草稿 · {value.length}/4000
          <textarea
            rows={9}
            value={value}
            onChange={(e) => {
              mark(true)
              edit(e.target.value)
            }}
          />
        </label>
        <small>仅复制预览中的文字到独立会话。发送前请移除敏感信息。文件夹、附件和工具权限不会转移。</small>
        <Banner error={error} />
      </section>
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={!to || !choice.configId || pending || !value.trim() || value.length > 4000}
          onClick={async () => {
            wait(true)
            try {
              const res = await perform('handoff', {
                id: thread.id,
                engine: to,
                configId: choice.configId,
                model: choice.model,
                serviceTier: choice.serviceTier,
                text: value,
                confirm: true,
              })
              close()
              if (res) open(res.id)
            } catch (e) {
              fail(errorMessage(e))
              wait(false)
            }
          }}
        >
          创建接力草稿
        </button>
      </footer>
    </Dialog>
  )
}
export function ContextMeter({ usage }: { usage?: Usage }) {
  if (!usage?.context || usage.occupied === undefined) return null
  const percent = Math.min(100, Math.round((100 * usage.occupied) / usage.context))
  return (
    <small
      className="meter"
      title={'最近一次上下文 ' + usage.occupied.toLocaleString() + ' / ' + usage.context.toLocaleString()}
    >
      <progress value={percent} max={100} />
      {percent}%
    </small>
  )
}
const periods = ['日', '周', '月']
const dimensions = ['模型', '项目', '账号配置', '引擎']
export function UsagePanel({ data }: { data: Snapshot }) {
  const [period, set] = useState(0),
    [group, groupBy] = useState(0),
    [offset, move] = useState(0)
  const entries = useMemo(
    () =>
      data.threads.flatMap((t) =>
        t.pairs
          .filter((p) => !p.inherited && p.usage?.total)
          .map((p) => ({
            at: p.at,
            usage: p.usage!,
            labels: [
              p.actualModel || p.model || p.baseModel || '默认模型',
              data.projects.find((f) => f.id === t.projectId)?.name || '项目外',
              t.engine + ' · ' + (p.configLabel || t.configId || '默认'),
              t.engine,
            ],
          }))
      ),
    [data.threads, data.projects]
  )
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (period === 2) start.setMonth(start.getMonth() + offset, 1)
  else start.setDate(start.getDate() + (period === 1 ? -((start.getDay() + 6) % 7) + 7 * offset : offset))
  const end = new Date(start)
  if (period === 2) end.setMonth(end.getMonth() + 1)
  else end.setDate(end.getDate() + (period === 1 ? 7 : 1))
  const groups = new Map<string, number>()
  let total = 0,
    input = 0,
    output = 0,
    cached = 0
  for (const e of entries)
    if (e.at >= +start && e.at < +end) {
      const tag = e.labels[group]
      groups.set(tag, (groups.get(tag) || 0) + e.usage.total)
      total += e.usage.total
      input += e.usage.input
      output += e.usage.output
      cached += e.usage.cached
    }
  return (
    <section className="settingsGroup">
      <h2>Token 用量</h2>
      <div className="usageSummary settingsCard">
        <div className="usageToolbar">
          <div className="segments" role="group" aria-label="统计周期">
            {periods.map((p, i) => (
              <button
                key={p}
                aria-pressed={i === period}
                onClick={() => {
                  move(0)
                  set(i)
                }}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="usageDate">
            <button className="icon" aria-label={'上一' + periods[period]} onClick={() => move(offset - 1)}>
              <ChevronLeft />
            </button>
            <small>
              {start.toLocaleDateString('zh-CN')}
              {period === 1 ? ' 起' : ''}
            </small>
            <button
              className="icon"
              aria-label={'下一' + periods[period]}
              disabled={!offset}
              onClick={() => move(offset + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
        <div className="usageTotal">
          <strong>
            {total.toLocaleString()} <span>tokens</span>
          </strong>
          <small>
            <span>输入 {input.toLocaleString()}</span>
            <span>输出 {output.toLocaleString()}</span>
            <span>缓存 {cached.toLocaleString()}</span>
          </small>
        </div>
        <div className="segments" role="group" aria-label="用量分组">
          {dimensions.map((d, i) => (
            <button key={d} aria-pressed={group === i} onClick={() => groupBy(i)}>
              {d}
            </button>
          ))}
        </div>
        {groups.size > 0 && (
          <div className="usageBreakdown">
            {[...groups]
              .sort((a, b) => b[1] - a[1])
              .map(([name, n]) => (
                <div className="usageRow" key={name}>
                  <span className="clip" title={name}>
                    {name}
                  </span>
                  <progress aria-label={name} value={n} max={total} />
                  <small>{n.toLocaleString()}</small>
                </div>
              ))}
          </div>
        )}
        <small>含已归档会话，分叉前的历史用量只计算一次。</small>
      </div>
    </section>
  )
}

export function EnginePanel({ data }: { data: Snapshot }) {
  const [info, update] = useState<Result<'diagnose'>>(),
    [rows, list] = useState<ModelRow[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const check = async (id?: string) => {
    wait(true)
    fail('')
    try {
      if (id) {
        const row = await api('subscription', { configId: id })
        list(rows.map((r) => (r.id === id ? row : r)))
      } else {
        update(await api('diagnose', {}))
        if (data.engines.some((e) => e.name === 'Codex' && e.found))
          list((await api('catalog', { engine: 'Codex' })).rows.filter((r) => r.native))
      }
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="settingsGroup">
      <div className="settingsHeading">
        <h2>本机引擎</h2>
        <button className="outline" disabled={busy} onClick={() => check()}>
          {busy ? '检测中…' : '检测版本与配置'}
        </button>
      </div>
      <div className="settingsCard">
        {data.engines.map((e) => {
          const detail = info?.find((row) => row.name === e.name)
          return (
            <div key={e.name} className="prefRow">
              <div>
                <Emblem name={e.name} />
                {detail && (
                  <small>
                    {detail.version} · {detail.profiles} 个配置 · {detail.models} 个模型
                  </small>
                )}
              </div>
              <span className={e.found ? 'ok' : 'muted'}>{e.found ? '已检测到' : '未找到'}</span>
            </div>
          )
        })}
        {!data.engines.length && <small className="archiveEmpty">暂无可用引擎</small>}
        {rows.map((r) => (
          <div className="settingsStack" key={r.id}>
            <div className="spread">
              {r.label}
              <button className="outline" disabled={busy} onClick={() => check(r.id)}>
                查看额度
              </button>
            </div>
            {r.checkedAt && <Quota row={r} />}
          </div>
        ))}
        <Banner error={error} />
      </div>
    </section>
  )
}
