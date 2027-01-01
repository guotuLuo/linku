import { ChoiceGroup } from './motion'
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
} from '../shared/contracts'

export function Handoff({
  data,
  thread,
  index,
  mode = 'agent',
  delegate,
  open,
  close,
  perform,
}: {
  perform: Perform
  data: Snapshot
  thread: Thread
  index: number
  mode?: 'agent' | 'summary' | 'project'
  delegate?: { engine: Thread['engine']; text: string }
  open: (id: string) => void
  close: () => void
}) {
  const targets = data.engines
    .filter((e) => e.found)
    .sort((a, b) => Number(a.name === thread.engine) - Number(b.name === thread.engine))
  const original = thread.pairs.at(-1)
  const [to, choose] = useState(delegate?.engine || (mode === 'agent' ? targets[0]?.name : thread.engine))
  const [review, reviewOnly] = useState(!!delegate)
  const [choice, model] = useState(
    to === thread.engine
      ? {
          configId: thread.configId || 'default',
          model: original?.model || '',
          base: original?.baseModel,
          serviceTier: original?.serviceTier,
        }
      : defaults(to)
  )
  const [destination, place] = useState(
    mode === 'summary' || delegate
      ? thread.projectId || ''
      : mode === 'project' && !thread.projectId
        ? data.projects[0]?.id || ''
        : ''
  )
  const [included, include] = useState(
      mode === 'summary'
        ? thread.pairs
            .map((p, i) => (p.status === 'done' && p.context !== false ? i : -1))
            .filter((i) => i >= 0)
            .slice(-8)
        : [index]
    ),
    [error, fail] = useState(''),
    [pending, wait] = useState(false)
  const turns = thread.pairs.slice(0, index + 1)
  const build = (ids: number[]) =>
    turns
      .map((p, i) => (ids.includes(i) ? '问题：' + p.q + '\n回复：' + p.a : ''))
      .filter(Boolean)
      .join('\n\n')
  const summarize = (ids: number[]) => {
    const limit = Math.max(80, Math.floor(3300 / Math.max(1, ids.length)))
    return (
      '会话摘要 · ' +
      thread.title +
      '\n' +
      ids
        .map((i) => {
          const p = turns[i]
          const body = p.a.replace(/\x60{3}[\s\S]*?\x60{3}/g, '[代码]').trim()
          const content =
            body.length <= limit
              ? body
              : body.slice(0, Math.floor(limit / 2)) + ' … ' + body.slice(-Math.floor(limit / 2))
          return '· ' + p.q.slice(0, 65) + '\n' + content
        })
        .join('\n\n')
    )
  }
  const [value, edit] = useState(() =>
      delegate
        ? [
            delegate.text,
            '请只读审阅，列出具体问题和验证建议。',
            build([index]).slice(0, 1800),
            ...(turns[index]?.tools || []).slice(-6).map((t) => [t.label, t.status, t.exit].join(' ')),
          ].join('\n')
        : mode === 'summary'
          ? summarize(included)
          : build(included)
    ),
    [edited, mark] = useState(false)
  return (
    <Dialog
      title={
        mode === 'summary'
          ? '摘要续聊'
          : mode === 'project'
            ? thread.projectId
              ? '转为普通会话'
              : '转为项目会话'
            : '交给其他 Agent'
      }
      close={close}
    >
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
        {mode === 'agent' && (
          <label className="pinLine">
            <input
              type="checkbox"
              checked={review}
              onChange={(e) => {
                reviewOnly(e.target.checked)
                if (e.target.checked) place(thread.projectId || '')
              }}
            />
            只读审阅 · 完成后可反馈给 {thread.engine}
          </label>
        )}
        {!to && <small>请先连接其他引擎</small>}
        <div className="inline">
          <select
            className="dest"
            disabled={review}
            aria-label="目标项目"
            value={destination}
            onChange={(e) => place(e.target.value)}
          >
            <option value="">普通会话</option>
            {data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {data.canBrowse && !review && (
            <button
              disabled={pending}
              onClick={async () => {
                const result = await perform('add-project', {})
                if (result?.id) place(result.id)
              }}
            >
              选择文件夹
            </button>
          )}
        </div>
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
        <div className="inline transferParts">
          <button
            disabled={!included.length}
            onClick={() => {
              mark(false)
              edit(summarize(included))
            }}
          >
            提取摘要
          </button>
          <button
            onClick={() => {
              mark(false)
              edit(build(included))
            }}
          >
            恢复原文
          </button>
          {turns.some((p) => p.plan) && (
            <button
              onClick={() => {
                mark(true)
                edit(value + '\n计划\n' + turns.filter((p) => p.plan).at(-1)?.a)
              }}
            >
              附加计划
            </button>
          )}
          {turns[index]?.review && (
            <button
              disabled={pending}
              onClick={async () => {
                const diff = await perform('review', { id: thread.id, index })
                if (diff) {
                  mark(true)
                  edit(
                    (v) =>
                      v +
                      '\n变更摘录\n' +
                      diff.files
                        .map(
                          (f) =>
                            f.name +
                            ' +' +
                            f.plus +
                            ' −' +
                            f.minus +
                            '\n' +
                            f.lines
                              .filter((l) => /^[+-]/.test(l))
                              .slice(0, 15)
                              .join('\n')
                        )
                        .join('\n')
                        .slice(0, 2800)
                  )
                }
              }}
            >
              附加变更
            </button>
          )}
          {turns[index]?.tools?.length ? (
            <button
              onClick={() => {
                mark(true)
                edit(
                  value +
                    '\n执行记录\n' +
                    turns[index].tools
                      ?.map((t) =>
                        [t.label, t.detail, t.status, t.exit != null ? '退出码 ' + t.exit : '', t.reason]
                          .filter(Boolean)
                          .join(' ')
                      )
                      .join('\n')
                )
              }}
            >
              附加执行结果
            </button>
          ) : null}
        </div>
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
        <small>
          只复制预览文字，摘要在本机摘取。核对目标配置并移除敏感内容后手动发送。附件、编辑权限不会转移。
        </small>
        <Banner error={error} />
      </section>
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            (mode === 'project' && !thread.projectId && !destination) ||
            !to ||
            !choice.configId ||
            pending ||
            !value.trim() ||
            value.length > 4000
          }
          onClick={async () => {
            wait(true)
            try {
              const res = await perform('handoff', {
                id: thread.id,
                engine: to,
                reviewAt: review ? turns[index]?.at : undefined,
                projectId: destination || undefined,
                configId: choice.configId,
                model: choice.model,
                serviceTier: choice.serviceTier,
                text: value,
                confirm: true,
              })
              if (res) {
                close()
                open(res.id)
              } else {
                fail('创建失败，请核对项目锁定和目标配置。')
                wait(false)
              }
            } catch (e) {
              fail(errorMessage(e))
              wait(false)
            }
          }}
        >
          {mode === 'agent' ? '创建接力草稿' : '创建会话草稿'}
        </button>
      </footer>
    </Dialog>
  )
}
export function ContextMeter({
  usage,
  open,
}: {
  usage?: { context?: number; occupied?: number }
  open: () => void
}) {
  const percent =
    usage?.context && usage.occupied !== undefined
      ? Math.min(100, Math.round((100 * usage.occupied) / usage.context))
      : undefined
  return (
    <button
      className="icon contextGauge"
      title={percent === undefined ? '上下文与能力' : '最近一次上下文 · ' + percent + '%'}
      aria-label="上下文与能力"
      onClick={open}
    >
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2">
        <circle
          cx="10"
          cy="10"
          r="7"
          opacity={percent === undefined ? 0.65 : 0.25}
          strokeDasharray={percent === undefined ? '2.5 2' : undefined}
        />
        {percent !== undefined && (
          <circle
            cx="10"
            cy="10"
            r="7"
            pathLength="100"
            strokeDasharray={percent + ' 100'}
            transform="rotate(-90 10 10)"
          />
        )}
      </svg>
    </button>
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
          <ChoiceGroup value={period} className="segments" role="group" aria-label="统计周期">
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
          </ChoiceGroup>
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
        <ChoiceGroup value={group} className="segments" role="group" aria-label="用量分组">
          {dimensions.map((d, i) => (
            <button key={d} aria-pressed={group === i} onClick={() => groupBy(i)}>
              {d}
            </button>
          ))}
        </ChoiceGroup>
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
