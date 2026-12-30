import { useState } from 'react'
import { BookPlus } from 'lucide-react'
import { Dialog, Banner } from './ui'
import { api } from './api'
import {
  errorMessage,
  type Snapshot,
  type EditableAgent,
  type InboxTicket,
  type Perform,
} from '../shared/contracts'
export function Publish({ q, a, data }: { q: string; a: string; data: Snapshot }) {
  const targets = data.agents.filter((x): x is EditableAgent => !!x.edit)
  const [shown, show] = useState(false),
    [target, choose] = useState<EditableAgent>(),
    [question, ask] = useState(''),
    [answer, edit] = useState(''),
    [error, fail] = useState(''),
    [confirm, check] = useState(false),
    [pending, wait] = useState(false),
    [name, title] = useState(''),
    [done, saved] = useState(false)
  async function submit() {
    if (!confirm) return check(true)
    wait(true)
    try {
      if (target)
        await api('publish', { question, answer, agent: target.id, revision: target.revision, confirm: true })
      else
        await api('agent', {
          engine: 'DSH',
          title: name,
          about: question.slice(0, 96),
          qa: [[question, answer]],
          category: 'own',
          team: false,
          support: false,
          auto: false,
        })
      show(false)
      saved(true)
    } catch (e) {
      fail(errorMessage(e))
      check(false)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        title="整理为知识"
        className="icon"
        onClick={() => {
          ask(q)
          edit(a)
          choose(targets[0])
          fail('')
          check(false)
          show(true)
        }}
      >
        <BookPlus />
      </button>
      {done && <small>已收录</small>}
      {shown && (
        <Dialog title="整理为知识" close={() => show(false)}>
          <section className="fields">
            <label className="field">
              保存到
              <select
                disabled={confirm}
                value={target?.id || ''}
                onChange={(e) => choose(targets.find((t) => t.id === e.target.value))}
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
                <option value="">新建私人助手</option>
              </select>
            </label>
            {!target && (
              <input
                placeholder="助手名称"
                maxLength={28}
                value={name}
                disabled={confirm}
                onChange={(e) => title(e.target.value)}
              />
            )}
            <label className="field">
              标准问题 · {question.length}/300
              <textarea rows={2} readOnly={confirm} value={question} onChange={(e) => ask(e.target.value)} />
            </label>
            <label className="field">
              标准回答 · {answer.length}/3000
              <textarea rows={7} readOnly={confirm} value={answer} onChange={(e) => edit(e.target.value)} />
            </label>
            <div className="notice">
              {[
                target?.team ? '团队' + (target.teamAuto === false ? '逐条确认' : '自动匹配') : '',
                target?.support ? '客服' + (target.auto ? '自动匹配' : '逐条确认') : '',
              ]
                .filter(Boolean)
                .join(' · ') || '仅自己可见'}
            </div>
            <Banner error={error} />
          </section>
          <footer>
            <button onClick={() => (confirm ? check(false) : show(false))}>
              {confirm ? '返回编辑' : '取消'}
            </button>
            <button
              className="primary"
              disabled={
                pending ||
                !question.trim() ||
                question.length > 300 ||
                !answer.trim() ||
                answer.length > 3000 ||
                (!target && !name.trim())
              }
              onClick={submit}
            >
              {confirm ? '确认收录' : '预览范围'}
            </button>
          </footer>
        </Dialog>
      )}
    </>
  )
}
export function Transfer({ t, perform }: { t: InboxTicket; perform: Perform }) {
  const [selected, choose] = useState('')
  const target = t.destinations?.find((d) => d.id === selected)
  if (!t.destinations?.length) return null
  return (
    <details className="statBlock">
      <summary>转派给其他助手</summary>
      <small>仅共享原问题和提问者名称，当前草稿会清空。</small>
      <div className="inline">
        <select value={selected} onChange={(e) => choose(e.target.value)}>
          <option value="">选择接收助手</option>
          {t.destinations.map((d) => (
            <option value={d.id} key={d.id}>
              {d.title}
            </option>
          ))}
        </select>
        <button
          className="outline"
          disabled={!target}
          onClick={() =>
            target &&
            perform('transfer', {
              id: t.id,
              revision: t.revision,
              agent: target.id,
              targetRevision: target.revision,
            })
          }
        >
          确认转派
        </button>
      </div>
    </details>
  )
}
