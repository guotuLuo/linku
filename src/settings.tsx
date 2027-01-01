import { Updates, UpdateBadge } from './updates'
import { ChoiceGroup, useSelectionMotion } from './motion'
import { moveFocus } from './keyboard'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Archive,
  ArrowDownCircle,
  ArrowLeft,
  ChartColumn,
  ChevronDown,
  Cpu,
  Menu,
  Monitor,
  Moon,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  X,
  CircleUserRound,
  type LucideIcon,
} from 'lucide-react'
import {
  defaultPreferences,
  errorMessage,
  isEngine,
  type Preferences,
  type Save,
  type Snapshot,
} from '../shared/contracts'
import { Dialog, Banner, Switch } from './ui'
import { ArchivedThreads, Pairing } from './dialogs'
import { UsagePanel, EnginePanel } from './usage'
import { Profiles } from './profiles'
import { Blocks } from 'lucide-react'
import { Accounts } from './providers'
import { Admin } from './admin'
import { AccountPanel } from './account'

declare const __LINKU_VERSION__: string

const pages = [
  {
    id: 'account',
    label: '个人资料与同步',
    icon: CircleUserRound,
    group: '',
    keywords: '个人 显示名称 主题 外观 深色 浅色 系统 账号 登录 昵称 Apple Google 云同步 导入 导出 备份',
  },
  {
    id: 'general',
    label: '通用',
    icon: SlidersHorizontal,
    group: '',
    keywords: '启动 项目 会话 默认引擎 快捷提示 回复用量 侧边栏 时间 团队入口',
  },
  { id: 'updates', label: '软件更新', icon: ArrowDownCircle, group: '', keywords: '版本 下载 检查更新 自动更新 升级 GitHub' },
  { id: 'archive', label: '已归档会话', icon: Archive, group: '', keywords: '历史 恢复 重命名' },
  {
    id: 'engines',
    label: '引擎与账号',
    icon: Cpu,
    group: 'Agent',
    keywords: 'Codex DSH DeepSeek OpenCode 本机 模型 版本 配置 检测 订阅 额度 关联目录',
  },
  {
    id: 'profiles',
    label: '模型与工具',
    icon: Blocks,
    group: 'Agent',
    keywords: '模型 预设 项目 Skills MCP 工具 配置',
  },
  {
    id: 'usage',
    label: '用量统计',
    icon: ChartColumn,
    group: 'Agent',
    keywords: 'Token 消耗 模型 项目 账号 缓存',
  },
  {
    id: 'devices',
    label: '设备配对',
    icon: Smartphone,
    group: '连接',
    keywords: '手机 远程 授权 撤销 二维码 链接',
  },
  {
    id: 'admin',
    label: '企业接入与审计',
    icon: ShieldCheck,
    group: '连接',
    keywords: '团队 权限 策略 消息机 登录 示例',
  },
] as const
type Page = (typeof pages)[number]['id']
const themes: [Preferences['theme'], string, LucideIcon][] = [
  ['system', '系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
]

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settingsGroup">
      <h2>{title}</h2>
      <div className="settingsCard">{children}</div>
    </section>
  )
}
function Row({ label, detail, children }: { label: string; detail?: string; children: ReactNode }) {
  return (
    <div className="prefRow">
      <div>
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
      </div>
      {children}
    </div>
  )
}

interface SettingsProps {
  account?: boolean
  updates?: number
  usageView: (enabled: boolean) => void
  data: Snapshot
  prefs: Preferences
  save: Save
  close: () => void
  openThread: (id: string) => void
}
export function Settings({ account, updates, data, prefs, save, close, openThread, usageView }: SettingsProps) {
  const [page, select] = useState<Page>(updates ? 'updates' : account ? 'account' : 'general')
  const rail = useRef<HTMLElement>(null)
  useSelectionMotion(rail, page, 'button[aria-current=page]')
  useEffect(() => {
    usageView(page === 'usage')
    return () => usageView(false)
  }, [page, usageView])
  const [query, search] = useState('')
  const [menu, showMenu] = useState(false)
  const [name, rename] = useState(data.user.name)
  const [error, fail] = useState('')
  const [reset, confirmReset] = useState(false)
  const [remove, confirmRemove] = useState(false)
  const [busy, wait] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const count = data.threads.filter((t) => t.archived).length
  const active = pages.find((p) => p.id === page)!
  const needle = query.trim().toLowerCase()
  const matches = pages
    .filter(
      (p) =>
        (p.id !== 'admin' || prefs.teamUI) &&
        (p.id !== 'updates' || !!window.linkuUpdates) &&
        (p.label + ' ' + p.group + ' ' + p.keywords).toLowerCase().includes(needle)
    )
    .sort((a, b) => Number(b.label.includes(needle)) - Number(a.label.includes(needle)))
  const navigate = (id: Page) => {
    select(id)
    showMenu(false)
    confirmReset(false)
    confirmRemove(false)
    search('')
    content.current?.scrollTo(0, 0)
  }
  useEffect(() => {
    if (updates) navigate('updates')
  }, [updates])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === 'Escape' && (query || menu || reset || remove)) {
        e.preventDefault()
        if (query) search('')
        else if (menu) showMenu(false)
        else {
          confirmReset(false)
          confirmRemove(false)
        }
      }
      if (
        e.key === '/' &&
        (e.target === input.current ||
          !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))
      ) {
        e.preventDefault()
        if (window.matchMedia('(max-width: 720px)').matches) showMenu(true)
        requestAnimationFrame(() => input.current?.select())
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [query, menu, reset, remove])
  async function persist(task: () => Promise<unknown>) {
    if (busy) return
    fail('')
    wait(true)
    try {
      await task()
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  const change = async (values: Partial<Preferences>) => {
    fail('')
    try {
      await save('preferences', values)
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  const editName = (
    <Row label="显示名称">
      <form
        className="prefName"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim() || name === data.user.name) return
          void persist(async () => {
            await save('profile', { name: name.trim() })
            rename(name.trim())
          })
        }}
      >
        <input
          aria-label="显示名称"
          value={name}
          maxLength={24}
          onChange={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && name !== data.user.name) {
              e.preventDefault()
              rename(data.user.name)
            }
          }}
        />
        {name !== data.user.name && (
          <button className="primary" disabled={busy || !name.trim()}>
            保存
          </button>
        )}
      </form>
    </Row>
  )
  return (
    <Dialog title="设置" close={close} fullPage>
      <div className={'settingsPage' + (menu ? ' menuOpen' : '')}>
        <aside className="settingsRail" onKeyDown={(e) => moveFocus(e, e.currentTarget, 'nav button')}>
          <label className="settingsSearch">
            <Search />
            <input
              ref={input}
              type="search"
              value={query}
              aria-label="搜索设置"
              placeholder="搜索设置"
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && matches[0]) navigate(matches[0].id)
              }}
            />
            {!query && <kbd>/</kbd>}
          </label>
          <nav aria-label="设置分类" ref={rail}>
            {matches.map(({ id, label, icon: Icon, group }, i) => (
              <div key={id}>
                {group && group !== matches[i - 1]?.group && <small>{group}</small>}
                <button
                  type="button"
                  onClick={() => navigate(id)}
                  aria-label={label}
                  aria-current={id === page ? 'page' : undefined}
                >
                  <Icon />
                  {label}
                  {id === 'updates' && <UpdateBadge />}
                  {id === 'archive' && count > 0 && <span className="archiveCount">{count}</span>}
                </button>
              </div>
            ))}
            {!matches.length && <p>没有匹配的设置</p>}
          </nav>
          <div className="settingsBrand">
            <img alt="" src="/icon-192.png" />
            linku<small>v{__LINKU_VERSION__}</small>
          </div>
        </aside>
        <div className="settingsHeader">
          <button
            className="icon settingsMenu"
            aria-label="设置分类"
            aria-expanded={menu}
            onClick={() => showMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
          <h1>
            <span>设置</span>
            <span aria-hidden="true">/</span>
            {active.label}
          </h1>
          {page === 'general' && !menu && (
            <button
              className="text settingsReset"
              aria-label="恢复默认偏好"
              title="恢复默认偏好"
              onClick={() => {
                confirmReset(!reset)
                content.current?.scrollTo(0, 0)
              }}
            >
              <RotateCcw />
              <span>恢复默认偏好</span>
            </button>
          )}
          <button className="icon settingsExit" aria-label="关闭" title="返回工作台 (Esc)" onClick={close}>
            <ArrowLeft />
            <X />
          </button>
        </div>
        <div ref={content} className="settingsContent">
          <div className="settingsInner" key={page}>
            <Banner error={error} />
            {page === 'updates' && <Updates />}
            {page === 'account' && (
              <AccountPanel
                name={data.user.name}
                edit={
                  <>
                    {editName}
                    <Row label="外观">
                      <ChoiceGroup value={prefs.theme} className="segments prefTheme" role="group" aria-label="外观">
                        {themes.map(([key, label, Icon]) => (
                          <button
                            key={key}
                            aria-pressed={prefs.theme === key}
                            title={key === 'system' ? '跟随系统' : label}
                            onClick={() => change({ theme: key })}
                          >
                            <Icon />
                            {label}
                          </button>
                        ))}
                      </ChoiceGroup>
                    </Row>
                  </>
                }
                save={save}
                onApply={rename}
                count={data.snippets?.length ?? 0}
              />
            )}
            {page === 'general' && (
              <>
                {reset && (
                  <div className="settingsCard resetConfirm">
                    <span>恢复通用偏好？显示名称、会话和账号配置将保留。</span>
                    <div className="inline">
                      <button onClick={() => confirmReset(false)}>取消</button>
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          persist(async () => {
                            await save('preferences', defaultPreferences)
                            confirmReset(false)
                          })
                        }
                      >
                        确认恢复
                      </button>
                    </div>
                  </div>
                )}
                <Group title="会话">
                  <Row label="启动时打开">
                    <div className="prefSelect">
                      <select
                        aria-label="启动时打开"
                        value={prefs.start}
                        onChange={(e) => change({ start: e.target.value === 'chat' ? 'chat' : 'project' })}
                      >
                        <option value="project">上次使用的项目</option>
                        <option value="chat">项目外新会话</option>
                      </select>
                      <ChevronDown />
                    </div>
                  </Row>
                  <Row label="默认引擎" detail="用于新建会话，已有会话保留原引擎。">
                    <div className="prefSelect">
                      <select
                        aria-label="默认引擎"
                        value={
                          data.engines.some((e) => e.found && e.name === prefs.engine) ? prefs.engine : 'auto'
                        }
                        onChange={(e) =>
                          change({ engine: isEngine(e.target.value) ? e.target.value : 'auto' })
                        }
                      >
                        <option value="auto">自动选择</option>
                        {data.engines.map((e) => (
                          <option key={e.name} disabled={!e.found} value={e.name}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown />
                    </div>
                  </Row>
                  <Switch
                    label="快捷提示"
                    detail="在新会话中显示常用指令。"
                    on={prefs.prompts}
                    set={(prompts) => change({ prompts })}
                  />
                  <Switch
                    label="回复用量"
                    detail="在每条回复下方显示 Token 数。"
                    on={prefs.tokens}
                    set={(tokens) => change({ tokens })}
                  />
                </Group>
                <Group title="侧边栏">
                  <Switch
                    label="会话时间"
                    detail="鼠标悬停或键盘选中会话时显示更新时间。"
                    on={prefs.timestamps}
                    set={(timestamps) => change({ timestamps })}
                  />
                  <Switch
                    label="团队入口"
                    detail="显示团队 Agent、收件箱和客服预览。已有设备授权不变。"
                    on={prefs.teamUI}
                    set={(teamUI) => change({ teamUI })}
                  />
                </Group>
              </>
            )}
            {page === 'archive' && <ArchivedThreads {...{ data, save, openThread }} />}
            {page === 'engines' && (
              <>
                <EnginePanel data={data} />
                {data.canBrowse && <Accounts data={data} save={save} />}
              </>
            )}
            {page === 'profiles' && <Profiles {...{ data, save }} />}
            {page === 'usage' && <UsagePanel data={data} />}
            {page === 'devices' && <Pairing data={data} save={save} team={prefs.teamUI} />}
            {page === 'admin' && prefs.teamUI && (
              <>
                <Admin />
                {data.agents.some((a) => a.example) && (
                  <Group title="示例内容">
                    <Row label="示例助手和工单" detail="仅移除未修改的示例。">
                      <button
                        className="outline"
                        disabled={busy}
                        onClick={() => {
                          if (!remove) return confirmRemove(true)
                          void persist(() => save('clear-samples', {}))
                        }}
                      >
                        {remove ? '确认移除' : '移除示例'}
                      </button>
                    </Row>
                  </Group>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
