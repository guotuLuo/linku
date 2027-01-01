import { ChoiceGroup } from './motion'
import { useEffect, useLayoutEffect, useImperativeHandle, useRef, useState } from 'react'
import { composerKeys, useDismissLayer, useRecall } from './keyboard'
import { flushSync } from 'react-dom'
import { Publish } from './knowledge'
import { ConversationTools, Revision, useTurnHistory } from './conversation'
import { commands, EngineContext, Notes } from './controls'
import { DocumentInput, hasDocuments } from './document-input'
import { BookOpen, ListTree, SquareSlash } from 'lucide-react'
import { TaskPanel } from './tasks'
import { QuestionCard, Plan } from './operations'
import { preferred } from './profiles'
import { api } from './api'
import { shortcut } from './platform'
import { Handoff, ContextMeter } from './usage'
import { ArrowRightLeft } from 'lucide-react'
import { DevPanel, ReviewTurn } from './develop'
import { Panel } from './panels'
import { TerminalSquare, FileDiff } from 'lucide-react'
import { ImportHistory } from './import-history'
import { Queue, BranchActions, Mentions, Outline, useDraft, useQueueDraft } from './sessions'
import { ArchiveRestore, ListPlus, CornerDownLeft } from 'lucide-react'
import { CopyButton, ModelAnswer } from './answer'
import { Attachments, largePaste, pastedText, readUploads } from './attachments'
import {
  Plus,
  Paperclip,
  ArrowUp,
  ArrowUpRight,
  Square,
  Check,
  ChevronDown,
  LockKeyhole,
  ShieldCheck,
  RotateCw,
  GitFork,
  AlertCircle,
  Folder,
  FileText,
  X,
  ChartNoAxesColumn,
  History,
  LoaderCircle,
  Braces,
  ListChecks,
  CircleSlash,
  Globe2,
} from 'lucide-react'
import { EngineIcon, Emblem, Dialog, when } from './ui'
import { ModelPicker, defaults, type ReasoningOptions } from './providers'
import { Changes, ProjectFiles, ToolLog } from './projects'
import { FilePenLine, Eye } from 'lucide-react'

import type { LucideIcon } from 'lucide-react'
import {
  efforts,
  draftKey,
  unsentCodexTurn,
  errorMessage,
  type Upload,
  type EditDecision,
  type Engine,
  type Effort,
  type Activity,
  type Turn,
  type Thread,
  type Pending,
  type Payload,
  type Perform,
  type Save,
  type Snapshot,
  type ModelChoice,
} from '../shared/contracts'

export interface InitialChat {
  key?: number
  query?: string
  turn?: number
  review?: number
  engine?: Engine
  projectId?: string
  text?: string
  choice?: ModelChoice
  effort?: Effort
}
export type DetailsMode = boolean | 'diff' | 'files'
interface ChatProps {
  data: Snapshot
  beside: (id: string) => void
  draft: React.Ref<InitialChat>
  pendingDrafts: Map<string, string>
  chooseFolder: () => void
  filePath: string
  setFilePath: (path: string) => void
  clearFolder: () => void
  thread?: Thread
  perform: Perform
  save: Save
  initial?: InitialChat
  details: DetailsMode
  open: (id: string | null, initial?: InitialChat) => void
  showDetails: (mode: DetailsMode) => void
}
type Prompt = [LucideIcon, string, string]
const levels: Record<Effort, string> = {
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: 'Max',
  ultra: 'Ultra',
  persistent: '持续',
  default: '跟随配置',
}
const quick: Prompt[] = [
  [ListChecks, '梳理排障步骤', '帮我列一份排障清单，按验证成本从低到高排列。现象是 '],
  [FileText, '整理要点', '请将以下内容整理成简明的要点和待办事项。\n'],
  [Braces, '解释代码', '请解释下面代码的作用，并指出可能的边界情况。\n'],
]
export function LiveStatus({
  job,
  since,
  stopWaiting,
}: {
  job?: Activity
  since?: number
  stopWaiting?: () => void
}) {
  const [now, setNow] = useState(Date.now)
  const start = job?.at || since || now
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - start) / 1000))
  const waiting = job?.phase === 'waitingWriter'
  const remaining =
    waiting && job.writerDeadline ? Math.max(0, Math.ceil((job.writerDeadline - now) / 1000)) : undefined
  const label = !job
    ? '正在等待回复'
    : job.input
      ? '等待你回答'
      : job.approval
        ? '等待你确认操作'
        : {
            starting: '正在启动',
            connected: '正在连接模型',
            waitingWriter: '等待其他 Codex 客户端释放会话',
            thinking: '正在生成回复',
            tool: '正在使用工具',
            reconnecting: '正在重新连接',
            retry: '连接中断，正在重试 ' + (job?.attempt || 1) + '/3',
            formatting: '正在整理回复',
          }[job.phase]
  return (
    <div className={'liveStatus ' + (job?.phase === 'retry' ? 'reconnect' : '')} role="status">
      <i className="activityDots" aria-hidden="true">
        <i />
        <i />
        <i />
      </i>
      <span>{label}</span>
      <span className="timer">{remaining === undefined ? elapsed : '剩余 ' + remaining} 秒</span>
      {waiting && stopWaiting && (
        <button className="retry" onClick={stopWaiting}>
          停止等待
        </button>
      )}
      {!waiting && job?.network === 'windows' && (
        <span className="routeNote">
          <Globe2 />
          系统代理
        </span>
      )}
      {job?.loop && <small>{job.loop}</small>}
      {waiting && elapsed >= 5 && <small>切换页面后可能延迟释放，消息尚未发送。</small>}
      {!waiting && elapsed >= 24 && job?.phase !== 'retry' && <small>等待时间较长，可以停止后重试。</small>}
    </div>
  )
}
function Exchange({
  index,
  pair: p,
  revise,
  tokens,
  engine,
  last,
  retry,
  recover,
  stopWaiting,
  held,
  job,
  canRetry,
  actions,
}: {
  index: number
  pair: Turn
  revise?: React.ReactNode
  tokens: boolean
  engine: Engine
  last: boolean
  retry: () => void
  recover?: () => void
  stopWaiting?: () => void
  held?: boolean
  job?: Activity
  actions?: React.ReactNode
  canRetry: boolean
}) {
  const stopped = p.status === 'error' && p.a === '已停止'
  return (
    <section className="exchange" data-turn={index}>
      <div className="questionLine">
        {revise}
        <div className="personalQuestion">
          {p.q}
          <Attachments files={p.attachments} />
          {!!p.imageCount && !p.attachments?.length && (
            <small title="旧版本未保存原图">图片 × {p.imageCount}</small>
          )}
          {p.steers?.map((s, i) => (
            <small key={i}>引导 · {s}</small>
          ))}
          <time>{when(p.at)}</time>
        </div>
      </div>
      {(!p.inherited || p.a || p.updates?.length) ? <div className="answerLine">
        <div className="byline">
          <Emblem name={engine} />
          <span>{when(p.at + (p.duration || 0))}</span>
          {(p.actualModel || p.model || p.baseModel) && (
            <span title={p.configLabel} className="modelTag">
              {p.actualModel || p.model || p.baseModel}
            </span>
          )}
          {p.status === 'done' && p.duration !== undefined && p.duration >= 1000 && (
            <span>· &nbsp;{(p.duration / 1000).toFixed(1)} 秒</span>
          )}
        </div>
        <Plan steps={p.steps} live={p.status === 'busy'} />
        {p.imported && <small>来自本机客户端</small>}
        {p.compacted && <small>上下文已压缩</small>}
        {!!p.updates?.length && (
          <details className="nativeUpdates">
            <summary>执行进度 · {p.updates.length}</summary>
            {p.updates.map((message, i) => <p key={i}>{message}</p>)}
          </details>
        )}
        <ToolLog pair={p} />
        {p.status === 'busy' && job?.partial && <ModelAnswer text={job.partial} />}
        {p.status === 'busy' ? (
          <LiveStatus job={job} since={p.at} stopWaiting={stopWaiting} />
        ) : p.status === 'error' ? (
          <div className={'failedTurn ' + (stopped ? 'stopped' : '')}>
            {stopped ? <CircleSlash /> : <AlertCircle />}
            <span>
              {p.resumeBlocked && last && held
                ? '原会话已连接，消息尚未发送。'
                : stopped
                  ? p.resumeBlocked
                    ? '已停止等待，消息未发送'
                    : '已停止生成'
                  : engine === 'Codex' && unsentCodexTurn(p) && !p.resumeBlocked
                    ? '上次未能续接 Codex 会话，消息尚未发送。'
                    : p.a}
            </span>
            {actions}
            {last && canRetry && (
              <>
                <button
                  className="retry"
                  onClick={retry}
                  title={p.resumeBlocked && !held ? '释放后自动续接，最多等 75 秒，可随时停止' : undefined}
                >
                  <RotateCw />
                  {p.resumeBlocked ? (held ? '继续发送' : '等待原会话') : recover ? '重试原会话' : '重试'}
                </button>
                {recover && (
                  <button
                    className="retry"
                    onClick={recover}
                    title="从上次成功回复创建 Codex 原生分支，带入消息和附件，确认后发送"
                  >
                    <GitFork />
                    分支续聊
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          p.a && <ModelAnswer text={p.a}>
            {actions}
            {tokens && p.usage && p.usage.total > 0 && (
              <small
                title={'输入 ' + p.usage.input + ' · 输出 ' + p.usage.output + ' · 缓存 ' + p.usage.cached}
              >
                {p.usage.total.toLocaleString()} tokens
              </small>
            )}
          </ModelAnswer>
        )}
      </div> : null}
    </section>
  )
}

function Details({
  thread,
  perform,
  dismiss,
  jump,
}: {
  thread: Thread
  perform: Perform
  dismiss: () => void
  jump: (i: number) => void
}) {
  const pair = thread.pairs.at(-1)
  const [sync, setSync] = useState('')
  const [linking, setLinking] = useState(false)
  const [confirmLink, setConfirmLink] = useState(false)
  const native = thread.codexSession || thread.dshSession || thread.openSession
  const local = native?.storage === 'local'
  if (!pair) return null
  const network =
    pair.network &&
    { windows: 'Windows 本地代理', env: '环境变量代理', default: 'CLI 默认连接' }[pair.network]
  const status =
    pair.status === 'busy'
      ? '处理中'
      : pair.status === 'done'
        ? '已回复'
        : pair.a === '已停止'
          ? '已停止'
          : '未完成'
  return (
    <Panel className="detailRail">
      <header>
        <strong>会话详情</strong>
        <button className="icon" aria-label="关闭详情" onClick={dismiss}>
          <X />
        </button>
      </header>
      <div className="detailRows">
        {(thread.nativeImport || thread.sourceKey) && (
          <div><small>导入方式</small><strong>{thread.nativeImport ? '续接原会话' : '独立副本'}</strong></div>
        )}
        {(thread.sourceKey || native?.storage === 'native') && (
          <div>
            <button
              disabled={linking || pair.status === 'busy' || !!thread.queue?.length}
              onClick={async () => {
                setLinking(true)
                const result = await perform('sync', { id: thread.id })
                setSync(result ? [result.added && '新增 ' + result.added + ' 条', result.updated && '更新 ' + result.updated + ' 条'].filter(Boolean).join(' · ') || '已是最新' : '')
                setLinking(false)
              }}
            >
              同步本机记录
            </button>
            <small>{sync}</small>
          </div>
        )}
        <div>
          本机引擎
          <Emblem name={thread.engine} />
        </div>
        {thread.projectId && (
          <div>
            本轮权限<span>{pair.write ? '项目可编辑' : pair.plan ? '计划 · 只读' : '只读'}</span>
          </div>
        )}
        {pair.configLabel && (
          <div>
            配置<span>{pair.configLabel}</span>
          </div>
        )}
        {(pair.actualModel || pair.model || pair.baseModel) && (
          <div>
            模型<span>{pair.actualModel || pair.model || pair.baseModel}</span>
          </div>
        )}
        <div>
          最近状态<span>{status}</span>
        </div>
        {network && (
          <div>
            连接方式<span>{network}</span>
          </div>
        )}
        {thread.engine === 'Codex' && pair.effort && (
          <div>
            推理强度
            <span>
              {levels[pair.effort === 'default' ? (pair.configuredEffort ?? 'default') : pair.effort]}
            </span>
          </div>
        )}
        {thread.engine === 'Codex' && (pair.serviceTier || pair.configuredTier) && (
          <div>
            快速模式<span>{(pair.serviceTier ?? pair.configuredTier) === 'priority' ? '开' : '关'}</span>
          </div>
        )}
        {pair.duration !== undefined && pair.duration > 0 && (
          <div>
            用时<span>{(pair.duration / 1000).toFixed(1)} 秒</span>
          </div>
        )}
        {pair.retries !== undefined && pair.retries > 0 && (
          <div>
            重连次数<span>{pair.retries}</span>
          </div>
        )}
        <div>
          历史上下文
          <span>
            {pair.context === false
              ? '单轮'
              : pair.initialContext || (native ? thread.engine + ' 会话' : '未绑定原生会话')}
          </span>
        </div>
        {!!pair.memoryCount && (
          <div>
            项目记忆<span>{pair.memoryCount} 条</span>
          </div>
        )}
        {native && (
          <div>
            {local ? '工作台独立存储' : '本机 ' + thread.engine}
            <span className="sessionId" title={native.id}>
              …{native.id.slice(-8)}
              <CopyButton text={native.id} label={'复制 ' + thread.engine + ' 会话 ID'} />
            </span>
          </div>
        )}
        {native && !thread.openSession && thread.projectId && (
          <div>
            项目归属
            {!local && (thread.dshSession || thread.codexSession?.projectId) ? (
              <span>已关联 {thread.engine}</span>
            ) : !thread.archived ? (
              <button
                className="outline"
                disabled={linking || pair.status === 'busy' || !!thread.queue?.length}
                onClick={() => setConfirmLink(true)}
              >
                {linking ? '正在关联' : '关联到本机 ' + thread.engine}
              </button>
            ) : (
              <span>仅工作台</span>
            )}
          </div>
        )}
        {confirmLink && native && (
          <Dialog title={'关联到本机 ' + thread.engine + '？'} close={() => setConfirmLink(false)}>
            <section className="fields">
              <p>
                {local ? '将这条会话复制到本机 ' + thread.engine + '，保留原件。' : ''}
                {local && thread.engine === 'DSH' && thread.pairs.some((p) => p.imageCount)
                  ? '会话图片会一起复制。'
                  : ''}
                {thread.engine === 'Codex' ? '会话将按文件夹归入已有或新建的项目。' : ''}后续消息沿用原会话
                ID。
              </p>
            </section>
            <footer className="actions">
              <button className="text" onClick={() => setConfirmLink(false)}>
                取消
              </button>
              <button
                className="primary"
                onClick={async () => {
                  setConfirmLink(false)
                  setLinking(true)
                  try {
                    await perform('link-native', { id: thread.id, sessionId: native.id })
                  } finally {
                    setLinking(false)
                  }
                }}
              >
                确认关联
              </button>
            </footer>
          </Dialog>
        )}
        {pair.usage && (
          <>
            <div>
              本轮输入 / 输出
              <span>
                {pair.usage.input.toLocaleString()} / {pair.usage.output.toLocaleString()}
              </span>
            </div>
            <div>
              缓存读取<span>{pair.usage.cached.toLocaleString()}</span>
            </div>
            <div>
              会话已记录
              <span>
                {thread.pairs.reduce((n, p) => n + (p.usage?.total || 0), 0).toLocaleString()} tokens
              </span>
            </div>
          </>
        )}
      </div>
      <div className="detailTitle">会话目录 · {thread.pairs.length}</div>
      <div className="scroll">
        {thread.pairs.map((p, i) => (
          <button key={i} onClick={() => jump(i)}>
            <span>{p.q}</span>
            <time>{when(p.at)}</time>
          </button>
        ))}
      </div>
    </Panel>
  )
}
export function PrivateChat({
  data,
  thread,
  perform,
  save,
  open,
  initial,
  details,
  showDetails,
  draft,
  pendingDrafts,
  beside,
  chooseFolder,
  filePath,
  setFilePath,
  clearFolder,
}: ChatProps) {
  const engines = data.engines
  const suggested = initial?.projectId && data.presets?.find((x) => x.projectId === initial.projectId)
  const [selected, select] = useState(
    () =>
      (suggested && suggested.locked && suggested.engine) ||
      initial?.engine ||
      (suggested && suggested.engine) ||
      engines.find((e) => e.found && e.name === data.preferences?.engine)?.name ||
      engines.find((e) => e.found)?.name ||
      'Codex'
  )
  const engine = thread?.engine || selected
  const last = thread?.pairs.at(-1)
  const project = data.projects?.find((p) => p.id === (thread?.projectId || initial?.projectId))
  const saved = !thread ? preferred(data, engine, project?.id) : undefined
  const [choice, setChoice] = useState<ModelChoice>(
    () =>
      (saved?.locked && saved) ||
      initial?.choice ||
      saved ||
      ((!last || (thread?.nativeImport && last.inherited)) && thread?.preset) || {
        configId: thread ? thread.configId || 'default' : defaults(engine).configId,
        model: last?.model || '',
        label: last?.configLabel,
        base: last?.baseModel,
        serviceTier: last?.serviceTier,
      }
  )
  const [options, setReasoning] = useState<ReasoningOptions>({})
  const { efforts: supported, inherited } = options
  const [effort, setEffort] = useState<Effort>(last?.effort || initial?.effort || saved?.effort || 'default')
  // The mode is a local preference. Only a live grant from the host allows a follow-up edit.
  const canWrite = !!project && !thread?.reviewOf && data.canEditProjects !== false
  const recentFolders =
    !project && !thread?.projectId && !thread?.reviewOf && data.canEditProjects !== false
      ? data.recentFolders
      : undefined
  const selectedFolder = thread ? thread.recentFolder : data.recentDraft
  const recent = recentFolders && (selectedFolder === undefined ? recentFolders[0] : selectedFolder)
  const recentFolder = recentFolders ? (recent?.id ?? 'read') : undefined
  const customFolder = recent && !recentFolders?.some((folder) => folder.id === recent.id) ? recent : null
  const dshWindows =
    data.canUsePowerShell !== false &&
    !!(project || recent) &&
    engine === 'DSH' &&
    navigator.platform.startsWith('Win')
  const shellPaused = dshWindows && thread?.dshPowerShell === false
  const toggleShell = () => {
    if (thread && !busy && !sending)
      void perform('update-thread', { id: thread.id, dshPowerShell: shellPaused })
    setMenu('')
  }
  // A preselected grant for a new draft is consumed by its first send only.
  // Never carry it over to a different folder, engine, or account.
  const scopeKey = JSON.stringify([project?.id, project?.dir, engine, choice.configId])
  const [firstGrant, setFirstGrant] = useState<string>()
  const preselected = !thread && canWrite && firstGrant === scopeKey
  const granted = !!recent || preselected || (canWrite && !!thread && !!data.editGrants?.includes(thread.id))
  const [projectMode, setProjectMode] = useState<'ask' | 'read' | 'plan'>(() =>
    last?.plan ? 'plan' : canWrite && (last?.write ?? !thread?.side) ? 'ask' : 'read'
  )
  const [confirm, setConfirm] = useState<{ kind: 'authorize' } | { kind: 'send'; retry: boolean } | null>(
    null
  )
  useEffect(() => {
    setFirstGrant(undefined)
    setConfirm(null)
  }, [scopeKey, thread?.id])
  const available = efforts.filter(
    (k) =>
      k === 'default' || (supported?.length ? supported.includes(k) : ['low', 'medium', 'high'].includes(k))
  )
  const mode = available.includes(effort) ? effort : 'default'
  const effortLabel = levels[mode === 'default' ? (inherited ?? 'default') : mode]
  const [context, setContext] = useState(last?.context !== false)
  const [menu, setMenu] = useState('')
  const composerDraft = useDraft(data, thread, project?.id, pendingDrafts, initial?.text)
  const editing = thread?.queue?.find((item) => item.edit && !item.edit.device)
  const queueDraft = useQueueDraft(editing)
  const recall = useRecall(thread?.id || '')
  const input = editing ? queueDraft : composerDraft
  const text = editing ? input.text : (recall.value ?? input.text)
  const setText = (value: string) => {
    recall.reset()
    input.setText(value)
  }
  const clear = () => {
    recall.reset()
    composerDraft.clear()
  }
  const fileKey = editing?.edit ? 'queue:' + editing.edit.id : draftKey(thread?.id, project?.id)
  const attachments = (editing?.edit ? editing.edit.attachments : data.draftFiles?.[fileKey]) || []
  const fileIds = attachments.map((f) => f.id)
  const [attaching, setAttaching] = useState(false)
  const ready = !attaching && (!!text.trim() || !!attachments.length)
  const message =
    text.trim() ||
    (attachments.length === 1 && attachments[0].type !== 'text' ? '请分析这张图片' : '请分析附件')
  const [transfer, moveTo] = useState<number>()
  const [delegate, setDelegate] = useState<{ engine: Engine; text: string }>()
  const [feedback, returnNote] = useState<string>()
  const [conflict, showConflict] = useState(false)
  const parent = data.threads.find((t) => t.id === thread?.reviewOf?.thread)
  const mentions = message.match(/^@(Codex|OpenCode|DSH)(?:\s+([\s\S]+))?$/i)
  const recipient = mentions && engines.find((e) => e.name.toLowerCase() === mentions[1].toLowerCase())
  const activeWriter =
    project &&
    data.threads.find(
      (t) =>
        t.projectId === project.id &&
        t.id !== thread?.id &&
        t.pairs.at(-1)?.write &&
        t.pairs.at(-1)?.status === 'busy'
    )
  const [popup, display] = useState<'snippets' | 'notes' | 'context' | 'tasks' | 'summary'>()
  const [documents, importDocs] = useState<(File | Upload)[]>()
  const [commandIndex, highlight] = useState(0)
  const [ignored, ignore] = useState('')
  const suggesting = editing || recall.value === undefined
  const slash = suggesting && /^[\/$][^\s/]{0,80}$/.test(text) && ignored !== text
  const [skills, showSkills] = useState<{ name: string; text: string }[]>([])
  useEffect(() => {
    showSkills([])
    if (!slash || !choice.configId || data.user.role !== 'host') return
    let current = true
    const hidden = preferred(data, engine, project?.id, choice.configId)?.hidden || []
    void api('capabilities', { engine, configId: choice.configId, projectId: project?.id })
      .then((x) => {
        if (current)
          showSkills(
            x.skills
              .filter((s) => !hidden.includes(s.name))
              .map((s) => ({ name: s.name, text: '$' + s.name + ' ' }))
          )
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [slash, engine, choice.configId, project?.id, data.presets])
  const shortcuts = slash
    ? [...(text.startsWith('$') ? [] : [...(data.snippets || []), ...commands]), ...skills].filter((c) =>
        c.name.toLowerCase().includes(text.slice(1).toLowerCase())
      )
    : []
  const insertCommand = (value: string) => {
    setText(value)
    box.current?.focus()
    highlight(0)
  }
  const [reviewing, review] = useState<number>(),
    [dev, setDev] = useState(false)
  useEffect(() => {
    if (initial?.review && thread) review(thread.pairs.length - 1)
  }, [initial?.review])
  const plan = !granted && projectMode === 'plan'
  const write = !!recent || (canWrite && (granted || projectMode === 'ask'))
  const editScope = granted ? '本会话可编辑' : '每次询问'
  const permissionLabel = recent
    ? '可编辑 · ' + recent.name
    : write
      ? editScope
      : plan
        ? '计划 · 只读'
        : '只读'
  const comment = (note: string) => {
    review(undefined)
    setDev(false)
    const value = text + (text ? '\n' : '') + note
    if (value.length > 4000) void attach([pastedText(note, attachments)])
    else setText(value)
    setTimeout(() => box.current?.focus(), 30)
  }
  const [importing, setImporting] = useState(false)
  // Keep the unsent draft and model when changing folders, never history or edit permission.
  useImperativeHandle(draft, () => ({ engine, text: composerDraft.text, choice, effort: mode }), [
    engine,
    composerDraft.text,
    choice,
    mode,
  ])
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const scroll = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLDivElement>(null),
    box = useRef<HTMLTextAreaElement>(null),
    file = useRef<HTMLInputElement>(null)
  const compacting = !!(thread && data.activity[thread.id]?.compacting)
  const busy = last?.status === 'busy' || compacting
  const host = data.user.role === 'host'
  const found = engines.some((e) => e.name === engine && e.found)
  const job = thread ? data.activity[thread.id] : undefined
  const writerState = thread && data.codexViews?.[thread.id]
  const approval = job?.approval
  const canSteer =
    busy &&
    !!job?.canSteer &&
    !approval &&
    !job?.input &&
    !!last?.write === write &&
    !!last?.plan === plan &&
    (last?.context !== false) === context
  const toggle = (name: string) => setMenu(menu === name ? '' : name)
  const changeRecent = async (target: Payload<'recent-folder'>['target']) => {
    setMenu('')
    setSending(true)
    try {
      await perform('recent-folder', { id: thread?.id, target })
      box.current?.focus()
    } finally {
      setSending(false)
    }
  }
  useEffect(() => {
    if (ignored === text || (!slash && !/(?:^|\s)@[^\s@]*$/.test(text))) return
    const outside = (e: Event) => {
      if (
        e.target !== box.current &&
        !(e.target instanceof Element && composer.current?.querySelector('.suggestions')?.contains(e.target))
      )
        ignore(text)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [ignored, text, slash])
  useDismissLayer(composer, !!menu, () => setMenu(''), '.miniMenu, .scopePicker')
  useLayoutEffect(() => {
    if (commandIndex)
      composer.current?.querySelector('.suggestions [aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }, [commandIndex])
  const history = useTurnHistory(scroll, thread?.pairs.length ?? 0, initial)
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    const answer = el.querySelector<HTMLElement>('.exchange:last-child .answerLine')
    el.scrollTop = el.scrollHeight
    if (answer && answer.offsetHeight > el.clientHeight - 24) answer.scrollIntoView({ block: 'start' })
  }, [last?.at, last?.status, job?.approval?.requestId, job?.input?.requestId])
  useLayoutEffect(() => {
    if (initial?.turn !== undefined) history.jump(initial.turn)
  }, [initial])
  useEffect(() => {
    if (
      window.matchMedia('(min-width: 760px)').matches &&
      !document.activeElement?.matches('.threadRename, .navbody :focus-visible')
    )
      box.current?.focus({ preventScroll: true })
  }, [engine, thread?.id])
  useEffect(() => {
    if (!editing) return
    setMenu('')
    setNotice('')
    const el = box.current
    if (document.activeElement?.matches('.threadRename')) return
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [editing?.edit?.id])
  const finishEdit = async (cancel = false) => {
    if (!editing?.edit || !thread || sending || attaching || (!cancel && !ready)) return
    setSending(true)
    try {
      await perform('queue', {
        id: thread.id,
        item: editing.id,
        editId: editing.edit.id,
        action: cancel ? 'cancel-edit' : 'edit',
        text: cancel ? undefined : message,
        fileIds: cancel ? undefined : fileIds,
      })
      box.current?.focus()
    } finally {
      setSending(false)
    }
  }
  const queue = async (steer = false) => {
    if (mentions) return setNotice('请等本轮完成后再预览并交给其他 Agent。')
    if (compacting) return setNotice('请等待原生上下文压缩完成')
    if (!thread || !ready || sending || editing) return
    if (steer && attachments.length) return setNotice('含附件的消息请按 Enter 排队')
    setSending(true)
    try {
      if (
        await perform('queue', {
          id: thread.id,
          action: steer ? 'steer' : 'add',
          text: message,
          fileIds: steer ? undefined : fileIds,
          context,
          recentFolder,
          write,
          plan,
          previousAt: steer ? last?.at : undefined,
        })
      )
        clear()
    } finally {
      setSending(false)
    }
  }
  const attach = async (inputs: (File | Upload)[] | string) => {
    if (sending || attaching) return setNotice('正在处理上一条输入，请稍后再试')
    if (typeof inputs !== 'string' && hasDocuments(inputs)) {
      importDocs(inputs)
      return
    }
    setAttaching(true)
    setNotice('')
    try {
      const change =
        typeof inputs === 'string' ? { remove: inputs } : { add: await readUploads(inputs, attachments) }
      await perform('draft-files', { key: fileKey, ...change })
      box.current?.focus()
    } catch (e) {
      setNotice(errorMessage(e))
    } finally {
      setAttaching(false)
    }
  }
  const acceptTransfer = (transfer: DataTransfer, dropping = false) => {
    if (transfer.files.length) {
      void attach(Array.from(transfer.files))
      return true
    }
    const content = transfer.getData('text/plain')
    const el = box.current
    const remaining = text.length - (el ? el.selectionEnd - el.selectionStart : 0)
    if (content && largePaste(content, remaining)) {
      void attach([pastedText(content, attachments)])
      return true
    }
    if (dropping && el && content) {
      el.setRangeText(content, el.selectionStart, el.selectionEnd, 'end')
      setText(el.value)
      el.focus()
      return true
    }
    return false
  }
  const changeMode = async (next: 'ask' | 'read' | 'plan') => {
    setMenu('')
    if (granted && thread) {
      setSending(true)
      const ok = await perform('revoke-edit', { id: thread.id })
      setSending(false)
      if (!ok) return
    }
    setFirstGrant(undefined)
    setProjectMode(next)
    box.current?.focus()
  }
  const grantSession = async () => {
    if (!canWrite || !project || sending || busy || !choice.configId || confirm?.kind !== 'authorize') return
    setConfirm(null)
    if (thread) {
      setSending(true)
      const ok = await perform('grant-session-edit', {
        id: thread.id,
        confirmWrite: project.id,
        engine,
        configId: choice.configId,
      })
      setSending(false)
      if (!ok) return
    } else setFirstGrant(scopeKey)
    setProjectMode('ask')
    box.current?.focus()
  }
  const permission = (decision?: EditDecision) => ({
    confirmWrite: decision === 'turn' || decision === 'session' ? project?.id : undefined,
    rememberWrite: decision === 'session',
  })
  const resume = async (item: Pending, decision?: EditDecision) => {
    if (!thread || sending || (busy && decision !== 'session')) return
    if (item.write && !granted && !decision) return
    setSending(true)
    const editing = item.write && decision !== 'read'
    const ok = await perform('queue', {
      id: thread.id,
      action: 'resume',
      item: item.id,
      text: item.text,
      write: editing,
      ...permission(decision),
    })
    if (ok) {
      setProjectMode(editing ? 'ask' : item.plan ? 'plan' : 'read')
    }
    setSending(false)
  }
  const recoverBranch = async () => {
    if (!thread || !last || sending || busy || !host) return
    const index = thread.pairs.map((p) => p.status === 'done' && p.context !== false).lastIndexOf(true)
    if (index < 0) return setNotice('没有可续接的已完成轮次。')
    setSending(true)
    try {
      const result = await perform('fork', { id: thread.id, index, native: true, recoverAt: last.at })
      if (result) open(result.id, { choice, effort: mode, projectId: project?.id })
    } finally {
      setSending(false)
    }
  }
  const send = async (retry = false, decision?: EditDecision, defer = false) => {
    if (!host || busy || editing || !found || !choice.configId || sending || attaching || (!retry && !ready))
      return
    if (!retry && mentions) {
      if (!mentions[2] || !recipient) return setNotice('请确认目标引擎可用，并在名称后输入任务。')
      if (!recipient.found || attachments.length) return setNotice('请确认目标引擎可用，并移除未转交的附件。')
      if (!thread) {
        pickEngine(recipient.name)
        setText(mentions[2])
        return
      }
      const i = thread.pairs.map((p) => p.status).lastIndexOf('done')
      if (i < 0) return setNotice('请先完成一轮会话。')
      setDelegate({ engine: recipient.name, text: mentions[2] })
      moveTo(i)
      return
    }
    if (thread?.queue?.[0]?.waiting) return setNotice('请先处理等待项目空闲的消息。')
    if (!retry && activeWriter && write && !defer && decision !== 'read') {
      showConflict(true)
      return
    }
    if (retry && engine === 'Codex' && unsentCodexTurn(last) && !context)
      return setNotice('请先在输入选项中打开「保存并续接 Codex 会话」，再重试原会话。')
    if (retry && last?.imageCount && !last.attachments?.length) {
      setText(last.q)
      setNotice('请重新附加图片后发送')
      return
    }
    if (!retry && options.image === false && attachments.some((f) => f.type !== 'text'))
      return setNotice('当前模型只接收文字，请切换支持图片的模型。')
    if (write && !granted && !decision) {
      setConfirm({ kind: 'send', retry })
      return
    }
    setConfirm(null)
    setMenu('')
    setNotice('')
    setSending(true)
    try {
      const result = await perform('private', {
        id: thread?.id,
        engine,
        effort: engine === 'Codex' ? mode : undefined,
        serviceTier: engine === 'Codex' ? choice.serviceTier : undefined,
        context,
        model: choice.model,
        configId: choice.configId,
        projectId: project?.id,
        recentFolder,
        defer,
        write: write && decision !== 'read',
        plan,
        ...permission(decision ?? (preselected ? 'session' : undefined)),
        ...(retry ? { retry: true, previousAt: last?.at } : { question: message, fileIds }),
      })
      if (result) {
        if (decision === 'read') setProjectMode('read')
        setFirstGrant(undefined)
        if (!retry) clear()
        if (!thread) open(result.id, { projectId: project?.id })
      }
    } finally {
      setSending(false)
    }
  }
  const decide = (decision: EditDecision) => {
    if (confirm?.kind === 'send') void send(confirm.retry, decision)
  }
  const importFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void attach(Array.from(e.target.files))
    e.target.value = ''
  }
  const pickEngine = (name: Engine) => {
    setMenu('')
    if (thread && thread.engine !== name) {
      open(null, { engine: name, text, projectId: project?.id })
      return
    }
    if (name !== engine) {
      const preset = preferred(data, name, project?.id)
      setChoice(preset || defaults(name))
      setEffort(preset?.effort || 'default')
      setReasoning({})
    }
    select(name)
    box.current?.focus()
  }
  const pickModel = (next: ModelChoice) => {
    if (!choice.configId) return setChoice(next)
    setMenu('')
    const changed = next.configId !== choice.configId
    if (changed && thread) {
      open(null, {
        engine,
        text,
        projectId: project?.id,
        choice: next,
        effort: 'default',
      })
      return
    }
    if (changed) setEffort('default')
    setChoice(next)
    if (changed || next.model !== choice.model) box.current?.focus()
  }
  const prompts: Prompt[] =
    project && write
      ? [
          [Braces, '实现功能', '请先查看现有实现，再完成以下功能并验证：\n'],
          [FilePenLine, '修复问题', '请定位并修复以下问题，说明如何验证：\n'],
          [ListChecks, '补充测试', '请为以下代码补充测试，覆盖关键边界情况：\n'],
        ]
      : project?.git === false
        ? [
            [Folder, '浏览目录', '列出当前文件夹的主要目录与文件，简述用途。'],
            [FileText, '梳理文档', '根据当前文件夹的文档，整理主要内容并标明来源文件。'],
            [ListChecks, '整理清单', '按用途对当前文件夹里的文件分类，给出整理建议。'],
          ]
        : project
          ? [
              [Folder, '了解项目', '阅读项目入口和文档，简述目录结构、运行方式与关键模块。'],
              [Braces, '审查改动', '检查当前 Git 工作区变更，列出需要优先处理的具体问题。'],
              [ListChecks, '检查测试', '分析现有测试和覆盖缺口，列出验证步骤。'],
            ]
          : quick
  return (
    <div className="chatBody">
      {conflict && project && (
        <Dialog title="同一项目有任务正在编辑" close={() => showConflict(false)}>
          <section className="fields">
            <small>
              {project.name} · {activeWriter?.title}
            </small>
            <button
              className="outline"
              disabled={sending}
              onClick={() => {
                showConflict(false)
                void send(false, 'turn', true)
              }}
            >
              排队 · 仅允许本次编辑
            </button>
            {project.git && (
              <button
                className="outline"
                disabled={sending}
                onClick={async () => {
                  setSending(true)
                  try {
                    const r = await perform('git', {
                      action: 'worktree',
                      projectId: project.id,
                      confirm: project.id,
                    })
                    if (!r?.id) return
                    if (attachments.length) {
                      for (const f of attachments) {
                        const src = await perform('attachment', { id: f.id })
                        if (
                          !src ||
                          !(await perform('draft-files', {
                            key: draftKey(undefined, r.id),
                            add: [{ name: f.name, type: f.type, data: src.data }],
                          }))
                        ) {
                          setNotice('工作树已创建，附件未完整复制，原草稿已保留。')
                          return
                        }
                      }
                    }
                    open(null, { projectId: r.id, key: Date.now(), text, choice, engine, effort: mode })
                  } finally {
                    setSending(false)
                    showConflict(false)
                  }
                }}
              >
                从 HEAD 创建工作树并复制草稿
              </button>
            )}
            <button
              disabled={sending}
              onClick={() => {
                showConflict(false)
                void send(false, 'read')
              }}
            >
              只读运行
            </button>
          </section>
        </Dialog>
      )}
      {feedback !== undefined && parent && (
        <Dialog title={'反馈给 ' + parent.engine} close={() => returnNote(undefined)}>
          <section className="fields">
            <small>{parent.title} · 仅追加到输入框</small>
            <textarea
              rows={10}
              value={feedback}
              maxLength={4000}
              onChange={(e) => returnNote(e.target.value)}
            />
            <small>{feedback.length} / 4000</small>
            <button
              className="primary"
              disabled={!feedback.trim() || feedback.length > 4000}
              onClick={() => {
                const existing = pendingDrafts.get(parent.id) ?? data.drafts?.[draftKey(parent.id)] ?? ''
                const next = [existing, feedback].filter(Boolean).join('\n')
                if (next.length > 4000) {
                  setNotice('原草稿与反馈超过 4000 字，请先精简。')
                  returnNote(undefined)
                  return
                }
                pendingDrafts.set(parent.id, next)
                returnNote(undefined)
                open(parent.id, { text: next })
              }}
            >
              返回原会话
            </button>
          </section>
        </Dialog>
      )}
      {documents && (
        <DocumentInput
          inputs={documents}
          close={() => importDocs(undefined)}
          add={(list) => void attach(list)}
        />
      )}
      {(popup === 'snippets' || popup === 'notes') && (
        <Notes
          {...{ data, engine, choice, perform }}
          project={popup === 'notes' ? project : undefined}
          close={() => display(undefined)}
          insert={comment}
        />
      )}
      {popup === 'context' && (
        <EngineContext
          {...{ thread, project, choice, engine, options, context, perform }}
          files={attachments}
          task={job}
          permissionLabel={permissionLabel}
          close={() => display(undefined)}
          summary={() => {
            display('summary')
            moveTo(thread!.pairs.map((t) => t.status).lastIndexOf('done'))
          }}
          notes={() => display('notes')}
        />
      )}
      {thread && popup === 'tasks' && (
        <TaskPanel
          thread={thread}
          job={job}
          close={() => display(undefined)}
          review={(i) => {
            display(undefined)
            review(i)
          }}
        />
      )}
      <div className={thread ? 'chatColumn' : 'chatColumn newChatHome'}>
        {thread && <Outline thread={thread} jump={history.jump} />}
        {thread && host && (
          <ConversationTools
            root={scroll}
            showAll={history.showAll}
            initial={initial}
            thread={thread}
            quote={comment}
          />
        )}
        {thread && transfer !== undefined && (
          <Handoff
            data={data}
            thread={thread}
            index={transfer}
            delegate={delegate}
            mode={popup === 'summary' ? 'summary' : 'agent'}
            close={() => {
              moveTo(undefined)
              setDelegate(undefined)
              display(undefined)
            }}
            open={(id) => {
              if (delegate) clear()
              open(id)
            }}
            perform={perform}
          />
        )}
        {thread && reviewing !== undefined && (
          <ReviewTurn
            thread={thread}
            index={reviewing}
            close={() => review(undefined)}
            comment={comment}
            perform={perform}
          />
        )}
        {project && dev && (
          <DevPanel
            project={project}
            close={() => setDev(false)}
            tree={(id) => open(null, { key: Date.now(), projectId: id })}
            quote={comment}
            perform={perform}
          />
        )}
        {importing && (
          <ImportHistory
            save={save}
            choice={choice}
            project={project}
            available={engines.filter((x) => x.found).map((x) => x.name)}
            engine={engine}
            close={() => setImporting(false)}
            open={open}
          />
        )}

        <div className={'scroll dialogue ' + (thread ? '' : 'introSpace talkWidth')} ref={scroll}>
          {thread ? (
            <div className="talkWidth">
              {thread.pairs.slice(history.first).map((p, offset) => {
                const i = history.first + offset
                return (
                  <Exchange
                    index={i}
                    key={p.at + '-' + i}
                    pair={p}
                    revise={host ? <Revision {...{ data, thread, perform, open }} index={i} /> : null}
                    tokens={data.preferences?.tokens !== false}
                    engine={engine}
                    last={p === last}
                    job={job}
                    held={writerState === 'held'}
                    stopWaiting={
                      host && job?.phase === 'waitingWriter'
                        ? () => void perform('stop', { id: thread.id, waitingAt: job.at })
                        : undefined
                    }
                    canRetry={host && found && !sending && !editing && !busy && !job}
                    retry={() => send(true)}
                    recover={
                      host &&
                      p === last &&
                      engine === 'Codex' &&
                      thread.codexSession &&
                      context &&
                      unsentCodexTurn(p) &&
                      (!p.imageCount || p.attachments?.length) &&
                      thread.pairs.some((v) => v.status === 'done' && v.context !== false)
                        ? recoverBranch
                        : undefined
                    }
                    actions={
                      host ? (
                        <>
                          {p.status === 'done' && (
                            <BranchActions
                              thread={thread}
                              index={i}
                              perform={perform}
                              open={open}
                              beside={beside}
                            />
                          )}
                          {data.preferences?.teamUI && p.status === 'done' && (
                            <Publish q={p.q} a={p.a} data={data} />
                          )}
                          {p.status === 'done' && (
                            <button className="icon" title="交给其他 Agent" onClick={() => moveTo(i)}>
                              <ArrowRightLeft />
                            </button>
                          )}
                          {thread.reviewOf && parent && p.status === 'done' && (
                            <button
                              className="text"
                              onClick={() =>
                                returnNote(
                                  '来自 ' +
                                    thread.engine +
                                    ' 对「' +
                                    parent.title +
                                    '」的审阅意见，请核对并修改。\n' +
                                    p.a
                                )
                              }
                            >
                              反馈给 {parent.engine}
                            </button>
                          )}
                          {p.plan && p.status === 'done' && p === last && canWrite && (
                            <button
                              className="text"
                              onClick={() => {
                                setProjectMode('ask')
                                comment('按照上述计划实施并验证。')
                              }}
                            >
                              <ListChecks />
                              按计划编码
                            </button>
                          )}
                          {p.plan && p.status === 'done' && p === last && project && (
                            <button
                              className="text"
                              onClick={() => {
                                void changeMode('plan')
                                comment('请调整上面的计划，要求如下。\n')
                              }}
                            >
                              调整计划
                            </button>
                          )}
                          {p.review && (
                            <button className="text" onClick={() => review(i)}>
                              <FileDiff />
                              本轮变更 {p.review.count}
                            </button>
                          )}
                        </>
                      ) : null
                    }
                  />
                )
              })}
            </div>
          ) : (
            <section className="startChat">
              <h1>
                {project ? <Folder aria-hidden="true" /> : <EngineIcon name={engine} />}
                {project ? (
                  <button className="projectName" title={project.dir} onClick={() => showDetails('files')}>
                    {project.name}
                  </button>
                ) : (
                  '想和 ' + engine + ' 聊点什么？'
                )}
              </h1>
              {data.preferences?.prompts !== false && (
                <div className="quickPrompts">
                  {prompts.map(([Icon, label, prompt]) => (
                    <button
                      key={label}
                      onClick={() => {
                        setText(prompt)
                        box.current?.focus()
                      }}
                    >
                      <Icon />
                      {label}
                      <ArrowUpRight />
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        {host ? (
          <div className="inputDock talkWidth" ref={composer} onKeyDown={composerKeys}>
            {thread && job?.input && last && (
              <QuestionCard
                key={job.input.requestId}
                input={job.input}
                send={(answers) =>
                  perform('answer', { id: thread.id, at: last.at, requestId: job.input!.requestId, answers })
                }
              />
            )}
            {thread?.reviewOf && <small>只读审阅 · {parent?.title || '来源已移除'}</small>}
            {thread && approval && (
              <section className="approvalCard" aria-label="工具批准">
                <div className="spread">
                  <strong>{approval.kind === 'file' ? 'Codex 请求修改文件' : 'Codex 请求执行命令'}</strong>
                  <small>仅本次 · 2 分钟内有效</small>
                </div>
                {approval.reason && <small>{approval.reason}</small>}
                <pre>{approval.detail}</pre>
                <div className="approvalButtons">
                  {[false, true].map((allow) => (
                    <button
                      key={String(allow)}
                      className={allow ? 'primary' : 'outline'}
                      onClick={() =>
                        perform('approve-tool', { id: thread.id, requestId: approval.requestId, allow })
                      }
                    >
                      {allow ? '仅允许这一次' : '拒绝'}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {notice && (
              <button className="fileNotice" onClick={() => setNotice('')}>
                {notice}
              </button>
            )}
            {thread && (
              <Queue
                {...{ thread, perform, busy, granted, canWrite, canSteer, resume }}
                sending={sending || attaching}
              />
            )}
            {shortcuts.length > 0 && (
              <div className="suggestions cmdList">
                {shortcuts.map((c, i) => (
                  <button
                    key={i}
                    aria-pressed={i === commandIndex % shortcuts.length}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertCommand(c.text)}
                  >
                    <strong>
                      {text[0]}
                      {c.name}
                    </strong>
                    <span className="clip">{c.text}</span>
                  </button>
                ))}
              </div>
            )}
            {project && suggesting && text !== ignored && (
              <Mentions
                index={commandIndex}
                text={text}
                projectId={project.id}
                pick={(v) => {
                  setText(v)
                  box.current?.focus()
                }}
              />
            )}
            <div
              className={editing ? 'inputPanel queueEditing' : 'inputPanel'}
              onPointerDown={(e) => {
                if (
                  e.button === 0 &&
                  e.target instanceof Element &&
                  e.target.matches('.inputPanel,.inputActions,.inputActions > .expand')
                ) {
                  e.preventDefault()
                  box.current?.focus()
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (!sending) acceptTransfer(e.dataTransfer, true)
              }}
            >
              <Attachments
                files={attachments}
                remove={(id) => void attach(id)}
                disabled={sending || attaching}
                replace={async (source, value) => {
                  const saved = await perform('draft-files', {
                    key: fileKey,
                    remove: source.id,
                    add: [{ name: source.name, type: 'text', data: value }],
                  })
                  return !!saved
                }}
              />
              <input ref={file} type="file" multiple hidden aria-label="选择附件" onChange={importFile} />
              <textarea
                ref={box}
                aria-label="输入问题"
                readOnly={sending}
                onPaste={(e) => {
                  if (!sending && acceptTransfer(e.clipboardData)) e.preventDefault()
                }}
                rows={2}
                value={text}
                placeholder={
                  editing
                    ? '修改排队消息…'
                    : found
                      ? project
                        ? write
                          ? '让 ' + engine + ' 修改代码…'
                          : plan
                            ? '让 ' + engine + ' 制定计划…'
                            : '询问 ' + engine + ' 项目中的问题…'
                        : '发消息给 ' + engine + '…'
                      : '未检测到 ' + engine + '，请检查本机安装'
                }
                onChange={(e) => {
                  const value = e.target.value
                  highlight(0)
                  ignore('')
                  if (value.length <= 4000) setText(value)
                  else if (value.length - text.length > 1) {
                    const inserted = (e.nativeEvent as InputEvent).data
                    void attach([pastedText(inserted || value, attachments)])
                  } else setNotice('正文最多 4,000 字符，可继续添加文本附件')
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  const matches = composer.current?.querySelectorAll<HTMLButtonElement>('.mentionList button')
                  const count = shortcuts.length || matches?.length || 0
                  if (
                    count &&
                    ['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key) &&
                    !e.shiftKey &&
                    !e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey
                  ) {
                    e.preventDefault()
                    if (e.key === 'Escape') ignore(text)
                    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown')
                      highlight((commandIndex + (e.key === 'ArrowUp' ? -1 : 1) + count) % count)
                    else if (shortcuts.length) insertCommand(shortcuts[commandIndex % count].text)
                    else matches?.[commandIndex % count]?.click()
                    return
                  }
                  if (
                    !editing &&
                    !sending &&
                    !attachments.length &&
                    thread &&
                    recall.navigate(e, () =>
                      thread.pairs
                        .slice(-80)
                        .reverse()
                        .filter(
                          (p) => !p.attachments?.length && !p.imageCount && p.q.length <= 4000 && p.q.trim()
                        )
                        .map((p) => p.q)
                    )
                  )
                    return
                  if (editing && e.key === 'Escape') {
                    e.preventDefault()
                    void finishEdit(true)
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    if (editing) void finishEdit()
                    else if (busy) void queue((e.ctrlKey || e.metaKey) && canSteer)
                    else void send()
                  }
                }}
              />
              {editing && (
                <div className="inputActions editQueueActions">
                  <button
                    className="icon"
                    aria-label="添加附件"
                    title="添加附件"
                    disabled={attaching || sending}
                    onClick={() => file.current?.click()}
                  >
                    <Paperclip />
                  </button>
                  <span>编辑队列第 {(thread?.queue?.indexOf(editing) ?? 0) + 1} 条</span>
                  <div className="expand" />
                  <button
                    className="text"
                    disabled={sending || attaching}
                    title="取消编辑 (Esc)"
                    onClick={() => finishEdit(true)}
                  >
                    取消
                  </button>
                  <button
                    className="goButton"
                    aria-label="保存排队消息"
                    title="保存到原位置 (Enter)"
                    disabled={sending || !ready}
                    onClick={() => finishEdit()}
                  >
                    <Check />
                  </button>
                  {busy && thread && (
                    <button
                      className="goButton stopButton"
                      aria-label="停止"
                      title="停止"
                      onClick={() => perform('stop', { id: thread.id })}
                    >
                      <Square fill="currentColor" />
                    </button>
                  )}
                </div>
              )}
              <div className="inputActions" hidden={!!editing}>
                <div className="popupBase">
                  <button
                    className="icon attach"
                    aria-label="输入选项"
                    title="输入选项 · 添加文件或图片"
                    aria-expanded={menu === 'extras'}
                    onClick={() => toggle('extras')}
                  >
                    <Plus />
                  </button>
                  {menu === 'extras' && (
                    <div className="miniMenu extras">
                      <button
                        onClick={() => {
                          setMenu('')
                          file.current?.click()
                        }}
                      >
                        <Paperclip />
                        添加文件或图片
                      </button>
                      <button
                        onClick={() => {
                          setMenu('')
                          display('snippets')
                        }}
                      >
                        <SquareSlash />
                        常用提示词
                      </button>
                      {project && (
                        <button
                          onClick={() => {
                            setMenu('')
                            display('notes')
                          }}
                        >
                          <BookOpen />
                          项目记忆
                        </button>
                      )}
                      {thread && (
                        <button
                          onClick={() => {
                            setMenu('')
                            display('tasks')
                          }}
                        >
                          <ListTree />
                          任务执行
                        </button>
                      )}
                      {project && (
                        <button
                          onClick={() => {
                            setMenu('')
                            setDev(true)
                          }}
                        >
                          <TerminalSquare />
                          {project.git ? 'Git 与终端' : '本机终端'}
                        </button>
                      )}
                      {thread && dshWindows && (
                        <button
                          disabled={busy || sending}
                          aria-pressed={!shellPaused}
                          title="仅影响此会话的 DSH 命令工具，保留内置文件工具"
                          onClick={toggleShell}
                        >
                          <TerminalSquare />
                          使用 PowerShell
                          {!shellPaused && <Check />}
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setMenu('')
                          setImporting(true)
                        }}
                      >
                        <ArchiveRestore />
                        导入本机会话
                      </button>
                      <button
                        aria-pressed={context}
                        onClick={() => {
                          setContext(!context)
                          setMenu('')
                        }}
                      >
                        <History />
                        {'保存并续接 ' + engine + ' 会话'}
                        {context && <Check />}
                      </button>
                    </div>
                  )}
                </div>
                <div className="expand" />
                <div className="popupBase">
                  <button
                    className="enginePick"
                    aria-label="选择引擎"
                    aria-expanded={menu === 'agents'}
                    onClick={() => toggle('agents')}
                    disabled={busy}
                  >
                    <Emblem name={engine} />
                    <ChevronDown />
                  </button>
                  {menu === 'agents' && (
                    <div className="miniMenu agentMenu">
                      <small>{thread ? '切换引擎会新建个人会话' : '本机引擎'}</small>
                      {engines.map((e) => (
                        <button
                          key={e.name}
                          aria-pressed={engine === e.name}
                          onClick={() => pickEngine(e.name)}
                        >
                          <EngineIcon name={e.name} />
                          <span>{e.name}</span>
                          {!e.found ? <small>未检测到</small> : engine === e.name ? <Check /> : null}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <ModelPicker
                  key={engine === 'Codex' ? engine + JSON.stringify(data.accounts) : engine}
                  accounts={data.accounts}
                  engine={engine}
                  value={choice}
                  onChange={pickModel}
                  disabled={busy}
                  onReasoning={setReasoning}
                />
                {engine === 'Codex' && (
                  <div className="popupBase">
                    <button
                      className="effort"
                      aria-label="推理强度"
                      title={
                        '推理强度 · ' + effortLabel + (mode === 'default' && inherited ? '（跟随配置）' : '')
                      }
                      onClick={() => toggle('level')}
                      aria-expanded={menu === 'level'}
                      disabled={busy}
                    >
                      <ChartNoAxesColumn />
                      <span>{effortLabel}</span>
                      <ChevronDown />
                    </button>
                    {menu === 'level' && (
                      <div className="miniMenu levelMenu">
                        <small>Codex 推理强度</small>
                        {available.map((key) => (
                          <button
                            key={key}
                            aria-pressed={key === mode}
                            onClick={() => {
                              setEffort(key)
                              setMenu('')
                            }}
                          >
                            {levels[key]}
                            {key === 'default' && inherited && inherited !== 'default'
                              ? ' · ' + levels[inherited]
                              : ''}
                            {key === mode && <Check />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {thread && busy && !compacting && project && (
                  <button
                    className="icon"
                    title="任务执行与实时变更"
                    aria-label="任务执行与实时变更"
                    onClick={() => display('tasks')}
                  >
                    <ListTree />
                  </button>
                )}
                <ContextMeter
                  usage={
                    job?.window || job?.usage || (last?.compacted ? undefined : last?.window || last?.usage)
                  }
                  open={() => display('context')}
                />
                {!context && (
                  <button className="noHistory" onClick={() => setContext(true)}>
                    单轮
                  </button>
                )}
                {compacting && <small>正在压缩</small>}
                {busy && !compacting && ready && (
                  <>
                    {canSteer && !attachments.length && (
                      <button
                        className="text"
                        title={
                          last?.write
                            ? '引导当前任务，沿用本轮编辑权限 (' + shortcut('Enter') + ')'
                            : '引导当前轮次 (' + shortcut('Enter') + ')'
                        }
                        onClick={() => queue(true)}
                      >
                        <CornerDownLeft />
                        引导
                      </button>
                    )}
                    <button className="text" title="Enter" onClick={() => queue()}>
                      <ListPlus />
                      排队
                    </button>
                  </>
                )}
                {busy && thread ? (
                  <button
                    className="goButton stopButton"
                    aria-label="停止"
                    title="停止"
                    onClick={() => perform('stop', { id: thread.id })}
                  >
                    <Square fill="currentColor" />
                  </button>
                ) : (
                  <button
                    className="goButton"
                    aria-label="发送"
                    title={write && !granted ? '确认编辑权限 (Enter)' : '发送 (Enter)'}
                    disabled={!found || !choice.configId || !ready || sending}
                    onClick={() => send()}
                  >
                    {sending || attaching ? <LoaderCircle className="spin" /> : <ArrowUp />}
                  </button>
                )}
              </div>
            </div>
            <div className="footnote" inert={!!editing}>
              {recentFolders ? (
                <div className="recentAccess">
                  <button
                    className="folderFoot"
                    aria-label="会话文件权限"
                    aria-expanded={menu === 'recent'}
                    title={busy || thread?.queue?.length ? '本轮和队列结束后可切换' : (recent?.dir ?? '只读')}
                    disabled={sending || busy || !!thread?.queue?.length}
                    onClick={() => toggle('recent')}
                  >
                    {recent ? <FilePenLine /> : <Eye />}
                    <span>{permissionLabel}</span>
                    <ChevronDown />
                  </button>
                  {menu === 'recent' && (
                    <div className="scopePicker" role="group" aria-label="会话写入目录">
                      <small>写入目录</small>
                      {recentFolders.map((folder) => (
                        <button
                          key={folder.id}
                          aria-pressed={recent?.id === folder.id}
                          title={folder.dir}
                          onClick={() => changeRecent(folder.id === 'desktop' ? 'desktop' : 'default')}
                        >
                          <Folder />
                          <span>{folder.name}</span>
                          {recent?.id === folder.id && <Check />}
                        </button>
                      ))}
                      {data.canBrowse && (
                        <button
                          aria-pressed={!!customFolder}
                          title={customFolder?.dir}
                          onClick={() => changeRecent('pick')}
                        >
                          <ListPlus />
                          <span>选择其他文件夹…</span>
                          {customFolder && <Check />}
                        </button>
                      )}
                      <button aria-pressed={!recent} onClick={() => changeRecent('read')}>
                        <Eye />
                        <span>只读</span>
                        {!recent && <Check />}
                      </button>
                      {data.canBrowse && (
                        <button
                          className="newProject"
                          onClick={() => {
                            setMenu('')
                            chooseFolder()
                          }}
                        >
                          <Folder />
                          <span>在项目中新建会话</span>
                          <ArrowUpRight />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : data.canBrowse ? (
                <div className="folderControl">
                  <button
                    className="folderFoot"
                    aria-label="选择文件夹"
                    disabled={busy || sending}
                    title={project ? project.dir + ' · 切换文件夹并新建会话' : '选择本地文件夹'}
                    onClick={chooseFolder}
                  >
                    <Folder />
                    <span>{project?.name || '选择文件夹'}</span>
                    <ChevronDown />
                  </button>
                  {project && (
                    <button
                      className="icon"
                      aria-label="回到临时工作区"
                      title="回到临时工作区"
                      disabled={busy || sending}
                      onClick={clearFolder}
                    >
                      <X />
                    </button>
                  )}
                </div>
              ) : (
                <span className="folderFoot" title={project?.dir || '临时工作区'}>
                  <Folder />
                  {project?.name || '临时工作区'}
                </span>
              )}
              {project ? (
                <ChoiceGroup
                  className="taskMode modePicker"
                  role="group"
                  aria-label="工作区权限"
                  value={write ? 'edit' : plan ? 'plan' : 'read'}
                >
                  <button
                    aria-pressed={write}
                    aria-label="编码"
                    aria-description={write ? editScope : undefined}
                    aria-expanded={write ? menu === 'scope' : undefined}
                    disabled={sending || !canWrite}
                    title={
                      !canWrite
                        ? '当前策略禁止编辑'
                        : write
                          ? '编辑权限 · ' + editScope
                          : '切换到编码，发送时确认编辑权限'
                    }
                    onClick={() => {
                      if (write) toggle('scope')
                      else void changeMode('ask')
                    }}
                  >
                    {granted ? <ShieldCheck /> : <FilePenLine />}
                    编码
                  </button>
                  <button
                    disabled={sending}
                    aria-pressed={!write && !plan}
                    onClick={() => changeMode('read')}
                    title={busy ? '切换后续消息为只读，当前任务仍会继续' : '仅分析，不修改文件'}
                  >
                    <Eye />
                    只读
                  </button>
                  <button
                    disabled={sending}
                    aria-pressed={plan}
                    onClick={() => changeMode('plan')}
                    title={busy ? '后续消息只读并制定计划，当前任务仍会继续' : '先查看代码并给出实施计划'}
                  >
                    <ListChecks />
                    计划
                  </button>
                  {write && (
                    <button
                      className={'scopeLabel' + (granted ? ' editScope' : '')}
                      aria-label="切换编辑权限"
                      aria-expanded={menu === 'scope'}
                      title={'编辑权限 · ' + editScope}
                      disabled={sending || !canWrite}
                      onClick={() => toggle('scope')}
                    >
                      {editScope}
                      <ChevronDown className="scopeArrow" />
                    </button>
                  )}
                  {menu === 'scope' && write && (
                    <div className="scopePicker" role="group" aria-label="编辑权限">
                      <button aria-pressed={!granted} onClick={() => void changeMode('ask')}>
                        <FilePenLine />
                        <span>
                          每次询问
                          <small>{busy ? '当前任务继续，后续逐条确认' : '每条编码任务执行前确认'}</small>
                        </span>
                        {!granted && <Check />}
                      </button>
                      <button
                        aria-pressed={granted}
                        disabled={!granted && (busy || !!thread?.queue?.length || !choice.configId || !found)}
                        onClick={() => {
                          setMenu('')
                          if (!granted) setConfirm({ kind: 'authorize' })
                        }}
                      >
                        <ShieldCheck />
                        <span>
                          本会话可编辑
                          <small>
                            {!granted && thread?.queue?.length
                              ? '请在队列中确认权限'
                              : !granted && busy
                                ? '当前任务结束后可授权'
                                : '包括本会话排队的编码消息'}
                          </small>
                        </span>
                        {granted && <Check />}
                      </button>
                    </div>
                  )}
                </ChoiceGroup>
              ) : (
                !recentFolders && (
                  <span>
                    <LockKeyhole />
                    仅自己可见
                  </span>
                )
              )}
              {!busy && writerState && (
                <span
                  className="writerState"
                  data-writer={writerState}
                  title={
                    writerState === 'held'
                      ? 'linku 持有原会话，切换会话后释放'
                      : '其他 Codex 客户端持有原会话，释放后可继续发送'
                  }
                >
                  <LockKeyhole />
                  {writerState === 'held' ? '已连接' : '其他客户端占用'}
                </span>
              )}
              {shellPaused && (
                <button
                  className="shellPaused"
                  aria-label="恢复 PowerShell"
                  title="PowerShell 已暂停，点击恢复本会话的命令工具"
                  disabled={busy || sending}
                  onClick={toggleShell}
                >
                  <TerminalSquare />
                  <span>PowerShell 已暂停</span>
                  <RotateCw />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="footnote mobileRead">
            <LockKeyhole />
            只读
          </div>
        )}
      </div>
      {confirm && project && (
        <Dialog
          title={
            confirm.kind === 'authorize'
              ? '允许 ' + engine + ' 在本会话中编辑项目？'
              : '允许 ' + engine + ' 编辑此项目？'
          }
          close={() => setConfirm(null)}
        >
          <section className="fields permissionPrompt">
            <div className="notice">
              <Folder />
              <span>
                {project.dir.split(/(?<=[\\/])/).map((part, i) => (
                  <span key={i}>
                    {part}
                    <wbr />
                  </span>
                ))}
              </span>
            </div>
            <div>
              <p>
                {engine === 'OpenCode' || shellPaused
                  ? '可读取和编辑项目文件。'
                  : '可在工作区内执行命令和修改文件。'}
                所选模型可能接收项目内容。
              </p>
              <small>会话授权包含排队的编码消息。切换到每次询问、只读、计划或退出工作台即可收回。</small>
            </div>
            <small>
              {choice.label || '本机 ' + engine} · {choice.model || choice.base || '跟随配置'}
            </small>
          </section>
          <footer className="permissionOptions">
            <button className="text" onClick={() => setConfirm(null)}>
              取消
            </button>
            {confirm.kind === 'authorize' ? (
              <button
                className="primary"
                disabled={!canWrite || busy || sending || !!thread?.queue?.length}
                onClick={grantSession}
              >
                允许本会话编辑
              </button>
            ) : (
              <>
                <button className="text" onClick={() => decide('read')}>
                  只读发送
                </button>
                {canWrite && (
                  <>
                    <button className="primary" onClick={() => decide('turn')}>
                      允许本轮编辑
                    </button>
                    <button className="outline" onClick={() => decide('session')}>
                      允许本会话编辑
                    </button>
                  </>
                )}
              </>
            )}
          </footer>
        </Dialog>
      )}
      {details === 'files' && project ? (
        <>
          <button className="railShade" aria-label="收起项目文件" onClick={() => showDetails(false)} />
          <ProjectFiles
            key={project.id}
            project={project}
            writable={canWrite}
            quote={comment}
            relative={filePath}
            navigate={setFilePath}
            dismiss={() => showDetails(false)}
            refreshKey={String(last?.at) + ':' + last?.status}
            reference={(relative) => {
              const token = '@' + (/\s/.test(relative) ? JSON.stringify(relative) : relative) + ' '
              const start = box.current?.selectionStart ?? text.length
              const end = box.current?.selectionEnd ?? start
              const updated = text.slice(0, start) + token + text.slice(end)
              if (updated.length > 4000) return setNotice('输入不可超过 4000 字')
              // Set the caret before the next input event can replace the user's selection.
              flushSync(() => setText(updated))
              if (window.matchMedia('(max-width: 1000px)').matches) showDetails(false)
              box.current?.focus()
              box.current?.setSelectionRange(start + token.length, start + token.length)
            }}
          />
        </>
      ) : details === 'diff' && project && project.git !== false ? (
        <>
          <button className="railShade" aria-label="收起代码变更" onClick={() => showDetails(false)} />
          <Changes
            comment={host ? comment : undefined}
            project={project}
            dismiss={() => showDetails(false)}
            refreshKey={String(last?.at) + ':' + last?.status}
          />
        </>
      ) : (
        details &&
        thread && (
          <>
            <button className="railShade" aria-label="收起详情面板" onClick={() => showDetails(false)} />
            <Details
              key={thread.id}
              thread={thread}
              perform={perform}
              dismiss={() => showDetails(false)}
              jump={(i) => {
                history.jump(i)
                if (window.matchMedia('(max-width: 1000px)').matches) showDetails(false)
              }}
            />
          </>
        )
      )}
    </div>
  )
}
