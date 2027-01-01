import { launchCover } from './launch'
import { ChoiceGroup, useSelectionMotion } from './motion'
import { isMac, shortcut } from './platform'
import { TaskDesk, taskList } from './operations'
import { ListChecks } from 'lucide-react'
import { mergeFeed, useHistories } from './feed'
import { Panel, WorkbenchLayout } from './panels'
import { createRoot } from 'react-dom/client'
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'
import {
  LogOut,
  ArrowUpRight,
  Plus,
  Search,
  Headset,
  PanelLeft,
  MessageSquare,
  Inbox,
  Users,
  Settings2,
  Check,
  ShieldCheck,
  ChevronRight,
  SquarePen,
  Sun,
  Moon,
  UserRound,
  Layers,
  Send,
  LoaderCircle,
  ChevronLeft,
  PanelLeftClose,
  PanelLeftOpen,
  LockKeyhole,
  CirclePause,
  CircleAlert,
  PanelRight,
  X,
} from 'lucide-react'
import { api, boot, connect, hasHost } from './api'
import {
  Glyph,
  Emblem,
  EngineIcon,
  ThreadTitle,
  SignIn,
  Dialog,
  Composer,
  Message,
  stamp,
  shortDate,
  when,
  statuses,
  explanations,
  Pick,
} from './ui'
import { Publish, Transfer } from './knowledge'
import { CopyButton, ModelAnswer } from './answer'
import { RemoteDesk } from './remote'
import { AgentEditor } from './dialogs'
import { UpdateBadge } from './updates'
import { Settings as WorkbenchSettings } from './settings'
import { Portrait } from './account'
import { PrivateChat, LiveStatus } from './chat'
import { ThreadList } from './projects'
import { ProjectList } from './project-tree'
import { ThreadMenu, type MenuAnchor } from './thread-menu'
import { ModelPicker, defaults } from './providers'
import { Files, FileDiff, Pin, ArchiveRestore } from 'lucide-react'
import './style.css'
import './workbench.css'
import './studio.css'
import './next.css'
import './settings.css'
import './attachments.css'
import './workspace.css'
import './desk.css'
import './operations.css'
import './interaction.css'
import './motion.css'
import { sidebarKeys } from './keyboard'
import { Handoff } from './usage'
import { ExportThread } from './export'
import type { DetailsMode, InitialChat } from './chat'
import {
  defaultPreferences,
  errorMessage,
  type Agent,
  type EditableAgent,
  type InboxTicket,
  type Perform,
  type Save,
  type Snapshot,
  type Thread,
} from '../shared/contracts'
interface Route {
  page: 'team' | 'inbox' | 'private' | 'chat'
  id?: string | null
  initial?: InitialChat
}
type Nav = (page: Route['page'], id?: string | null, initial?: InitialChat) => void
type Modal =
  | { type: 'editor'; agent: EditableAgent | null }
  | { type: 'search' | 'desk' }
  | { type: 'settings'; account?: boolean; updates?: number }
  | { type: 'delete'; id: string }
type Open = (id: string) => void
type Edit = (agent: EditableAgent | null) => void
function Directory({ data, open, edit }: { data: Snapshot; open: Open; edit: Edit }) {
  const support = data.user.role === 'support'
  return (
    <div className="scroll">
      <div className="roster">
        {(support
          ? [['support', '可咨询的助手']]
          : [
              ['dept', '部门公用'],
              ['team', '同事共享'],
              ['own', '我的共享'],
            ]
        ).map(([key, label]) => {
          const agents = data.agents.filter((a) => support || a.category === key)
          if (!agents.length) return null
          return (
            <section className="group" key={key}>
              <h3>
                {label}
                <span>{agents.length}</span>
              </h3>
              {agents.map((a) => {
                const own = a.category === 'own'
                const scope =
                  [a.team ? '团队' : '', a.support ? '客服' : ''].filter(Boolean).join('、') || '已暂停'
                return (
                  <div className="entry" key={a.id}>
                    <button className="identity" onClick={() => open(a.id)}>
                      <Glyph agent={a} />
                      <div className="profile">
                        <div className="inline">
                          <h2>{a.title}</h2>
                          {!support && a.engine && <Emblem name={a.engine} />}
                          {a.example && <span className="example">示例</span>}
                        </div>
                        <p>{a.about}</p>
                        {!support && (
                          <small className="mobileMeta">
                            {a.edit ? scope : a.author}
                            {a.example ? ' · 示例' : ''}
                          </small>
                        )}
                      </div>
                    </button>
                    {!support && (
                      <div className="entryMeta">
                        {a.edit ? (
                          <>
                            <span className={'stateDot ' + (!a.team && !a.support ? 'paused' : '')} />
                            {scope}
                          </>
                        ) : (
                          <>
                            <UserRound />
                            {a.author}
                          </>
                        )}
                      </div>
                    )}
                    <div className="actions">
                      <button
                        className="askAgent"
                        aria-label={(own ? '试用' : '提问') + a.title}
                        onClick={() => open(a.id)}
                      >
                        {own ? '试用' : '提问'}
                        <ArrowUpRight />
                      </button>
                      {a.edit && (
                        <button
                          className="icon"
                          title="管理共享"
                          aria-label={'管理' + a.title}
                          onClick={() => edit(a)}
                        >
                          <Settings2 />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          )
        })}
        {!data.agents.length && (
          <div className="center empty">
            <Users />
            <h2>暂无可用助手</h2>
            <p>{support ? '请联系负责人开放客服访问。' : '共享一个助手，让同事可以向它提问。'}</p>
          </div>
        )}
      </div>
    </div>
  )
}
function Transcript({ children, track }: { children: React.ReactNode; track: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [track])
  return (
    <div ref={ref} className="scroll transcript">
      <div className="reading">{children}</div>
    </div>
  )
}

function Chat({ data, agent, perform }: { data: Snapshot; agent: Agent; perform: Perform }) {
  const [busy, setBusy] = useState(false)
  const qs = data.tickets
    .filter((t) => t.user === undefined || t.user === data.user.id)
    .filter((t) => t.agent === agent.id)
    .reverse()
  const send = async (question: string) => {
    if (busy) return
    setBusy(true)
    try {
      return await perform('ask', { agent: agent.id, question })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Transcript track={qs.length + ':' + qs.at(-1)?.state}>
        <div className="intro">
          <Glyph agent={agent} />
          <div>
            <h2>{agent.title}</h2>
            <p>{agent.about}</p>
          </div>
        </div>
        {qs.map((t) => (
          <div key={t.id}>
            <Message question author="我" time={t.at}>
              {t.question}
            </Message>
            <Message
              badge={<Glyph small agent={agent} />}
              author={agent.title}
              time={t.at}
              error={t.state === 'blocked'}
            >
              {t.reply ? <ModelAnswer text={t.reply} /> : explanations[t.state]}
            </Message>
          </div>
        ))}
      </Transcript>
      <div className="composerarea">
        <div className="prompts">
          {agent.topics.slice(0, 4).map((topic) => (
            <button disabled={busy} className="outline" key={topic} onClick={() => send(topic)}>
              {topic}
              <ArrowUpRight />
            </button>
          ))}
        </div>
        <Composer send={send} disabled={busy} placeholder={'向' + agent.title + '提问，请勿填写客户信息'}>
          <ShieldCheck />
          标准问答优先 · 其他问题由负责人确认
        </Composer>
      </div>
    </>
  )
}

function Review({
  ticket: t,
  agent,
  data,
  perform,
  back,
}: {
  ticket: InboxTicket
  agent?: Agent
  data: Snapshot
  perform: Perform
  back: () => void
}) {
  const [draft, setDraft] = useState(t.draft || '')
  const [engine, setEngine] = useState(agent?.engine || 'DSH')
  const [model, setModel] = useState(() => defaults(engine))
  const [checking, setChecking] = useState(false)
  const [starting, setRunning] = useState(false)
  const running = starting || !!data.activity?.[t.id]
  const active = agent && (t.type === 'support' ? agent.support : agent.team || t.user === data.user.id)
  const editable = t.state === 'pending'
  const handoff = async (hold: boolean) => {
    const ok = await perform('respond', { id: t.id, revision: t.revision, hold, reply: draft })
    if (ok) back()
  }
  const generate = async () => {
    setChecking(false)
    setRunning(true)
    try {
      await perform('draft', {
        id: t.id,
        revision: t.revision,
        engine,
        configId: model.configId,
        model: model.model,
        serviceTier: model.serviceTier,
      })
    } finally {
      setRunning(false)
    }
  }
  return (
    <div className="scroll">
      <article className="reading review">
        <div className="spread">
          <button className="text" onClick={back}>
            <ChevronLeft />
            返回收件箱
          </button>
          <span className="status">{statuses[t.state]}</span>
        </div>
        <Message
          question
          author={t.author + ' · ' + (t.type === 'support' ? '客服' : '团队成员')}
          time={t.at}
        >
          {t.question}
        </Message>
        <h2 className="inline">
          <Glyph agent={agent} small />
          {t.title}
        </h2>
        {editable ? (
          <>
            <div className="spread draftbar">
              <span className="meta">
                <LockKeyhole />
                回复草稿仅负责人可见
                {!running && draft && <CopyButton text={draft} label="复制草稿" />}
              </span>
              {active && !t.external && data.user.role === 'host' && (
                <div className="inline">
                  <Pick
                    value={engine}
                    change={(e) => {
                      setEngine(e)
                      setModel(defaults(e))
                    }}
                  />
                  <ModelPicker
                    key={engine}
                    compact
                    engine={engine}
                    value={model}
                    onChange={setModel}
                    disabled={running}
                  />
                  {running ? (
                    <button className="outline" onClick={() => perform('stop', { id: t.id })}>
                      停止
                    </button>
                  ) : (
                    <button className="outline" disabled={!model.configId} onClick={() => setChecking(true)}>
                      重新起草
                    </button>
                  )}
                </div>
              )}
            </div>
            {checking && (
              <Dialog title={'用 ' + engine + ' 起草回复？'} close={() => setChecking(false)}>
                <section className="fields">
                  <p>
                    将这条提问和「{t.title}」已发布的问答交给 {model.label || engine} ·{' '}
                    {model.model || model.base || '默认模型'}。请确认允许该模型处理这些资料。结果仍需你确认。
                  </p>
                  <div className="notice">{t.question}</div>
                </section>
                <footer>
                  <button className="text" onClick={() => setChecking(false)}>
                    取消
                  </button>
                  <button className="primary" onClick={generate}>
                    确认起草
                  </button>
                </footer>
              </Dialog>
            )}
            {running && <LiveStatus job={data.activity?.[t.id]} />}
            {!running && <Transfer t={t} perform={perform} />}
            {!active && <div className="notice">该入口已关闭，恢复共享后才能回复。</div>}
            <textarea
              className="draft"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={3000}
              aria-label="回复草稿"
              placeholder={running ? '正在起草…' : '输入可以发给提问者的答复'}
              disabled={running}
            />
            <div className="spread">
              <button className="outline" disabled={running} onClick={() => handoff(true)}>
                标记转人工
              </button>
              <button
                className="primary"
                disabled={!active || !draft.trim() || running}
                onClick={() => handoff(false)}
              >
                <Send />
                确认回复
              </button>
            </div>
          </>
        ) : (
          <div className="body">
            {t.reply ? (
              <ModelAnswer text={t.reply}>
                <Publish q={t.question} a={t.reply} data={data} />
              </ModelAnswer>
            ) : (
              explanations[t.state]
            )}
          </div>
        )}
      </article>
    </div>
  )
}

function TicketList({ items, open }: { items: InboxTicket[]; open: Open }) {
  const [all, setAll] = useState(!items.some((t) => t.state === 'pending'))
  const shown = items.filter((t) => all || t.state === 'pending')
  return (
    <div className="scroll">
      <div className="reading ticketlist">
        <ChoiceGroup value={all} className="segments">
          <button aria-pressed={!all} onClick={() => setAll(false)}>
            待确认
          </button>
          <button aria-pressed={all} onClick={() => setAll(true)}>
            全部
          </button>
        </ChoiceGroup>
        {!shown.length && (
          <div className="center empty">
            <Check />
            <h2>暂无待处理问题</h2>
          </div>
        )}
        {shown.map((t) => (
          <button className="ticket" key={t.id} onClick={() => open(t.id)}>
            <div className="grow">
              <div className="inline">
                <strong>{t.author}</strong>
                <small>
                  {t.type === 'support' ? '客服' : '团队成员'} · {t.title}
                  {t.example ? ' · 示例' : ''}
                </small>
              </div>
              <p>{t.question}</p>
              <small>{stamp(t.at)}</small>
            </div>
            <span className={'status ' + (t.state === 'pending' ? 'waiting' : '')}>{statuses[t.state]}</span>
            <ChevronRight />
          </button>
        ))}
      </div>
    </div>
  )
}

function excerpt(body: string, needle: string) {
  const i = body.toLowerCase().indexOf(needle)
  return (
    <>
      {i > 18 ? '…' : ''}
      {body.slice(Math.max(0, i - 18), i)}
      <mark>{body.slice(i, i + needle.length)}</mark>
      {body.slice(i + needle.length, i + needle.length + 42)}
    </>
  )
}
function SearchPanel({ data, nav, close }: { data: Snapshot; nav: Nav; close: () => void }) {
  const [query, change] = useState(''),
    [index, choose] = useState(0)
  const needle = query.trim().toLowerCase()
  const byTime = /^\d{1,2}:\d{2}$/.test(needle)
  const entries = [
    ...data.threads
      .filter((t) => !t.archived || needle.length > 0)
      .sort((a, b) => b.at - a.at)
      .map((t) => {
        const turn = needle
          ? t.pairs.findIndex(
              (p) =>
                [p.q, p.a, ...(p.steers || []), ...(p.attachments || []).map((f) => f.name)].some((s) =>
                  s.toLowerCase().includes(needle)
                ) ||
                (byTime && stamp(p.at).endsWith(needle))
            )
          : -1
        return {
          id: t.id,
          page: 'private' as const,
          title: t.title,
          label: [
            t.archived && '已归档',
            data.projects.find((p) => p.id === t.projectId)?.name,
            t.engine,
            stamp(t.pairs[turn]?.at ?? t.at),
          ]
            .filter(Boolean)
            .join(' · '),
          turn,
          match:
            turn < 0
              ? ''
              : [
                  t.pairs[turn].q,
                  t.pairs[turn].a,
                  ...(t.pairs[turn].steers || []),
                  ...(t.pairs[turn].attachments || []).map((f) => f.name),
                ].find((s) => s.toLowerCase().includes(needle)),
          icon: <EngineIcon name={t.engine} />,
        }
      }),
    ...data.agents.map((a) => ({
      id: a.id,
      page: 'chat' as const,
      title: a.title,
      label: '团队助手',
      icon: <Glyph agent={a} small />,
    })),
    ...data.tickets
      .filter((t) => t.inbox)
      .map((t) => ({
        id: t.id,
        page: 'inbox' as const,
        title: t.question,
        label: '收件箱',
        icon: <Inbox />,
      })),
  ]
    .filter(
      (e) => (e.title + e.label).toLowerCase().includes(needle) || (e.page === 'private' && e.turn >= 0)
    )
    .slice(0, 12)
  const open = (i: number) => {
    const item = entries[i]
    if (item) {
      close()
      nav(
        item.page,
        item.id,
        item.page === 'private' && item.turn >= 0
          ? { turn: item.turn, query: item.match ? query.trim() : undefined, key: Date.now() }
          : undefined
      )
    }
  }
  return (
    <Dialog title="搜索工作台" close={close}>
      <section className="fields searchPanel">
        <input
          type="search"
          autoFocus
          aria-label="搜索关键词"
          placeholder="搜索会话、问答、代码、附件或文件夹"
          value={query}
          onChange={(e) => {
            change(e.target.value)
            choose(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              // The dialog closes on keydown. Don't let the same Enter also
              // activate the button that regains focus behind it.
              e.preventDefault()
              open(index)
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const n = Math.min(entries.length - 1, Math.max(0, index + (e.key === 'ArrowDown' ? 1 : -1)))
              choose(n)
              e.currentTarget.parentElement
                ?.querySelectorAll('button')
                [n]?.scrollIntoView({ block: 'nearest' })
            }
          }}
        />
        {!entries.length && <small>没有找到匹配项</small>}
        {entries.map((e, i) => (
          <button key={e.page + e.id} className={i === index ? 'chosen' : ''} onClick={() => open(i)}>
            {e.icon}
            <span>
              {e.title}
              {e.page === 'private' && e.match && (
                <small className="matchExcerpt">{excerpt(e.match, needle)}</small>
              )}
            </span>
            <small>{e.label}</small>
          </button>
        ))}
      </section>
    </Dialog>
  )
}

function Workspace({
  data: snapshot,
  save,
  preview,
  switchRole,
}: {
  data: Snapshot
  save: Save
  preview: boolean
  switchRole: () => void
}) {
  const host = snapshot.user.role === 'host',
    cs = snapshot.user.role === 'support'
  const prefs = snapshot.preferences ?? defaultPreferences
  const showTeam = host ? prefs.teamUI : (snapshot.remote?.teamUI ?? true)
  // Limit personal search and navigation to the user's own sessions. Server permissions are separate.
  const [split, setSplitId] = useState(''),
    [pickSplit, chooseSplit] = useState(false)
  const homeProject = prefs.start === 'project' ? snapshot.lastProjectId : undefined
  const [route, go] = useState<Route>(() =>
    host ? { page: 'private', initial: { projectId: homeProject } } : { page: showTeam ? 'team' : 'private' }
  )
  useEffect(() => {
    if (!showTeam && route.page !== 'private') go({ page: 'private', initial: { projectId: homeProject } })
  }, [showTeam, route.page, homeProject])
  const [modal, setModal] = useState<Modal | null>(null),
    [drawer, setDrawer] = useState(false),
    [warning, setWarning] = useState('')
  useEffect(() => {
    if (!host) return
    return window.linkuUpdates?.onOpen(() => {
      setDrawer(false)
      setModal({ type: 'settings', updates: Date.now() })
    })
  }, [host])
  const [fold, setFold] = useState(false),
    [projectsFolded, setProjectsFolded] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [details, showDetails] = useState<DetailsMode>(false)
  const [loggingOut, logout] = useState(false)
  const [menu, setMenu] = useState<(MenuAnchor & { id: string }) | null>(null)
  const dismissMenu = useCallback(() => setMenu(null), [])
  const [threadDialog, dialogFor] = useState<{ id: string; type: 'transfer' | 'export' }>()
  const [usage, usageView] = useState(false)
  const {
    data: loaded,
    waiting,
    failed,
  } = useHistories(
    snapshot,
    [route.id, split, threadDialog?.id, menu?.id],
    modal?.type === 'search' || (modal?.type === 'settings' && usage)
  )
  const data = showTeam ? loaded : { ...loaded, agents: [], tickets: [] }
  const dialogThread = data.threads.find((t) => t.id === threadDialog?.id)
  const menuThread = menu && data.threads.find((t) => t.id === menu.id)
  const deleteThread = modal?.type === 'delete' && data.threads.find((t) => t.id === modal.id)
  const menuFor = (t: Thread) => (host ? (anchor: MenuAnchor) => setMenu({ ...anchor, id: t.id }) : undefined)
  const side = data.threads.find(
    (t) => t.id === split && t.id !== route.id && !t.archived && route.page === 'private'
  )
  // Keep unsynced text local to this workspace while switching or reopening panes.
  const [pendingDrafts] = useState(() => new Map<string, string>())
  useEffect(() => {
    for (const [id, value] of pendingDrafts) {
      if ((data.drafts?.['thread:' + id] ?? '') === value || !data.threads.some((t) => t.id === id)) {
        pendingDrafts.delete(id)
      }
    }
  }, [data.drafts, data.threads, pendingDrafts])
  const sideDraft = useRef<InitialChat>(null)
  const [sideMode, setSideMode] = useState<DetailsMode>(false),
    [sidePath, setSidePath] = useState('')
  const setSplit = (id: string) => {
    setSplitId(id)
    setSideMode(false)
    setSidePath('')
    setDrawer(false)
  }
  useEffect(() => {
    if (split && !side) setSplitId('')
  }, [split, side])
  const [unread, setUnread] = useState<string[]>([])
  const activeJobs = useRef(data.running)
  useEffect(() => {
    const done = activeJobs.current.filter((k) => !data.running.includes(k))
    activeJobs.current = data.running
    setUnread((old) => {
      if (!done.length && !old.some((id) => id === route.id || id === side?.id)) return old
      return [...new Set([...old, ...done])].filter((id) => id !== route.id && id !== side?.id)
    })
  }, [data.running, route.id, side?.id])
  const sideList = useRef<HTMLDivElement>(null)
  useSelectionMotion(sideList, route.id, '.thread[aria-current=page]')
  const draft = useRef<InitialChat>(null)
  const [filePath, setFilePath] = useState('')
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark')
  const agent = data.agents.find((a) => a.id === route.id)
  const thread = data.threads.find((t) => t.id === route.id)
  // Keep both visible panes connected across Alt+Tab. Search, history loading and
  // background jobs must never count as viewing a conversation.
  const viewed =
    host && data.codexViews && route.page === 'private'
      ? [thread, side]
          .flatMap((t) =>
            t &&
            t.engine === 'Codex' &&
            !t.archived &&
            (t.codexSession?.storage === 'native' || data.running.includes(t.id))
              ? [t.id]
              : []
          )
          .join(',')
      : ''
  const hadViews = useRef(false)
  useEffect(() => {
    if (!viewed && !hadViews.current) return
    const ctl = new AbortController()
    const sync = () => {
      hadViews.current = !!viewed
      void api('codex-views', { ids: viewed ? viewed.split(',') : [] }, false, ctl.signal).catch(() => {})
    }
    const timer = window.setTimeout(sync, viewed ? 100 : 0)
    const pulse = viewed ? window.setInterval(sync, 8000) : undefined
    return () => {
      ctl.abort()
      window.clearTimeout(timer)
      window.clearInterval(pulse)
    }
  }, [viewed])
  useEffect(() => {
    const release = () => {
      if (hadViews.current) void api('codex-views', { ids: [] }).catch(() => {})
    }
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])
  const project = data.projects.find((p) => p.id === (thread?.projectId || route.initial?.projectId))
  const inbox = data.tickets.filter((t): t is InboxTicket => t.inbox === true)
  const ticket = inbox.find((t) => t.id === route.id)
  const pending = inbox.filter((t) => t.state === 'pending').length
  const shared = [
    ...new Set(data.tickets.filter((t) => !t.inbox || t.user === data.user.id).map((t) => t.agent)),
  ]
    .map((k) => data.agents.find((a) => a.id === k))
    .filter((a) => a !== undefined)
  const close = () => setModal(null)
  const previousSelection = useRef<{ id: string; restore: () => void } | null>(null)
  const flushProject = useRef<(() => Promise<void>) | null>(null)
  const nav: Nav = (page, id, initial) => {
    if (page !== 'private') void flushProject.current?.()
    previousSelection.current = null
    dismissMenu()
    if (page !== 'private' || id === split) setSplit('')
    go({ page, id, initial })
    setWarning('')
    setDrawer(false)
    const target =
      page === 'private' && (initial?.projectId || data.threads.find((t) => t.id === id)?.projectId)
    if (target && target === project?.id) {
      if (details === true || window.matchMedia('(max-width: 1000px)').matches) showDetails(false)
    } else {
      setFilePath('')
      showDetails(target && window.matchMedia('(min-width: 1001px)').matches ? 'files' : false)
    }
  }
  const selectThread = (id: string) => {
    if (route.page === 'private' && route.id === id) {
      previousSelection.current = null
      dismissMenu()
      setDrawer(false)
      return
    }
    // Keep just the previous navigation state, not an extra mounted conversation.
    const previous =
      !thread && route.page === 'private'
        ? { ...route, initial: { ...route.initial, ...draft.current } }
        : route
    nav('private', id)
    previousSelection.current = {
      id,
      restore: () => {
        go(previous)
        showDetails(details)
        setFilePath(filePath)
        setSplitId(split)
        setSideMode(sideMode)
        setSidePath(sidePath)
      },
    }
  }
  const team = () => nav('team')
  const edit: Edit = (a) => setModal({ type: 'editor', agent: a })
  const open: Open = (id) => nav('chat', id)
  const search = () => {
    setModal({ type: 'search' })
    setDrawer(false)
  }
  const create = () => nav('private', null, { key: Date.now(), text: '' })
  const newProjectChat = (projectId: string) =>
    nav('private', null, {
      ...(prefs.engine === 'auto' && !data.presets?.some((p) => p.projectId === projectId)
        ? draft.current
        : {}),
      text: '',
      key: Date.now(),
      projectId,
    })
  const changeFolder = (projectId?: string) =>
    nav('private', null, {
      ...(projectId && data.presets?.some((p) => p.projectId === projectId)
        ? { text: draft.current?.text }
        : draft.current),
      key: Date.now(),
      projectId,
    })
  const perform: Perform = async (name, body) => {
    try {
      setWarning('')
      return await save(name, body)
    } catch (e) {
      setWarning(errorMessage(e))
      return null
    }
  }
  // Persist the final project only once after rapid clicks or an inline rename.
  useEffect(() => {
    if (!host || !project || project.id === data.lastProjectId) return
    const persist = async () => {
      window.clearTimeout(timer)
      flushProject.current = null
      await perform('select-project', { projectId: project.id })
    }
    const timer = window.setTimeout(persist, 300)
    flushProject.current = persist
    return () => {
      flushProject.current = null
      window.clearTimeout(timer)
    }
  }, [host, project?.id, data.lastProjectId])
  const chooseFolder = async () => {
    const result = await perform('add-project', {})
    if (!result?.id) return
    setProjectsFolded(false)
    if (result.id !== project?.id) changeFolder(result.id)
    else {
      setDrawer(false)
      setFilePath('')
      showDetails('files')
    }
  }
  const item = (icon: React.ReactNode, label: string, onclick: () => void, active: boolean, count = 0) => (
    <button className={'navitem ' + (active ? 'current' : '')} onClick={onclick}>
      {icon}
      <span>{label}</span>
      {count > 0 && <em>{count}</em>}
    </button>
  )
  useLayoutEffect(() => {
    if (!host) return
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const next = prefs.theme === 'system' ? scheme.matches : prefs.theme === 'dark'
      document.documentElement.dataset.theme = next ? 'dark' : 'light'
    }
    apply()
    scheme.addEventListener('change', apply)
    return () => scheme.removeEventListener('change', apply)
  }, [host, prefs.theme])
  const theme = () => {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('theme', next)
    setDark(!dark)
  }
  const navTeam = cs ? '客服咨询' : '团队 Agent'
  const threads = data.threads
    .filter((t) => !t.archived)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.at - a.at)
  const tasks = host ? taskList(data) : []
  const recent = threads.filter((t) => !t.projectId)
  useEffect(() => {
    if (route.page !== 'private' || thread?.archived) return
    if (project) setProjectsFolded(false)
    else setFold(false)
    const id = requestAnimationFrame(() => {
      const list = sideList.current
      if (!list) return
      list
        .querySelector(thread || project ? '[aria-current="page"]' : '.recentThreads .label')
        ?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(id)
  }, [route, project?.id, thread?.id, thread?.at, thread?.archived])
  const today = new Date().toDateString()
  const short = (t: number) => (new Date(t).toDateString() === today ? when(t) : shortDate(t))
  const renameThread = (t: Thread) =>
    host ? (title: string) => perform('update-thread', { id: t.id, title }) : undefined
  const renderThread = (t: Thread) => {
    const last = t.pairs.at(-1)
    return (
      <ThreadTitle
        key={t.id}
        name={t.title}
        aria-description={t.engine}
        title={[t.title, data.projects.find((p) => p.id === t.projectId)?.dir, t.engine, stamp(t.at)]
          .filter(Boolean)
          .join(' · ')}
        aria-current={route.id === t.id ? 'page' : undefined}
        className={'navitem thread ' + (route.id === t.id ? 'selected' : '')}
        open={() => selectThread(t.id)}
        restoreOnRename={() => {
          if (previousSelection.current?.id === t.id) previousSelection.current.restore()
          previousSelection.current = null
        }}
        rename={renameThread(t)}
        menu={menuFor(t)}
        menuOpen={menu?.id === t.id}
      >
        <EngineIcon name={t.engine} />
        <span>{t.title}</span>
        {unread.includes(t.id) && <i className="unread" title="未读" />}
        {t.pinned && <Pin className="pinned" />}
        {data.activity?.[t.id]?.approval || data.activity?.[t.id]?.input ? (
          <small className="needsAction">待确认</small>
        ) : last?.status === 'busy' ? (
          <LoaderCircle className="spin" />
        ) : (
          <>
            {last?.status === 'error' &&
              (last.a === '已停止' ? (
                <CirclePause className="stopped" aria-label="已停止" />
              ) : (
                <CircleAlert className="fault" aria-label="发送失败" />
              ))}
            {prefs.timestamps && <time>{short(t.at)}</time>}
          </>
        )}
      </ThreadTitle>
    )
  }
  const historyRow = (t: Thread) => (
    <div className="historyRow" key={t.id}>
      {renderThread(t)}
    </div>
  )
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || document.querySelector('dialog[open]'))
        return
      if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const area = e.target instanceof Element && e.target.closest('.chatBody')
        const curtain = document.querySelector<HTMLButtonElement>('.curtain')
        const shade = curtain?.offsetWidth
          ? curtain
          : (area || document).querySelector<HTMLButtonElement>('.railShade')
        if (shade?.offsetWidth) {
          e.preventDefault()
          const body = shade.closest('.chatBody')
          const back = body?.closest('.secondary')
            ? body.querySelector<HTMLElement>('textarea')
            : document.querySelector<HTMLElement>('.toolbar button[aria-pressed=true]')
          shade.click()
          back?.focus({ preventScroll: true })
        }
        return
      }
      if (
        e.altKey &&
        !e.ctrlKey &&
        e.metaKey === isMac &&
        !e.shiftKey &&
        ['ArrowUp', 'ArrowDown'].includes(e.key)
      ) {
        if (
          e.target instanceof Element &&
          e.target.closest('select, input, [contenteditable=true], [role=dialog], [role=menu]')
        )
          return
        const rows = Array.from(sideList.current?.querySelectorAll<HTMLButtonElement>('.navitem.thread') ?? [])
        const i = rows.findIndex((row) => row.getAttribute('aria-current') === 'page')
        const next =
          rows[i < 0 ? (e.key === 'ArrowUp' ? rows.length - 1 : 0) : i + (e.key === 'ArrowUp' ? -1 : 1)]
        if (next) {
          e.preventDefault()
          next.click()
        }
        return
      }
      if (!e.ctrlKey && !e.metaKey) return
      dismissMenu()
      if (host && e.key === ',') {
        e.preventDefault()
        setDrawer(false)
        setModal({ type: 'settings' })
      }
      if (host && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setModal({ type: 'desk' })
      }
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search()
      }
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setCollapsed((s) => !s)
      }
      if (host && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        create()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [host])
  let title: React.ReactNode = navTeam,
    body,
    tools,
    mark: React.ReactNode = cs ? <Headset /> : <Users />
  if (route.page === 'chat' && agent) {
    title = agent.title
    mark = <Glyph small agent={agent} />
    body = <Chat key={agent.id} {...{ data, agent, perform }} />
    tools = agent.edit ? (
      <button className="text" onClick={() => edit(agent)}>
        <Settings2 />
        管理共享
      </button>
    ) : (
      <span className="meta">
        <ShieldCheck />
        {agent.author || '客服'}
      </span>
    )
  } else if (route.page === 'private' && (thread || host)) {
    title = !thread ? (
      '新会话'
    ) : (
      <>
        {project && (
          <>
            <span className="threadPath">{project.name}</span>
            <ChevronRight className="crumbDivider" aria-hidden="true" />
          </>
        )}
        {host ? (
          <ThreadTitle
            key={thread.id}
            name={thread.title}
            className="sessionName"
            title="双击重命名"
            rename={renameThread(thread)}
            menu={menuFor(thread)}
          />
        ) : (
          thread.title
        )}
      </>
    )
    mark = thread ? <EngineIcon name={thread.engine} /> : null
    body =
      thread && waiting(thread.id) ? (
        <div className="center">
          <LoaderCircle className="spin" />
        </div>
      ) : (
        <PrivateChat
          key={thread?.id || route.initial?.key || 'new'}
          {...{ data, thread, perform, save, details, showDetails, filePath, setFilePath, pendingDrafts }}
          draft={draft}
          beside={setSplit}
          chooseFolder={chooseFolder}
          clearFolder={() => changeFolder()}
          initial={route.initial}
          open={(id, initial) => nav('private', id, initial)}
        />
      )
    if (project || (thread && (!host || thread.archived)))
      tools = (
        <div className="threadActions">
          {host && thread?.archived && (
            <button
              className="text"
              title="恢复会话"
              aria-label="恢复会话"
              onClick={() => perform('update-thread', { id: thread.id, archived: false })}
            >
              <ArchiveRestore />
              恢复
            </button>
          )}
          {project && (
            <button
              className="icon filesToggle"
              aria-label="项目文件"
              title="项目文件"
              aria-pressed={details === 'files'}
              onClick={() => showDetails(details === 'files' ? false : 'files')}
            >
              <Files />
            </button>
          )}
          {project && project.git !== false && (
            <button
              className="icon diffToggle"
              aria-label="代码变更"
              title="代码变更"
              aria-pressed={details === 'diff'}
              onClick={() => showDetails(details === 'diff' ? false : 'diff')}
            >
              <FileDiff />
            </button>
          )}
          {!host && thread && (
            <button
              className="icon"
              title="会话详情"
              aria-label="会话详情"
              aria-pressed={details === true}
              onClick={() => showDetails(details !== true)}
            >
              <PanelRight />
            </button>
          )}
        </div>
      )
  } else if (!showTeam) {
    mark = <MessageSquare />
    title = '我的会话'
    body = (
      <div className="phoneThreads">
        {recent.map(renderThread)}
        {!recent.length && <small>暂无会话</small>}
      </div>
    )
  } else if (route.page === 'inbox' && !cs) {
    title = ticket?.title || '收件箱'
    mark = <Inbox />
    body = ticket ? (
      <Review
        data={data}
        key={ticket.id + '-' + ticket.revision}
        ticket={ticket}
        agent={data.agents.find((a) => a.id === ticket.agent)}
        perform={perform}
        back={() => nav('inbox')}
      />
    ) : (
      <TicketList items={inbox} open={(id) => nav('inbox', id)} />
    )
  } else {
    body = <Directory {...{ data, open, edit }} />
    tools = !cs && (
      <button className="primary newAgent" onClick={() => edit(null)}>
        <Plus />
        共享助手
      </button>
    )
  }
  return (
    <WorkbenchLayout
      className={'shell ' + (drawer ? 'showmenu ' : '') + (collapsed ? 'collapsed' : '')}
      prefs={prefs}
      persist={host ? perform : undefined}
      mode={side ? 'split' : route.page === 'private' && details ? 'panel' : 'single'}
    >
      {drawer && <button className="curtain" aria-label="关闭侧栏" onClick={() => setDrawer(false)} />}
      <Panel className="sidebar" left>
        <div className="brand">
          <button
            className="brandHome"
            onClick={() =>
              host
                ? nav('private', null, { key: Date.now(), projectId: homeProject })
                : showTeam
                  ? team()
                  : nav('private')
            }
            title="回到工作台"
          >
            <img src="/icon-192.png" alt="linku 应用图标" />
            <span>linku</span>
          </button>
          <div className="expand" />
          <button
            className="icon"
            aria-label="搜索工作台"
            title={'搜索 (' + shortcut('K') + ')'}
            onClick={search}
          >
            <Search />
          </button>
          <button
            className="icon desktopFold"
            aria-label="切换侧栏"
            title={'切换侧栏 (' + shortcut('B') + ')'}
            onClick={() => setCollapsed(true)}
          >
            <PanelLeftClose />
          </button>
        </div>
        {host && (
          <nav className="workspaceNav">
            <button
              className="navitem"
              aria-label="新建个人会话"
              title={'新建个人会话 (' + shortcut('N') + ')'}
              onClick={create}
            >
              <SquarePen />
              新建会话
              <kbd aria-hidden="true">{shortcut('N')}</kbd>
            </button>
          </nav>
        )}
        {showTeam && (
          <nav>
            {item(cs ? <Headset /> : <Users />, navTeam, team, route.page === 'team')}
            {!cs && item(<Inbox />, '收件箱', () => nav('inbox'), route.page === 'inbox', pending)}
          </nav>
        )}
        {!!tasks.length && (
          <nav>
            {item(
              <ListChecks />,
              tasks[0].group === 0 ? '等我处理' : tasks[0].group === 1 ? '进行中' : '待验收',
              () => setModal({ type: 'desk' }),
              false,
              tasks.filter((t) => t.group === tasks[0].group).length
            )}
          </nav>
        )}
        <div className="navbody" ref={sideList} onKeyDown={sidebarKeys}>
          {host && (data.canBrowse || data.projects.length > 0) && (
            <section className="projectTree" aria-label="项目">
              <div className="label split">
                <button
                  className="sectionToggle"
                  onClick={() => setProjectsFolded(!projectsFolded)}
                  aria-expanded={!projectsFolded}
                >
                  项目
                  <ChevronRight />
                </button>
                {data.canBrowse && (
                  <button className="icon" aria-label="添加项目" title="添加项目" onClick={chooseFolder}>
                    <Plus />
                  </button>
                )}
              </div>
              {!projectsFolded && (
                <ProjectList
                  projects={data.projects}
                  canSync={data.canSyncProjects}
                  threads={threads}
                  activeId={thread?.archived ? undefined : project?.id}
                  selectedId={thread?.id}
                  render={historyRow}
                  newChat={newProjectChat}
                  perform={perform}
                />
              )}
            </section>
          )}
          {(host || (data.user.role === 'mobile' && recent.length > 0)) && (
            <section className="recentThreads" aria-label="最近会话">
              <div className="label split">
                <button className="sectionToggle" onClick={() => setFold(!fold)} aria-expanded={!fold}>
                  最近
                  <ChevronRight />
                </button>
                {host && (
                  <button className="icon" aria-label="开始新会话" title="新建项目外会话" onClick={create}>
                    <Plus />
                  </button>
                )}
              </div>
              {!fold && <ThreadList items={recent} render={historyRow} selectedId={thread?.id} />}
            </section>
          )}
          {shared.length > 0 && (
            <>
              <div className="label">
                <MessageSquare />
                {cs ? '最近提问' : '团队提问'}
              </div>
              {shared.map((a) => (
                <button
                  key={a.id}
                  className={'navitem recent ' + (route.id === a.id ? 'selected' : '')}
                  onClick={() => open(a.id)}
                >
                  <Glyph agent={a} small />
                  <span>{a.title}</span>
                </button>
              ))}
            </>
          )}
        </div>
        <div className="bottom">
          {showTeam &&
            hasHost() &&
            item(
              preview ? <Layers /> : <Headset />,
              preview ? '返回工作台' : '客服端预览',
              async () => {
                await flushProject.current?.()
                switchRole()
              },
              false
            )}
          {loggingOut && (
            <Dialog title="断开这台设备？" close={() => logout(false)}>
              <section className="fields">
                本设备的访问凭据将失效。重新连接需要再次配对或企业登录。配对成员断开后会暂停其共享助手。
              </section>
              <footer>
                <button onClick={() => logout(false)}>取消</button>
                <button
                  className="primary"
                  onClick={async () => {
                    try {
                      await api('logout', {})
                    } catch (e) {
                      if (!(e instanceof Error && 'status' in e && e.status === 401)) {
                        logout(false)
                        setWarning(errorMessage(e))
                        return
                      }
                    }
                    localStorage.removeItem('device')
                    location.reload()
                  }}
                >
                  确认断开
                </button>
              </footer>
            </Dialog>
          )}
          <div className="account">
            {host ? (
              <button
                className="accountHome grow"
                aria-label="个人设置"
                aria-description={data.user.name}
                aria-haspopup="dialog"
                title={'个人资料与设置 (' + shortcut(',') + ')'}
                onClick={() => {
                  setDrawer(false)
                  setModal({ type: 'settings', account: true })
                }}
              >
                <Portrait name={data.user.name} />
                <strong>{data.user.name}</strong>
                <UpdateBadge />
                <ChevronRight className="accountArrow" />
              </button>
            ) : (
              <>
                <span className="person">
                  <UserRound />
                </span>
                <div className="grow">
                  <strong title={data.user.name}>{data.user.name}</strong>
                </div>
              </>
            )}
            {data.user.device && (
              <button className="icon" title="断开此设备" aria-label="断开此设备" onClick={() => logout(true)}>
                <LogOut />
              </button>
            )}
            {!host && (
              <button className="icon" title="切换外观" aria-label="切换外观" onClick={theme}>
                {dark ? <Sun /> : <Moon />}
              </button>
            )}
          </div>
        </div>
      </Panel>
      <main className="work">
        <header className={side ? 'toolbar hasSplit' : 'toolbar'}>
          <button className="icon menuButton" aria-label="打开侧栏" onClick={() => setDrawer(true)}>
            <PanelLeft />
          </button>
          {collapsed && (
            <button
              className="icon desktopFold"
              aria-label="切换侧栏"
              title={'切换侧栏 (' + shortcut('B') + ')'}
              onClick={() => setCollapsed(false)}
            >
              <PanelLeftOpen />
            </button>
          )}
          {(route.page === 'chat' || (!host && route.page === 'private')) && (
            <button
              className="icon backList"
              onClick={showTeam ? team : () => nav('private')}
              aria-label="返回列表"
            >
              <ChevronLeft />
            </button>
          )}
          {mark}
          <h1>{title}</h1>
          {data.remote && <RemoteDesk data={data} save={save} />}
          {tools}
          {side && (
            <div className="secondaryHeading">
              <EngineIcon name={side.engine} />
              <h1>
                <ThreadTitle
                  key={side.id}
                  name={side.title}
                  className="sessionName"
                  title={side.title}
                  rename={renameThread(side)}
                  menu={menuFor(side)}
                />
              </h1>
              <button className="icon" aria-label="关闭分屏" title="关闭分屏" onClick={() => setSplit('')}>
                <X />
              </button>
            </div>
          )}
        </header>
        {failed && <div className="warning">正在重新读取本机会话…</div>}
        {warning && (
          <button className="warning" onClick={() => setWarning('')}>
            {warning}
          </button>
        )}
        {route.page === 'private' ? (
          <div className={'panes' + (side ? ' divided' : '')}>
            {body}
            {side && !waiting(side.id) && (
              <div className="secondary">
                <PrivateChat
                  key={side.id}
                  thread={side}
                  data={{ ...data, canBrowse: false }}
                  perform={perform}
                  save={save}
                  details={sideMode}
                  showDetails={setSideMode}
                  filePath={sidePath}
                  setFilePath={setSidePath}
                  draft={sideDraft}
                  pendingDrafts={pendingDrafts}
                  chooseFolder={() => {}}
                  clearFolder={() => {}}
                  beside={setSplit}
                  open={(id, initial) => {
                    if (id) setSplit(id)
                    else {
                      setSplit('')
                      nav('private', null, initial)
                    }
                  }}
                />
              </div>
            )}
          </div>
        ) : (
          body
        )}
        {pickSplit && (
          <Dialog title="分屏" close={() => chooseSplit(false)}>
            <section className="fields pickList">
              {threads
                .filter((t) => t.id !== thread?.id)
                .map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      setSplit(t.id)
                      chooseSplit(false)
                    }}
                  >
                    <EngineIcon name={t.engine} />
                    {t.title}
                  </button>
                ))}
              {threads.length < 2 && <small>暂无其他会话</small>}
            </section>
          </Dialog>
        )}
        {showTeam && !cs && (
          <nav className="mobilebar">
            {item(<Users />, '团队 Agent', team, route.page === 'team' || route.page === 'chat')}
            {item(<Inbox />, '收件箱', () => nav('inbox'), route.page === 'inbox', pending)}
            {item(<UserRound />, '我的', () => setDrawer(true), drawer)}
          </nav>
        )}
      </main>
      {host && modal?.type === 'desk' && (
        <TaskDesk
          {...{ data, save, close }}
          rows={tasks}
          open={(id, review) => {
            close()
            nav('private', id, { review: review ? Date.now() : undefined })
          }}
        />
      )}
      {modal?.type === 'search' && <SearchPanel {...{ data, nav, close }} />}
      {host && dialogThread && !waiting(dialogThread.id) && threadDialog?.type === 'export' && (
        <ExportThread thread={dialogThread} close={() => dialogFor(undefined)} />
      )}
      {host && dialogThread && !waiting(dialogThread.id) && threadDialog?.type === 'transfer' && (
        <Handoff
          data={data}
          perform={perform}
          thread={dialogThread}
          mode="project"
          index={dialogThread.pairs.map((t) => t.status).lastIndexOf('done')}
          close={() => dialogFor(undefined)}
          open={(id) => nav('private', id)}
        />
      )}
      {host && menu && menuThread && (
        <ThreadMenu
          anchor={menu}
          transfer={() => dialogFor({ id: menuThread.id, type: 'transfer' })}
          download={() => dialogFor({ id: menuThread.id, type: 'export' })}
          thread={menuThread}
          primary={menuThread.id === thread?.id}
          secondary={menuThread.id === side?.id}
          split={!!side}
          perform={perform}
          dismiss={dismissMenu}
          openSplit={() => {
            setDrawer(false)
            if (menuThread.id === thread?.id) chooseSplit(true)
            else {
              if (route.page !== 'private') create()
              setSplit(menuThread.id)
            }
          }}
          closeSplit={() => setSplit('')}
          details={() => {
            setDrawer(false)
            if (menuThread.id === side?.id) setSideMode(true)
            else {
              if (side && matchMedia('(max-width: 900px)').matches) setSplit('')
              if (menuThread.id !== thread?.id) nav('private', menuThread.id)
              showDetails(true)
            }
          }}
          remove={() => setModal({ type: 'delete', id: menuThread.id })}
        />
      )}
      {modal?.type === 'editor' && (
        <AgentEditor
          agent={modal.agent}
          canPublishDepartment={data.user.id === 'owner'}
          save={save}
          close={close}
        />
      )}
      {modal?.type === 'settings' && (
        <WorkbenchSettings
          account={modal.account}
          updates={modal.updates}
          {...{ data, prefs, save, close, usageView }}
          openThread={(id) => {
            close()
            nav('private', id)
          }}
        />
      )}
      {deleteThread && (
        <Dialog title="删除个人会话？" close={close}>
          <section className="fields">
            删除工作台的「{deleteThread.title}」后无法恢复。
            {(deleteThread.codexSession || deleteThread.dshSession) && deleteThread.engine + ' 会话仍会保留。'}
          </section>
          <footer>
            <button className="text" onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={deleteThread.pairs.at(-1)?.status === 'busy'}
              onClick={async () => {
                close()
                if (
                  (await perform('remove-thread', { id: deleteThread.id })) &&
                  deleteThread.id === thread?.id
                ) {
                  if (side) nav('private', side.id)
                  else if (project) newProjectChat(project.id)
                  else create()
                }
              }}
            >
              删除
            </button>
          </footer>
        </Dialog>
      )}
    </WorkbenchLayout>
  )
}
function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [reason, setReason] = useState(''),
    [offline, setOffline] = useState(false),
    [preview, previewAs] = useState(false)
  const readId = useRef(0)
  const currentPreview = useRef(false)
  const feed = useRef<{ epoch?: string; seq?: number }>({})
  const listener = useRef<AbortController | null>(null)
  const refresh = useCallback(
    async (view = preview, wait = false) => {
      if (view !== currentPreview.current) return
      if (wait && listener.current) return
      const id = ++readId.current
      try {
        if (hasHost() && !view) {
          listener.current?.abort()
          const ctl = (listener.current = new AbortController())
          try {
            const msg = await api('watch', { ...feed.current, wait }, false, ctl.signal)
            if (id === readId.current) {
              feed.current = { epoch: msg.epoch, seq: msg.seq }
              setOffline(false)
              setData((old) => (old ? mergeFeed(old, msg) : (msg.base ?? null)))
            }
          } finally {
            if (listener.current === ctl) listener.current = null
          }
          return
        }
        const next = await api('state', {}, view)
        if (id === readId.current) {
          setOffline(false)
          setData((old) => (old && old.seq === next.seq && old.user.role === next.user.role ? old : next))
        }
      } catch (e) {
        if (id !== readId.current) return
        if (e instanceof Error && 'status' in e && e.status === 401) {
          setData(null)
          setReason(e.message)
        } else setOffline(true)
      }
    },
    [preview]
  )
  useEffect(() => {
    boot()
      .then((s) => {
        if ('epoch' in s && typeof s.epoch === 'string') feed.current = { epoch: s.epoch, seq: s.seq }
        setData(s)
      })
      .catch((err) => setReason(err.message))
  }, [])
  useLayoutEffect(() => {
    if (data || reason) launchReady()
  }, [!!data, reason])
  const loaded = !!data,
    working = !!data?.running?.length
  useEffect(() => {
    if (!loaded) return
    let done = false,
      timer = 0
    const watch = async () => {
      await refresh(preview, true)
      if (!done)
        timer = window.setTimeout(watch, offline ? 1800 : hasHost() && !preview ? 65 : working ? 450 : 2200)
    }
    void watch()
    const focus = () => refresh()
    window.addEventListener('focus', focus)
    return () => {
      done = true
      clearTimeout(timer)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, loaded, working, offline, preview])
  const save: Save = async (name, body) => {
    const result = await api(name, body, preview)
    await refresh()
    return result
  }
  if (!data)
    return reason ? (
      <SignIn error={reason} connect={connect} />
    ) : (
      <div className="center">
        <LoaderCircle className="spin" />
      </div>
    )
  return (
    <>
      {offline && <div className="offline">工作台连接中断，正在重试…</div>}
      <Workspace
        key={data.user.id}
        {...{ data, save, preview }}
        switchRole={async () => {
          try {
            const next = await api('state', {}, !preview)
            listener.current?.abort()
            feed.current = {}
            readId.current++
            currentPreview.current = !preview
            setData(next)
            previewAs(!preview)
          } catch {
            setOffline(true)
          }
        }}
      />
    </>
  )
}
document.documentElement.dataset.theme =
  localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
if (/Electron\//.test(navigator.userAgent)) {
  if (navigator.platform.startsWith('Win')) document.documentElement.classList.add('native')
  else if (isMac) document.documentElement.classList.add('mac')
}
if (location.protocol === 'https:' && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js').catch(() => {})
const root = document.getElementById('root')
if (!root) throw Error('找不到应用挂载点')
const launchReady = launchCover()
createRoot(root).render(<App />)
