import { useEffect, useState } from 'react'
import { Dialog, Banner } from './ui'
import { api } from './api'
import { errorMessage, type Project, type ChangeSet, type Thread, type Perform } from '../shared/contracts'
import { Patch } from './projects'
export function ReviewTurn({
  thread,
  index,
  close,
  comment,
  perform,
}: {
  thread: Thread
  index: number
  close: () => void
  comment: (s: string) => void
  perform: Perform
}) {
  const [delta, set] = useState<ChangeSet>(),
    [error, fail] = useState(''),
    [selected, select] = useState<string[]>([]),
    [confirm, ask] = useState(false)
  const [block, choose] = useState<{ file: string; hunk: number; action: 'accept' | 'reject' }>()
  const [waiting, wait] = useState(false)
  const turn = thread.pairs[index]
  const decide = async (d: NonNullable<typeof block>) => {
    if (waiting) return
    wait(true)
    fail('')
    select([])
    ask(false)
    const result = await perform('review', { id: thread.id, index, confirm: turn.review?.id, decision: d })
    if (result) set(result)
    else fail('未处理此变更，请确认文件未被其他操作修改。')
    choose(undefined)
    wait(false)
  }
  useEffect(() => {
    api('review', { id: thread.id, index }).then(set, (e) => fail(errorMessage(e)))
  }, [thread.id, index])
  return (
    <Dialog title={'第 ' + (index + 1) + ' 轮变更'} close={close}>
      <section className="fields">
        <small>
          本轮期间的文本变化，可能包含外部编辑。点击代码行添加批注。
          {turn.review?.partial ? '扫描已达到上限。' : ''}
        </small>
        <Banner error={error} />
        {delta?.files.map((file) => (
          <div key={file.name}>
            <Patch
              file={file}
              comment={comment}
              decide={(hunk, action) => {
                const d = { file: file.name, hunk, action }
                if (action === 'reject') choose(d)
                else void decide(d)
              }}
            />
            {block?.file === file.name && (
              <div className="blockConfirm">
                <small>将还原第 {block.hunk + 1} 块，其他变更保留。</small>
                <button onClick={() => choose(undefined)}>取消</button>
                <button className="primary" disabled={waiting} onClick={() => decide(block)}>
                  确认拒绝
                </button>
              </div>
            )}
            {!file.note && !file.parts?.some((p) => p.decision) && (
              <label className="pinLine">
                <input
                  type="checkbox"
                  disabled={confirm}
                  checked={selected.includes(file.name)}
                  onChange={(e) =>
                    select(
                      e.target.checked ? [...selected, file.name] : selected.filter((f) => f !== file.name)
                    )
                  }
                />
                回退此文件
              </label>
            )}
          </div>
        ))}
        {delta?.total === 0 && <small>没有可预览的文本变化</small>}
        {confirm && (
          <div className="warning">将还原所选文件并移除本轮新增的所选文件。已发生后续编辑时取消操作。</div>
        )}
      </section>
      <footer>
        <button onClick={() => (confirm ? ask(false) : close())}>取消</button>
        <button
          disabled={!selected.length}
          className="primary"
          onClick={async () => {
            if (!confirm) return ask(true)
            const result = await perform('review', {
              id: thread.id,
              index,
              confirm: turn.review?.id,
              restore: selected,
            })
            if (result) {
              set(result)
              select([])
              ask(false)
            } else close()
          }}
        >
          {confirm ? '确认回退' : '回退所选'}
        </button>
      </footer>
    </Dialog>
  )
}

export function DevPanel({
  project,
  close,
  perform,
  tree,
  quote,
}: {
  project: Project
  close: () => void
  perform: Perform
  tree: (id: string) => void
  quote: (s: string) => void
}) {
  const [tab, change] = useState(project.git ? 'git' : 'shell'),
    [value, update] = useState(''),
    [error, fail] = useState(''),
    [cmd, type] = useState(''),
    [subject, edit] = useState(''),
    [running, wait] = useState(false)
  const [action, confirm] = useState<'commit' | 'push' | 'worktree' | 'branch' | 'switch'>()
  const [branches, loadBranches] = useState<string[]>([]),
    [current, select] = useState(''),
    [name, rename] = useState('')
  const [files, list] = useState<ChangeSet>()
  const projectId = project.id
  const status = async () => {
    const [res, changes] = await Promise.all([
      api('git', { projectId, action: 'status' }),
      api('changes', { projectId }),
    ])
    update(res.text || '')
    list(changes)
    loadBranches(res.branches || [])
    select(res.current || '')
    rename('')
  }
  useEffect(() => {
    update('')
    fail('')
    if (tab === 'git') {
      void status().catch((e) => fail(errorMessage(e)))
      return
    }
    let active = true
    const poll = () =>
      api('terminal', { projectId, action: 'read' }).then(
        (r) => {
          if (active) update(r.text)
        },
        (e) => {
          if (active) fail(errorMessage(e))
        }
      )
    void poll()
    const id = setInterval(poll, 900)
    return () => {
      active = false
      clearInterval(id)
    }
  }, [tab, projectId])
  const git = async (
    op: 'stage' | 'unstage' | 'commit' | 'worktree' | 'push' | 'switch' | 'branch',
    arg?: string
  ) => {
    wait(true)
    fail('')
    try {
      const r = await (['worktree', 'branch', 'switch'].includes(op) ? perform : api)('git', {
        projectId,
        action: op,
        value: arg,
        confirm: projectId,
      })
      if (!r) return fail('Git 操作未成功，请检查仓库状态及身份配置')
      if (r.id) {
        tree(r.id)
        close()
        return
      }
      await status()
      edit('')
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      confirm(undefined)
      wait(false)
    }
  }
  return (
    <Dialog title={project.name} close={close}>
      <section className="fields">
        <div className="inline choices">
          {project.git && (
            <button aria-pressed={tab === 'git'} onClick={() => change('git')}>
              Git
            </button>
          )}
          <button aria-pressed={tab === 'shell'} onClick={() => change('shell')}>
            本机终端
          </button>
        </div>
        <Banner error={error} />
        <pre
          className="console"
          ref={(el) => {
            if (el && tab === 'shell') el.scrollTop = el.scrollHeight
          }}
        >
          {value || project.dir}
        </pre>
        {tab === 'git' ? (
          <>
            <div className="inline">
              <select
                aria-label="本地分支"
                disabled={running || !!action}
                value={current}
                onChange={(e) => {
                  rename(e.target.value)
                  confirm('switch')
                }}
              >
                {!current && <option value="">HEAD</option>}
                {branches.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
              <input
                disabled={running || !!action}
                value={name}
                maxLength={150}
                placeholder="新分支名称"
                onChange={(e) => rename(e.target.value)}
              />
              <button disabled={!name || !!action} onClick={() => confirm('branch')}>
                新建分支
              </button>
            </div>
            <div className="pickList">
              {files?.files.map((f) => (
                <div className="inline" key={f.name}>
                  <span className="grow clip">{f.name}</span>
                  <button disabled={running || !!action} onClick={() => git('unstage', f.name)}>
                    取消暂存
                  </button>
                  <button
                    disabled={running || !!action}
                    title="暂存文件"
                    onClick={() => git('stage', f.name)}
                  >
                    暂存
                  </button>
                </div>
              ))}
            </div>
            <input placeholder="提交说明" value={subject} onChange={(e) => edit(e.target.value)} />
            {action ? (
              <div className="inline">
                <strong>
                  {
                    {
                      switch: '切换到 ' + name + '？',
                      branch: '创建并切换到 ' + name + '？',
                      commit: '提交全部已暂存内容？',
                      worktree: '从 HEAD 创建独立分支和同级目录？',
                      push: '推送当前分支到已配置的上游？',
                    }[action]
                  }
                </strong>
                <button onClick={() => confirm(undefined)}>取消</button>
                <button
                  className="primary"
                  disabled={running}
                  onClick={() => git(action, action === 'switch' || action === 'branch' ? name : subject)}
                >
                  确认
                </button>
              </div>
            ) : (
              <div className="inline">
                <button className="outline" onClick={() => confirm('worktree')}>
                  新建工作树
                </button>
                <span className="grow" />
                <button onClick={() => confirm('push')}>推送</button>
                <button className="primary" disabled={!subject.trim()} onClick={() => confirm('commit')}>
                  提交
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <form
              className="inline"
              onSubmit={async (e) => {
                e.preventDefault()
                if (!cmd.trim()) return
                try {
                  update(
                    (await api('terminal', { projectId, action: 'send', confirm: projectId, command: cmd }))
                      .text
                  )
                  type('')
                } catch (e) {
                  fail(errorMessage(e))
                }
              }}
            >
              <input
                aria-label="本机命令"
                placeholder="在本机执行命令"
                value={cmd}
                onChange={(e) => type(e.target.value)}
              />
              <button className="primary">执行</button>
            </form>
            <div className="inline">
              <button
                onClick={() =>
                  perform('terminal', { projectId, action: 'stop', confirm: projectId }).then(() =>
                    update('')
                  )
                }
              >
                关闭终端
              </button>
              <button disabled={!value} onClick={() => quote(value.slice(-2000))}>
                引用末尾输出
              </button>
            </div>
          </>
        )}
      </section>
    </Dialog>
  )
}
