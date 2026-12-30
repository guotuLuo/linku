import { useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { api } from './api'
import { Dialog, Banner } from './ui'
import { Patch, ToolLog } from './projects'
import { errorMessage, type Activity, type Thread, type ChangeSet } from '../shared/contracts'

export function TaskPanel({
  thread,
  job,
  close,
  review,
}: {
  thread: Thread
  job?: Activity
  close: () => void
  review: (i: number) => void
}) {
  const [chosen, choose] = useState<number>(),
    [data, set] = useState<ChangeSet>(),
    [error, fail] = useState('')
  const index = chosen ?? thread.pairs.length - 1,
    pair = thread.pairs[index]
  const live = pair?.status === 'busy' && pair.write
  useEffect(() => {
    let active = true,
      timer = 0
    set(undefined)
    fail('')
    const run = async () => {
      try {
        const value = live
          ? await api('live-review', { id: thread.id })
          : await api('review', { id: thread.id, index })
        if (active) {
          set(value)
          fail('')
        }
      } catch (e) {
        if (active) fail(errorMessage(e))
      } finally {
        if (active && live) timer = window.setTimeout(run, 1800)
      }
    }
    if (live || pair?.review) void run()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [thread.id, index, live, pair?.review?.id])
  return (
    <Dialog title="任务执行" close={close}>
      <section className="fields taskInspect">
        <select value={index} aria-label="查看轮次" onChange={(e) => choose(+e.target.value)}>
          {thread.pairs.map((p, i) => (
            <option key={i} value={i}>
              {i + 1} · {p.q.slice(0, 48)}
            </option>
          ))}
        </select>
        {pair && (
          <>
            <div className="spread">
              <strong>
                {thread.engine} ·{' '}
                {pair.status === 'busy'
                  ? job?.approval
                    ? '等待审批'
                    : '执行中'
                  : pair.status === 'done'
                    ? '已完成'
                    : '已停止或失败'}
              </strong>
              <small>
                {pair.duration ? Math.round(pair.duration / 100) / 10 + ' 秒' : ''}
                {thread.queue?.length ? ' · 排队 ' + thread.queue.length : ''}
              </small>
            </div>
            {job?.approval && pair.status === 'busy' && <button onClick={close}>返回会话处理审批</button>}
            <ToolLog key={index} pair={pair} />
            {live && (
              <div className="inline">
                <LoaderCircle className="spin" />
                实时变更<small>包含任务期间的外部编辑</small>
              </div>
            )}
            <Banner error={error} />
            {data && (data.partial || pair.review?.partial) && <small>快照不完整，部分文件未显示。</small>}
            {data?.files.map((f) => (
              <Patch key={f.name} file={f} />
            ))}
            {data && !data.total && <small>暂无文本变更</small>}
          </>
        )}
      </section>
      <footer>
        {pair?.review && (
          <button className="primary" onClick={() => review(index)}>
            审阅本轮变更
          </button>
        )}
        <button onClick={close}>返回会话</button>
      </footer>
    </Dialog>
  )
}
