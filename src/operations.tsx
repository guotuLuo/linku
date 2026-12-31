import { useState } from 'react'
import { Circle, Check, LoaderCircle, ArrowUpRight, ListChecks } from 'lucide-react'
import type { PlanStep, InputRequest, Snapshot, Thread, Save, Activity } from '../shared/contracts'
import { errorMessage } from '../shared/contracts'
import { Banner, Dialog, EngineIcon } from './ui'

export function Plan({ steps, live }: { steps?: PlanStep[]; live?: boolean }) {
  if (!steps?.length) return null
  return (
    <details className="stepList" open={live}>
      <summary>
        <ListChecks /> 执行计划{' '}
        <small>
          {steps.filter((p) => p.status === 'completed').length} / {steps.length}
        </small>
      </summary>
      {steps.map((p, i) => (
        <div key={i} className={p.status}>
          {p.status === 'completed' ? (
            <Check />
          ) : p.status === 'inProgress' && live ? (
            <LoaderCircle className="spin" />
          ) : (
            <Circle />
          )}
          {p.step}
        </div>
      ))}
    </details>
  )
}

export function QuestionCard({
  input,
  send,
}: {
  input: InputRequest
  send: (answers: string[]) => Promise<unknown>
}) {
  const [values, set] = useState<string[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  async function submit(a: string[]) {
    if (busy) return
    wait(true)
    try {
      await send(a)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="questions">
      {input.questions.map((q, i) => {
        const select = (s: string) => set((old) => Object.assign([...old], { [i]: s }))
        return (
          <div key={q.id}>
            <small>{q.header}</small>
            <strong>{q.question}</strong>
            {q.options?.map((opt, k) => (
              <button
                key={k}
                className="optionRow"
                aria-pressed={values[i] === opt.label}
                onClick={() => select(opt.label)}
              >
                {values[i] === opt.label ? <Check /> : <Circle />}
                <span>
                  {opt.label}
                  <small>{opt.description}</small>
                </span>
              </button>
            ))}
            {(!q.options?.length || q.isOther) && (
              <input
                placeholder="输入回答"
                maxLength={2000}
                value={values[i] || ''}
                onChange={(e) => select(e.target.value)}
              />
            )}
          </div>
        )
      })}
      <Banner error={error} />
      <div className="actions">
        <button disabled={busy} onClick={() => submit([])}>
          跳过
        </button>
        <button
          className="primary"
          disabled={busy || input.questions.some((_, i) => !values[i]?.trim())}
          onClick={() => submit(values)}
        >
          回答并继续
        </button>
      </div>
    </section>
  )
}

export function taskList(data: Snapshot) {
  return data.threads
    .flatMap((t) => {
      const head = t.queue?.[0]
      const p =
          t.pairs.at(-1) ??
          (head?.waiting
            ? { at: head.at, status: 'busy' as const, tools: undefined, review: undefined }
            : undefined),
        job = data.activity[t.id]
      if (t.archived || !p) return []
      const group =
        job?.approval || job?.input || t.paused
          ? 0
          : job || p.status === 'busy' || t.queue?.length
            ? 1
            : t.seenAt === 0 || (t.interrupted && t.seenAt !== p.at)
              ? p.status === 'error'
                ? 0
                : 2
              : -1
      return group < 0 ? [] : [{ t, p, job, group }]
    })
    .sort((a, b) => a.group - b.group || b.p.at - a.p.at)
}
function Controls({ save, t, job, at }: { save: Save; t: Thread; job: Activity; at: number }) {
  const [message, edit] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  async function run(fn: () => Promise<unknown>) {
    wait(true)
    fail('')
    try {
      await fn()
      edit('')
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  const a = job.approval,
    p = t.pairs.at(-1)!
  return (
    <>
      {job.input && (
        <QuestionCard
          key={job.input.requestId}
          input={job.input}
          send={(answers) => save('answer', { id: t.id, at, requestId: job.input!.requestId, answers })}
        />
      )}
      {a && (
        <section className="questions">
          <strong>{a.kind === 'file' ? '修改文件' : '执行命令'}</strong>
          <small>{a.reason}</small>
          <pre className="console">{a.detail}</pre>
          <div className="actions">
            {[false, true].map((allow) => (
              <button
                className={allow ? 'primary' : ''}
                disabled={busy}
                key={String(allow)}
                onClick={() => run(() => save('approve-tool', { id: t.id, requestId: a.requestId, allow }))}
              >
                {allow ? '仅允许此次' : '拒绝'}
              </button>
            ))}
          </div>
        </section>
      )}
      {!job.input && !a && job.canSteer && (
        <div className="spread">
          <input
            maxLength={4000}
            value={message}
            onChange={(e) => edit(e.target.value)}
            placeholder="补充当前任务要求"
          />
          <button
            className="outline"
            disabled={!message.trim() || busy}
            onClick={() =>
              run(() =>
                save('queue', {
                  id: t.id,
                  action: 'steer',
                  previousAt: at,
                  text: message,
                  context: p.context,
                  write: p.write,
                  plan: p.plan,
                })
              )
            }
          >
            引导
          </button>
        </div>
      )}
      <Banner error={error} />
      <button disabled={busy} className="text" onClick={() => run(() => save('stop', { id: t.id }))}>
        停止任务
      </button>
    </>
  )
}
export function TaskDesk({
  rows,
  data,
  save,
  close,
  open,
}: {
  rows: ReturnType<typeof taskList>
  data: Snapshot
  save: Save
  close: () => void
  open: (id: string, review: boolean) => void
}) {
  const [error, fail] = useState('')
  return (
    <Dialog title="任务中心" close={close}>
      <section className="fields taskDesk">
        <Banner error={error} />
        {!rows.length && <small>没有待处理的任务</small>}
        {rows.map(({ t, p, job, group }, i) => (
          <div key={t.id}>
            {group !== rows[i - 1]?.group && <h3>{['等我处理', '进行中', '待验收'][group]}</h3>}
            <article>
              <button className="taskTitle" onClick={() => open(t.id, false)}>
                <EngineIcon name={t.engine} />
                <span className="clip">{t.title}</span>
                <ArrowUpRight />
              </button>
              <small>
                {data.projects.find((x) => x.id === t.projectId)?.name || '项目外'} · {t.engine} ·{' '}
                {job?.approval
                  ? '待审批'
                  : job?.phase === 'waitingWriter'
                    ? '等待 Codex 释放会话'
                    : job?.input
                      ? '待回答'
                      : t.paused
                        ? '队列已暂停'
                        : t.queue?.[0]?.waiting
                          ? '等待项目空闲'
                          : job?.compacting
                            ? '压缩中'
                            : p.status === 'busy'
                              ? p.tools?.at(-1)?.label || '运行中'
                              : t.interrupted
                                ? '已中断'
                                : p.status === 'error'
                                  ? '已停止或失败'
                                  : '已完成'}
                {t.queue?.length ? ' · 排队 ' + t.queue.length : ''}
              </small>
              <Plan steps={job?.steps} />
              {job ? (
                <Controls key={p.at} {...{ save, t, job }} at={p.at} />
              ) : (
                <div className="inline">
                  {!!p.review?.count && (
                    <button className="outline" onClick={() => open(t.id, true)}>
                      审阅 {p.review.count} 个文件
                    </button>
                  )}
                  {t.queue?.length ? (
                    <button onClick={() => open(t.id, false)}>处理队列</button>
                  ) : (
                    <button
                      className="text"
                      onClick={() =>
                        save('acknowledge', { id: t.id, at: p.at }).catch((e) => fail(errorMessage(e)))
                      }
                    >
                      标为已处理
                    </button>
                  )}
                </div>
              )}
            </article>
          </div>
        ))}
      </section>
    </Dialog>
  )
}
