import { moveFocus } from './keyboard'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Panel } from './panels'
import {
  Terminal,
  FilePenLine,
  Wrench,
  Check,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  TriangleAlert,
  ShieldAlert,
  X,
  RefreshCw,
  GitBranch,
  Folder,
  Plus,
  FileDiff,
  FileCode2,
  FileText,
  FileBraces,
  Table2,
  AtSign,
  ChevronLeft,
  Files,
} from 'lucide-react'
import { api } from './api'
import { Source } from './editor'

import type { ChangedFile, ChangeSet, Project, ProjectContent, Thread, Turn } from '../shared/contracts'

function EntryIcon({ name, folder }: { name: string; folder: boolean }) {
  if (folder) return <Folder className="entryFolder" />
  if (/\.(md|txt|log|rst)$/i.test(name)) return <FileText />
  if (/\.(json|yaml|yml|toml)$/i.test(name)) return <FileBraces className="entryConfig" />
  if (/\.(tsv|csv)$/i.test(name)) return <Table2 className="entryTable" />
  return <FileCode2 className="entryCode" />
}
export function ProjectFiles({
  project,
  refreshKey,
  dismiss,
  reference,
  writable,
  quote,
  relative,
  navigate,
}: {
  project: Project
  relative: string
  navigate: (path: string) => void
  refreshKey: string
  dismiss: () => void
  writable: boolean
  quote: (s: string) => void
  reference: (relative: string) => void
}) {
  const [content, update] = useState<ProjectContent | null>(null)
  const [error, setError] = useState('')
  const [version, reload] = useState(0)
  const parts = relative ? relative.split('/') : []
  const fileList = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<string | null>(null)
  useEffect(() => {
    if (nextFocus.current === null || !content) return
    const items = fileList.current?.querySelectorAll<HTMLButtonElement>('.fileEntry > button:first-child')
    const item = Array.from(items || []).find((b) => b.title === nextFocus.current) || items?.[0]
    if (document.activeElement === document.body) (item || fileList.current)?.focus()
    nextFocus.current = null
  }, [content])
  const go = (to: string) => {
    if (to === relative) return
    update(null)
    setError('')
    navigate(to)
  }
  useEffect(() => {
    let active = true
    setError('')
    api('project-files', { projectId: project.id, relative })
      .then((result) => {
        if (active) update(result)
      })
      .catch((e) => {
        if (active) {
          update(null)
          setError(e.message)
        }
      })
    return () => {
      active = false
    }
  }, [relative, project.id, version, refreshKey])
  return (
    <Panel className={'changesRail projectFiles ' + (content?.type === 'file' ? 'previewing' : '')}>
      <header>
        <Files />
        <strong>项目文件</strong>
        <div className="expand" />
        <button className="icon" aria-label="刷新文件" title="刷新" onClick={() => reload((v) => v + 1)}>
          <RefreshCw />
        </button>
        <button className="icon" aria-label="关闭项目文件" title="关闭" onClick={dismiss}>
          <X />
        </button>
      </header>
      <div className="fileCrumb">
        {relative && (
          <button className="icon" aria-label="上一级" onClick={() => go(parts.slice(0, -1).join('/'))}>
            <ChevronLeft />
          </button>
        )}
        <button className="fileRoot" title={project.dir} onClick={() => go('')}>
          <Folder />
          {project.name}
        </button>
        {relative && (
          <>
            <ChevronRight />
            <span title={relative}>{relative}</span>
          </>
        )}
        {content?.type === 'file' && (
          <button className="fileMention" title="将相对路径插入输入框" onClick={() => reference(relative)}>
            <AtSign />
            引用
          </button>
        )}
      </div>
      <div
        key={relative}
        ref={fileList}
        className="scroll fileList"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement ||
            e.nativeEvent.isComposing ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.shiftKey
          )
            return
          if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && relative) {
            e.preventDefault()
            nextFocus.current = relative
            go(parts.slice(0, -1).join('/'))
          } else if (
            e.target instanceof HTMLButtonElement &&
            e.target.matches('.fileEntry > button:first-child') &&
            (e.key === 'ArrowRight' || e.key === 'Enter')
          ) {
            nextFocus.current = ''
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              e.target.click()
            }
          } else if (content?.type === 'directory')
            moveFocus(e, e.currentTarget, '.fileEntry > button:first-child')
        }}
      >
        {error ? (
          <small className="bad">{error}</small>
        ) : !content ? (
          <LoaderCircle className="spin" />
        ) : content.type === 'file' ? (
          <Source file={content} path={relative} projectId={project.id} {...{ writable, quote, update }} />
        ) : (
          <>
            {!content.entries.length && <small>没有可预览的文件</small>}
            {content.entries.map(({ name, folder }) => {
              const full = relative ? relative + '/' + name : name
              return (
                <div key={name} className="fileEntry">
                  <button title={full} onClick={() => go(full)}>
                    <EntryIcon name={name} folder={folder} />
                    <span>{name}</span>
                    {folder && <ChevronRight />}
                  </button>
                  {!folder && (
                    <button
                      className="icon fileAt"
                      aria-label={'引用 ' + name}
                      title="引用文件"
                      onClick={() => reference(full)}
                    >
                      <AtSign />
                    </button>
                  )}
                </div>
              )
            })}
          </>
        )}
        {content?.truncated && <small>仅显示部分内容</small>}
      </div>
    </Panel>
  )
}

export function ToolLog({ pair }: { pair: Turn }) {
  const [expanded, setExpanded] = useState<boolean | null>(null)
  const tools = pair.tools
  if (!tools?.length) return null
  const show = expanded ?? pair.status === 'busy'
  const restricted = tools.filter((t) => t.status === 'error' && t.restriction).length
  const failed = tools.filter((t) => t.status === 'error' && !t.restriction).length
  return (
    <div className="toolLog">
      <button className="toolSummary" aria-expanded={show} onClick={() => setExpanded(!show)}>
        {show ? <ChevronDown /> : <ChevronRight />}工具运行 · {tools.length} 项
        {restricted > 0 && <span className="toolRestricted">{restricted} 项受限</span>}
        {failed > 0 && <span className="bad">{failed} 项失败</span>}
      </button>
      {show && (
        <div className="toolList">
          {tools.map((t) => {
            const Icon =
              t.label === '执行命令'
                ? Terminal
                : t.label === '更改文件'
                  ? FilePenLine
                  : t.label === '查看目录'
                    ? Folder
                    : t.label === '读取文件'
                      ? FileCode2
                      : Wrench
            return (
              <details key={t.id} className="toolRow">
                <summary>
                  <Icon />
                  <strong>{t.label}</strong>
                  <code>{t.detail.slice(0, 120)}</code>
                  {t.status === 'busy' ? (
                    <LoaderCircle className="spin" />
                  ) : t.status === 'done' ? (
                    <Check className="good" />
                  ) : t.restriction ? (
                    <ShieldAlert className="toolRestricted" aria-label="权限受限" />
                  ) : (
                    <TriangleAlert className="bad" />
                  )}
                </summary>
                <pre>{t.detail || t.label}</pre>
                <small className={t.restriction ? 'toolRestricted' : undefined}>
                  {t.status === 'done'
                    ? '已完成'
                    : t.status === 'error'
                      ? t.reason || '执行失败'
                      : t.status === 'busy'
                        ? '执行中'
                        : '已中断'}
                  {t.exit != null ? ' · 退出码 ' + t.exit : ''}
                  {t.ended ? ' · ' + ((t.ended - t.at) / 1000).toFixed(1) + ' 秒' : ''}
                </small>
              </details>
            )
          })}
        </div>
      )}
    </div>
  )
}
export function Patch({
  file,
  comment,
  decide,
  batch,
}: {
  batch?: boolean
  file: ChangedFile
  comment?: (s: string) => void
  decide?: (hunk: number, action: 'accept' | 'reject') => void
}) {
  const [focus, select] = useState<number>(),
    [note, edit] = useState('')
  let before = 1,
    after = 1,
    block = -1
  return (
    <details className="patch" open>
      <summary>
        <ChevronRight />
        <FileCode2 />
        <strong title={file.name}>{file.name}</strong>
        <span className="added">+{file.plus}</span>
        <span className="removed">−{file.minus}</span>
      </summary>
      <div className="patchScroll">
        <div className="codeLines">
          {file.lines.map((line, n) => {
            const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
            if (hunk) {
              const part = ++block
              const status = file.parts?.[part]?.decision
              before = +hunk[1]
              after = +hunk[2]
              return (
                <div className="hunk" key={n}>
                  {line}
                  {decide && file.parts?.[part] && (
                    <span className="blockButtons">
                      {status ? (
                        status === 'accept' ? (
                          '已接受'
                        ) : (
                          '已拒绝'
                        )
                      ) : (
                        <>
                          <button onClick={() => decide(part, 'accept')}>接受</button>
                          <button onClick={() => decide(part, 'reject')}>拒绝</button>
                        </>
                      )}
                    </span>
                  )}
                </div>
              )
            }
            const plus = line[0] === '+',
              minus = line[0] === '-'
            const at = minus ? before : after
            return (
              <Fragment key={n}>
                <div
                  title={comment ? '引用此行批注' : undefined}
                  role={comment ? 'button' : undefined}
                  tabIndex={comment ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && comment) select(n)
                  }}
                  onClick={() => comment && select(n)}
                  className={plus ? 'inserted' : minus ? 'deleted' : ''}
                >
                  <i>{plus ? '' : before++}</i>
                  <i>{minus ? '' : after++}</i>
                  <code>{line}</code>
                </div>
                {comment && focus === n && (
                  <form
                    className="lineNote"
                    onSubmit={(e) => {
                      e.preventDefault()
                      comment(
                        '@' +
                          file.name +
                          ':' +
                          at +
                          (minus ? '（删除前）' : '') +
                          '\n> ' +
                          line.slice(1, 501) +
                          '\n' +
                          note +
                          '\n'
                      )
                      edit('')
                      select(undefined)
                    }}
                  >
                    <textarea
                      rows={2}
                      maxLength={1000}
                      autoFocus
                      aria-label="行内批注"
                      placeholder="写下修改意见…"
                      value={note}
                      onChange={(e) => edit(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
                          e.currentTarget.form?.requestSubmit()
                      }}
                    />
                    <div className="inline">
                      <button type="button" onClick={() => select(undefined)}>
                        取消
                      </button>
                      <button className="primary">{batch ? '收集批注' : '添加到输入框'}</button>
                    </div>
                  </form>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>
      {file.note && <small>{file.note}</small>}
    </details>
  )
}
export function Changes({
  project,
  dismiss,
  refreshKey,
  comment,
}: {
  comment?: (s: string) => void
  project: Project
  dismiss: () => void
  refreshKey: string
}) {
  const [state, update] = useState<ChangeSet | null>(null),
    [error, setError] = useState(''),
    [version, reload] = useState(0),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    setBusy(true)
    setError('')
    api('changes', { projectId: project.id })
      .then((s) => {
        if (alive) update(s)
      })
      .catch((e) => {
        if (alive) setError(e.message)
      })
      .finally(() => {
        if (alive) setBusy(false)
      })
    return () => {
      alive = false
    }
  }, [project.id, refreshKey, version])
  const sum = (key: 'plus' | 'minus') => state?.files.reduce((n, f) => n + f[key], 0)
  return (
    <Panel className="changesRail">
      <header>
        <FileDiff />
        <strong>代码变更</strong>
        <div className="expand" />
        <button aria-label="刷新代码变更" title="刷新" className="icon" onClick={() => reload((v) => v + 1)}>
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
        <button className="icon" aria-label="关闭代码变更" onClick={dismiss}>
          <X />
        </button>
      </header>
      <div className="diffCaption">
        <GitBranch />
        {state?.branch || project.name}
        <div className="expand" />
        {state && (
          <>
            {state.total} 个文件<span className="added">+{sum('plus')}</span>
            <span className="removed">−{sum('minus')}</span>
          </>
        )}
      </div>
      <div className="scroll">
        <small className="diffNote">工作区相对 HEAD 的变更，含本轮之前的编辑。</small>
        {error ? (
          <div className="warning">{error}</div>
        ) : (
          state?.files.map((file) => <Patch file={file} key={file.name} comment={comment} />)
        )}
        {!error && state?.total === 0 && (
          <div className="center empty">
            <Check />
            工作区没有变更
          </div>
        )}
        {state && state.total > state.files.length && <small>已显示前 {state.files.length} 个文件</small>}
      </div>
    </Panel>
  )
}
interface ThreadListProps {
  items: Thread[]
  render: (t: Thread) => React.ReactNode
  selectedId?: string
}
const threadLimit = 8
export function ThreadList({ items, render, selectedId }: ThreadListProps) {
  const index = items.findIndex((t) => t.id === selectedId)
  const [all, setAll] = useState(index >= threadLimit)
  useEffect(() => {
    if (index >= threadLimit) setAll(true)
  }, [index, selectedId])
  return (
    <>
      {(all ? items : items.slice(0, threadLimit)).map(render)}
      {items.length > threadLimit && (
        <button className="sectionToggle moreThreads" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? '收起' : '显示全部'}
          <ChevronDown />
        </button>
      )}
    </>
  )
}
export function ProjectGroup({
  project,
  items,
  render,
  newChat,
  active,
  selectedId,
}: ThreadListProps & {
  project: Project
  newChat: (id: string) => void
  active: boolean
}) {
  const [collapsed, fold] = useState(!active)
  useEffect(() => {
    if (active) fold(false)
  }, [active, selectedId])
  const start = () => {
    fold(false)
    newChat(project.id)
  }
  return (
    <section className={'projectGroup' + (active && (!selectedId || collapsed) ? ' activeProject' : '')}>
      <div className="projectHeading">
        {items.length ? (
          <button
            className="folderFold"
            aria-label={project.name + ' 的会话'}
            aria-expanded={!collapsed}
            onClick={() => fold(!collapsed)}
          >
            {collapsed ? <ChevronRight /> : <ChevronDown />}
          </button>
        ) : (
          <span className="folderFold" />
        )}
        <button
          className="folderName"
          aria-label={'打开项目 ' + project.name}
          aria-current={active && !selectedId ? 'page' : undefined}
          title={project.dir}
          onClick={() => (active && !selectedId ? fold(false) : start())}
        >
          <Folder />
          <span>{project.name}</span>
        </button>
        <button
          className="icon"
          aria-label={'在 ' + project.name + ' 新建会话'}
          title="新建项目会话"
          onClick={start}
        >
          <Plus />
        </button>
      </div>
      {!collapsed && <ThreadList {...{ items, render, selectedId }} />}
    </section>
  )
}