import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  ChevronRight,
  Ellipsis,
  Folder,
  LoaderCircle,
  Plus,
  RefreshCw,
  CircleAlert,
} from 'lucide-react'
import type { Perform, Project, Thread } from '../shared/contracts'
import { ThreadList } from './projects'
import { SidebarMenu, type MenuAnchor } from './thread-menu'
import './project-tree.css'

type Props = {
  projects: Project[]
  canSync?: boolean
  threads: Thread[]
  render: (thread: Thread) => React.ReactNode
  selectedId?: string
  activeId?: string
  newChat: (id: string) => void
  perform: Perform
}
type Anchor = Pick<MenuAnchor, 'trigger' | 'point'> & { id: string; expand: () => void }
type Target = { id: string; after: boolean }

export function ProjectList({
  projects,
  canSync,
  threads,
  activeId,
  selectedId,
  render,
  newChat,
  perform,
}: Props) {
  const [menu, show] = useState<Anchor>()
  const dismiss = useCallback(() => show(undefined), [])
  const [dragged, drag] = useState<string>()
  const [target, mark] = useState<Target>()
  const byProject = new Map<string, Thread[]>()
  for (const t of threads) {
    if (!t.projectId) continue
    const rows = byProject.get(t.projectId) ?? []
    rows.push(t)
    byProject.set(t.projectId, rows)
  }
  const stop = () => {
    drag(undefined)
    mark(undefined)
  }
  const move = (id: string, index: number, after = false) => {
    const from = projects.findIndex((p) => p.id === id)
    const to = index + Number(after)
    if (from < 0 || index < 0 || index >= projects.length || to === from || to === from + 1) return
    void perform('move-project', { projectId: id, beforeId: projects[to]?.id })
  }
  const index = projects.findIndex((p) => p.id === menu?.id)
  const current = projects[index]
  const act = (action: () => void) => {
    dismiss()
    menu?.trigger.focus({ preventScroll: true })
    action()
  }
  return (
    <>
      {projects.map((project, i) => {
        const id = project.id
        const marker = (event: React.DragEvent<HTMLElement>) => {
          const header = event.currentTarget.querySelector('.projectHeading')!.getBoundingClientRect()
          return event.clientY >= header.top + header.height / 2
        }
        return (
          <section
            key={id}
            className="projectGroup"
            data-dragged={id === dragged || undefined}
            data-drop={target?.id === id ? (target.after ? 'after' : 'before') : undefined}
            onDragOver={(event) => {
              if (!dragged) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              if (id === dragged) return mark(undefined)
              const after = marker(event)
              if (target?.id !== id || target.after !== after) mark({ id, after })
            }}
            onDragLeave={(event) => {
              if (
                target?.id === id &&
                (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
              )
                mark(undefined)
            }}
            onDrop={(event) => {
              if (!dragged) return
              event.preventDefault()
              event.stopPropagation()
              move(dragged, i, marker(event))
              stop()
            }}
          >
            <FolderRow
              project={project}
              active={activeId === id}
              items={byProject.get(id) ?? []}
              {...{ render, newChat, selectedId, show }}
              menuOpen={menu?.id === id}
              move={(down) => move(id, i + (down ? 1 : -1), down)}
              draggable={projects.length > 1}
              onStart={() => {
                dismiss()
                drag(id)
              }}
              onEnd={stop}
            />
          </section>
        )
      })}
      {menu && current && (
        <SidebarMenu anchor={menu} dismiss={dismiss} label={current.name}>
          <button role="menuitem" onClick={() => act(() => newChat(current.id))}>
            <Plus />
            新建项目会话
          </button>
          {canSync && (
            <button
              role="menuitem"
              disabled={current.syncStatus === 'scanning'}
              onClick={() =>
                act(() => {
                  menu.expand()
                  void perform('sync-project', { projectId: current.id })
                })
              }
            >
              <RefreshCw />
              {current.syncStatus === 'scanning' ? '正在同步会话' : '同步本机会话'}
            </button>
          )}
          <div role="separator" />
          <button role="menuitem" disabled={!index} onClick={() => act(() => move(current.id, 0))}>
            <ArrowUpToLine />
            移到顶部
          </button>
          <button role="menuitem" disabled={!index} onClick={() => act(() => move(current.id, index - 1))}>
            <ArrowUp />
            上移<kbd>Alt ↑</kbd>
          </button>
          <button
            role="menuitem"
            disabled={index === projects.length - 1}
            onClick={() => act(() => move(current.id, index + 1, true))}
          >
            <ArrowDown />
            下移<kbd>Alt ↓</kbd>
          </button>
        </SidebarMenu>
      )}
    </>
  )
}

function FolderRow({
  project,
  active,
  items,
  render,
  newChat,
  selectedId,
  menuOpen,
  show,
  move,
  draggable,
  onStart,
  onEnd,
}: Pick<Props, 'render' | 'selectedId' | 'newChat'> & {
  project: Project
  active: boolean
  items: Thread[]
  menuOpen: boolean
  show: (menu: Anchor | undefined) => void
  move: (down: boolean) => void
  draggable: boolean
  onStart: () => void
  onEnd: () => void
}) {
  const [collapsed, fold] = useState(!active)
  const syncing = project.syncStatus === 'scanning'
  const incomplete = project.syncStatus === 'incomplete'
  useEffect(() => {
    if (active) fold(false)
  }, [active, selectedId])
  const start = () => {
    fold(false)
    newChat(project.id)
  }
  return (
    <>
      <div
        className="projectHeading"
        data-active={(active && (!selectedId || collapsed)) || undefined}
        onContextMenu={(event) => {
          event.preventDefault()
          show({
            id: project.id,
            expand: () => fold(false),
            trigger: event.currentTarget.querySelector<HTMLButtonElement>('.folderName')!,
            point: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined,
          })
        }}
      >
        {items.length ? (
          <button
            className="folderFold"
            aria-label={project.name + ' 的会话'}
            aria-expanded={!collapsed}
            onClick={() => fold(!collapsed)}
          >
            <ChevronRight />
          </button>
        ) : (
          <span className="folderFold" />
        )}
        <button
          className="folderName"
          draggable={draggable}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('application/x-linku-project', project.id)
            onStart()
          }}
          onDragEnd={onEnd}
          onKeyDown={(event) => {
            if (
              event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey &&
              ['ArrowUp', 'ArrowDown'].includes(event.key)
            ) {
              event.preventDefault()
              event.stopPropagation()
              move(event.key === 'ArrowDown')
            }
          }}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          aria-label={'打开项目 ' + project.name}
          aria-current={active && !selectedId ? 'page' : undefined}
          title={incomplete ? '部分会话未同步，右键可重试' : project.dir}
          onClick={() => (active && !selectedId ? fold(false) : start())}
        >
          {syncing ? (
            <LoaderCircle className="spin" aria-label="正在同步会话" />
          ) : incomplete ? (
            <CircleAlert aria-label="部分会话未同步" />
          ) : (
            <Folder />
          )}
          <span>{project.name}</span>
        </button>
        <button
          className="icon projectOptions"
          title="项目选项"
          aria-label={project.name + ' 的项目选项'}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={(e) =>
            show(
              menuOpen ? undefined : { trigger: e.currentTarget, id: project.id, expand: () => fold(false) }
            )
          }
        >
          <Ellipsis />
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
    </>
  )
}
