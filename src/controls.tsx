import { useState } from 'react'
import { BookOpen, Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { Dialog } from './ui'
import type {
  Snapshot,
  Perform,
  Memory,
  Snippet,
  ModelChoice,
  Engine,
  Thread,
  Project,
  Attachment,
  Activity,
} from '../shared/contracts'
import type { ReasoningOptions } from './providers'

export const commands: Snippet[] = [
  { name: '解释', text: '请结合具体例子逐步解释以下内容。\n' },
  { name: '排障', text: '结合以下现象，区分已验证事实和推测，给出最短验证步骤。\n' },
  { name: '审查', text: '检查本次变更，按影响列出问题、文件位置和复现步骤。' },
  {
    name: '摘要',
    text: '整理这段对话中的目标、已确认结论、限制条件、待办和验证结果，生成一份简短的交接摘要。',
  },
]
export function Notes({
  data,
  project,
  engine,
  choice,
  perform,
  close,
  insert,
}: {
  data: Snapshot
  project?: Project
  engine: Engine
  choice: ModelChoice
  perform: Perform
  close: () => void
  insert: (s: string) => void
}) {
  const [items, set] = useState<(Memory | Snippet)[]>((project ? project.memories : data.snippets) ?? [])
  const [name, title] = useState(''),
    [value, edit] = useState(''),
    [index, choose] = useState(-1)
  const [pending, wait] = useState(false)
  const reset = () => {
    title('')
    edit('')
    choose(-1)
  }
  const save = async (next: (Memory | Snippet)[]) => {
    wait(true)
    const result = project
      ? await perform('memories', { projectId: project.id, items: next as Memory[] })
      : await perform('snippets', { items: next as Snippet[] })
    if (result) {
      set(next)
      reset()
    }
    wait(false)
  }
  const add = () => {
    const old = items[index]
    const row: Memory | Snippet = project
      ? old && 'engine' in old
        ? { ...old, text: value }
        : { engine, configId: choice.configId, enabled: true, text: value }
      : { name: name.trim().replace(/^\//, ''), text: value }
    void save(index < 0 ? [...items, row] : items.map((v, i) => (i === index ? row : v)))
  }
  return (
    <Dialog title={project ? '项目记忆 · ' + project.name : '常用提示词'} close={close}>
      <section className="fields">
        <small>
          {project
            ? '新记忆仅随此项目的 ' +
              engine +
              ' · ' +
              (choice.label || choice.configId) +
              ' 续聊发送。停用后，引擎原有历史仍可能包含它。'
            : '输入 / 快速使用。点选下方内容可插入草稿。'}
        </small>
        <div className="noteList">
          {items.map((item, i) => (
            <div key={i}>
              {'engine' in item && (
                <input
                  type="checkbox"
                  aria-label={'启用记忆 ' + (i + 1)}
                  checked={item.enabled}
                  disabled={pending}
                  onChange={() =>
                    save(items.map((n, j) => (i === j ? { ...item, enabled: !item.enabled } : n)))
                  }
                />
              )}
              <button
                className="entryText"
                onClick={() => {
                  if (project) {
                    choose(i)
                    edit(item.text)
                  } else {
                    close()
                    insert(item.text)
                  }
                }}
              >
                <strong>{'name' in item ? '/' + item.name : item.engine + ' · ' + item.configId}</strong>
                <span>{item.text}</span>
              </button>
              <button
                className="icon"
                title="编辑"
                onClick={() => {
                  choose(i)
                  title('name' in item ? item.name : '')
                  edit(item.text)
                }}
              >
                <Pencil />
              </button>
              <button
                className="icon"
                disabled={pending}
                title="删除"
                onClick={() => save(items.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
        {!project && (
          <input placeholder="指令名" maxLength={32} value={name} onChange={(e) => title(e.target.value)} />
        )}
        <textarea
          className="composeEdit"
          rows={4}
          placeholder={project ? '例如：项目使用 JDK 8，单元测试使用 JUnit 4。' : '提示词内容'}
          maxLength={project ? 2000 : 4000}
          value={value}
          onChange={(e) => edit(e.target.value)}
        />
      </section>
      <footer>
        {index >= 0 && <button onClick={reset}>取消编辑</button>}
        <button
          className="primary"
          disabled={
            pending ||
            !value.trim() ||
            (!project && !name.trim().replace(/^\//, '')) ||
            !!(project && !choice.configId)
          }
          onClick={add}
        >
          {index >= 0 ? <Check /> : <Plus />}
          {index >= 0 ? '保存修改' : project ? '保存并启用' : '保存提示词'}
        </button>
      </footer>
    </Dialog>
  )
}
export function EngineContext({
  thread,
  project,
  choice,
  engine,
  options,
  context,
  files,
  perform,
  task,
  permissionLabel,
  close,
  summary,
  notes,
}: {
  thread?: Thread
  project?: Project
  choice: ModelChoice
  engine: Engine
  options: ReasoningOptions
  context: boolean
  files: Attachment[]
  perform: Perform
  task?: Activity
  permissionLabel: string
  close: () => void
  summary: () => void
  notes: () => void
}) {
  const [confirm, ask] = useState(false),
    [pending, wait] = useState(false)
  const last = thread?.pairs.at(-1)
  const native = thread?.codexSession || thread?.dshSession || thread?.openSession
  const used = task?.window || task?.usage || last?.window || last?.usage
  const memories =
    project?.memories?.filter((m) => m.enabled && m.engine === engine && m.configId === choice.configId) ?? []
  const ready = thread && context && thread.codexSession && !task && !thread.queue?.length
  return (
    <Dialog title="上下文与能力" close={close}>
      <section className="fields">
        <div className="infoRows">
          <div>
            当前模型
            <b>
              {engine} · {choice.model || choice.base || '跟随配置'}
            </b>
          </div>
          <div>
            会话
            <b>
              {!context
                ? '单轮'
                : native
                  ? engine + ' 原生续接'
                  : thread?.pairs.length
                    ? '新会话 · 携带最近有效文字'
                    : '新会话'}
            </b>
          </div>
          <div>
            上下文
            <b>
              {last?.compacted
                ? '已压缩，等待下次上报'
                : used?.context && used.occupied !== undefined
                  ? used.occupied.toLocaleString() + ' / ' + used.context.toLocaleString()
                  : options.window
                    ? '窗口 ' + options.window.toLocaleString() + ' · 未上报占用'
                    : '引擎未上报'}
            </b>
          </div>
          <div>
            图片输入
            <b>
              {options.image === undefined ? '由引擎校验' : options.image ? '支持' : '当前模型仅支持文字'}
            </b>
          </div>
          <div>
            下条消息权限
            <b>{!project ? '独立会话' : permissionLabel}</b>
          </div>
          <div>
            实时引导
            <b>{task?.canSteer ? '可用' : engine === 'Codex' && !task ? '运行时确认' : '当前不可用'}</b>
          </div>
          {engine === 'Codex' && (
            <>
              <div>
                推理强度<b>{options.efforts?.join(' · ') || '跟随配置'}</b>
              </div>
              <div>
                快速模式<b>{options.fast ? '支持' : '未提供'}</b>
              </div>
              <div>
                订阅额度<b>{options.native ? '在模型菜单查询' : '供应商未提供'}</b>
              </div>
            </>
          )}
        </div>
        <details>
          <summary>本轮将携带的内容</summary>
          <div className="contextItems">
            <p>
              当前输入{files.length ? '和 ' + files.length + ' 个附件' : ''}
              {project ? ' · ' + project.name : ''}
            </p>
            {files.map((f) => (
              <div key={f.id}>{f.name}</div>
            ))}
            {context && native && <small>历史由 {engine} 续接，实际选取和压缩由引擎决定。</small>}
            {context && !native && thread && (
              <pre>
                {thread.pairs
                  .filter((p) => p.status === 'done' && p.context !== false)
                  .slice(-5)
                  .map((p) => '用户：' + p.q + '\n助手：' + p.a)
                  .join('\n')
                  .slice(-9000)}
              </pre>
            )}
            {context && memories.map((m, i) => <p key={i}>项目记忆 · {m.text}</p>)}
            {project && (
              <button onClick={notes}>
                <BookOpen />
                项目记忆
              </button>
            )}
          </div>
        </details>
        {pending && <small>正在等待 Codex 压缩完成…</small>}
        {confirm && !pending && (
          <small>向 Codex 请求原生压缩，可能消耗额度。BullBear 中的原始消息会保留。</small>
        )}
      </section>
      <footer>
        {ready && (
          <button
            disabled={pending}
            onClick={async () => {
              if (!confirm) {
                ask(true)
                return
              }
              wait(true)
              if (await perform('compact', { id: thread.id, sessionId: thread.codexSession!.id })) close()
              wait(false)
            }}
          >
            {pending ? '正在压缩' : confirm ? '确认压缩' : '压缩上下文'}
          </button>
        )}
        {thread?.pairs.some((p) => p.status === 'done') && (
          <button className="primary" onClick={summary}>
            摘要续聊
          </button>
        )}
        <button onClick={close}>关闭</button>
      </footer>
    </Dialog>
  )
}
