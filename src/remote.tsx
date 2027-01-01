import { useState } from 'react'
import { Plan, QuestionCard } from './operations'
import { Bell, Smartphone } from 'lucide-react'
import { Dialog, stamp, Banner } from './ui'
import { ModelAnswer } from './answer'
import { api } from './api'
import { errorMessage, type Snapshot, type Device, type Save, type RemoteRights } from '../shared/contracts'

export function Rights({ device, data, save }: { device: Device; data: Snapshot; save: Save }) {
  const tasks = data.threads.filter((t) => !t.archived && !t.privateLocal && t.pairs.length)
  // Keep the expanded device stable when a save updates the snapshot. A change
  // from another window invalidates the local edits, never re-grant stale access.
  const baseline = JSON.stringify(device.rights ?? {})
  const [draft, setDraft] = useState<{ base: string; rights: RemoteRights }>()
  const [msg, notice] = useState('')
  const [saving, setSaving] = useState(false)
  const rights =
    draft?.base === baseline
      ? draft.rights
      : (device.rights ?? { ids: [], reply: false, approve: false, stop: false })
  const projects = data.projects.filter((project) => !project.retired)
  const change = (p: Partial<RemoteRights>) => {
    setDraft({ base: baseline, rights: { ...rights, ...p } })
    notice('')
  }
  function permission(k: Exclude<keyof RemoteRights, 'ids' | 'projects'>, text: string, disabled = false) {
    return (
      <label className="pinLine">
        <input
          type="checkbox"
          checked={!!rights[k]}
          disabled={disabled}
          onChange={(e) =>
            change(
              k === 'files' && !e.target.checked ? { files: false, upload: false } : { [k]: e.target.checked }
            )
          }
        />
        {text}
      </label>
    )
  }
  return (
    <details className="statBlock deviceRights">
      <summary>
        {device.relay ? '会话与权限' : '任务授权'} ·{' '}
        {device.rights?.personal ? '全部' : device.rights?.ids.length || 0}
      </summary>
      <small>
        {device.seen ? '最近在线 ' + stamp(device.seen) : ''} {device.notifications ? ' · 已开启通知' : ''}
      </small>
      <fieldset disabled={saving}>
        {device.relay && data.phone?.personalAvailable && (
          <label className="pinLine">
            <input
              type="checkbox"
              checked={!!rights.personal}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? { personal: true, reply: true, start: true, models: true }
                    : { personal: false }
                )
              }
            />
            同步全部会话和项目
          </label>
        )}
        {!rights.personal && (
          <div className="pickList">
            {tasks.map((t) => (
              <label className="pinLine" key={t.id}>
                <input
                  type="checkbox"
                  checked={rights.ids.includes(t.id)}
                  onChange={(e) =>
                    change({
                      ids: e.target.checked ? [...rights.ids, t.id] : rights.ids.filter((k) => k !== t.id),
                    })
                  }
                />
                <span className="clip">{t.title}</span> <small>{t.engine}</small>
              </label>
            ))}
            {!tasks.length && <small>暂无可授权会话</small>}
          </div>
        )}
        <small>
          {rights.personal
            ? '包含新增和导入的会话，可在手机添加项目、导入本机记录。归档、草稿和附件原件不共享。'
            : device.relay
              ? '手机可查看所选会话的问答，附件原件保留在电脑。'
              : '所选会话将同步最新一轮问答。允许审批时还会显示请求内容。'}
        </small>
        <div className="rightOptions">
          {device.relay && permission('start', '新建会话')}
          {permission('reply', device.relay ? '发送消息' : '只读续聊')}
          {permission('stop', '停止任务')}
          {permission('approve', '审批本轮工具请求')}
          {permission('answer', '回答 Agent 的交互问题')}
          {device.relay && permission('models', '切换模型与推理等级')}
          {device.relay && permission('diff', '查看所选会话和项目的代码变更')}
        </div>
        {device.relay && projects.length > 0 && (
          <details className="phoneProjects">
            <summary>
              {rights.personal ? '项目工具权限' : '授权项目'} · {rights.projects?.length || 0}
            </summary>
            <div className="pickList">
              {projects.map((p) => (
                <label className="pinLine" key={p.id}>
                  <input
                    type="checkbox"
                    checked={!!rights.projects?.includes(p.id)}
                    onChange={(e) =>
                      change({
                        projects: e.target.checked
                          ? [...(rights.projects || []), p.id]
                          : rights.projects?.filter((id) => id !== p.id),
                      })
                    }
                  />
                  <span className="clip">{p.name}</span>
                </label>
              ))}
            </div>
            <small>
              {rights.personal
                ? '下列操作仅对勾选的项目开放。'
                : '只对所选项目生效，项目中的其他会话仍会保密。'}
            </small>
            <div className="rightOptions">
              {data.canEditProjects && permission('edit', '允许在所选项目中按轮编辑')}
              {permission('files', '浏览和下载项目文件')}
              {data.canEditProjects && permission('upload', '上传新文件（不覆盖）', !rights.files)}
              {data.canEditProjects && data.canUsePowerShell && permission('terminal', '操作远程终端')}
            </div>
            {data.canEditProjects && data.canUsePowerShell && (
              <small className={rights.terminal ? 'terminalWarning' : ''}>
                终端以这台电脑的当前用户权限运行，命令可以访问项目外的文件。
              </small>
            )}
          </details>
        )}
        <div className="inline">
          <button
            onClick={() =>
              change({
                ids: [],
                personal: false,
                projects: [],
                start: false,
                edit: false,
                models: false,
                diff: false,
                files: false,
                upload: false,
                terminal: false,
                reply: false,
                stop: false,
                answer: false,
                approve: false,
              })
            }
          >
            清空选择
          </button>
          <button
            className="primary"
            onClick={async () => {
              setSaving(true)
              try {
                await save('remote-rights', {
                  id: device.id,
                  ...rights,
                  projects: rights.projects?.filter((id) =>
                    data.projects.some((p) => p.id === id && !p.retired)
                  ),
                  ids: rights.ids.filter((id) => tasks.some((t) => t.id === id)),
                })
                setDraft(undefined)
                notice('已保存')
              } catch (e) {
                notice(errorMessage(e))
              } finally {
                setSaving(false)
              }
            }}
          >
            保存授权
          </button>
          <small role="status">{saving ? '保存中…' : msg}</small>
        </div>
      </fieldset>
    </details>
  )
}
const labels = {
  starting: '正在启动',
  connected: '已连接',
  thinking: '推理中',
  tool: '运行工具',
  formatting: '整理回复',
  reconnecting: '重连中',
  waitingWriter: '等待 Codex 释放会话',
  retry: '重试中',
}
export function RemoteDesk({ data, save }: { data: Snapshot; save: Save }) {
  const [open, show] = useState(false),
    [error, fail] = useState(''),
    [id, select] = useState(''),
    [value, edit] = useState(''),
    [allow, confirm] = useState(''),
    [pending, wait] = useState(false)
  const [machines, setMachines] = useState<string[]>(() =>
      JSON.parse(localStorage.getItem('bb-origins') || '[]')
    ),
    [url, change] = useState('')
  const desk = data.remote
  if (!desk) return null
  const t = desk.tasks.find((t) => t.id === id),
    rights = desk.rights
  async function perform(fn: () => Promise<void>) {
    wait(true)
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  const toggle = () =>
    perform(async () => {
      if (desk?.notifications) {
        await save('push-subscribe', { subscription: null })
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration()
          await (await reg?.pushManager?.getSubscription())?.unsubscribe()
        }
        return
      }
      if (
        !('Notification' in window) ||
        !('PushManager' in window) ||
        location.protocol !== 'https:' ||
        !('serviceWorker' in navigator)
      )
        throw Error('请在支持通知的 HTTPS 工作台中开启')
      if ((await Notification.requestPermission()) !== 'granted') throw Error('未获得通知权限')
      const { key } = await api('push-key', {}),
        reg = await navigator.serviceWorker.getRegistration()
      if (!reg?.active) throw Error('通知服务尚未就绪，请刷新')
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
      await save('push-subscribe', { subscription: sub.toJSON() })
    })
  const request = (action: 'decide' | 'stop' | 'reply', ok = false) =>
    perform(async () => {
      if (!t) return
      await save('remote-action', {
        id: t.id,
        at: t.at,
        action,
        question: action === 'reply' ? value : undefined,
        allow: ok,
        requestId: t.approval?.requestId,
      })
      edit('')
      confirm('')
    })
  return (
    <>
      <button className="text" onClick={() => show(true)}>
        <Smartphone />
        任务 {desk.tasks.filter((t) => t.approval || t.input || t.paused).length || ''}
      </button>
      {open && (
        <Dialog title={t?.title || '远程任务'} close={() => show(false)}>
          <section className="fields">
            <Banner error={error} />
            {!t ? (
              <>
                <div className="spread">
                  {desk.name}
                  <button onClick={toggle} disabled={pending}>
                    <Bell />
                    {desk.notifications ? '关闭通知' : '开启通知'}
                  </button>
                </div>
                {[...desk.tasks]
                  .sort(
                    (a, b) =>
                      Number(!!(b.input || b.approval || b.paused)) -
                      Number(!!(a.input || a.approval || a.paused))
                  )
                  .map((row) => (
                    <button
                      className="spread"
                      key={row.id}
                      onClick={() => {
                        select(row.id)
                        edit('')
                        confirm('')
                      }}
                    >
                      <span className="clip">{row.title}</span>
                      <small>
                        {row.input
                          ? '待回答'
                          : row.paused
                            ? '队列暂停'
                            : row.approval
                              ? '待审批'
                              : row.status === 'busy'
                                ? '运行中'
                                : row.status === 'done'
                                  ? '已完成'
                                  : '已中止'}
                      </small>
                    </button>
                  ))}
                {!desk.tasks.length && <small>请在电脑的「设备配对」中选择允许访问的任务。</small>}
                <details>
                  <summary>切换工作台</summary>
                  {machines.map((origin) => (
                    <div className="spread" key={origin}>
                      <button onClick={() => location.assign(origin)}>{origin}</button>
                      <button
                        onClick={() => {
                          const next = machines.filter((v) => v !== origin)
                          setMachines(next)
                          localStorage.setItem('bb-origins', JSON.stringify(next))
                        }}
                      >
                        移除
                      </button>
                    </div>
                  ))}
                  <form
                    className="inline"
                    onSubmit={(e) => {
                      e.preventDefault()
                      try {
                        const u = new URL(url)
                        if (u.protocol !== 'https:' || u.username || u.password) throw Error()
                        const next = [...new Set([...machines, u.origin])]
                        setMachines(next)
                        localStorage.setItem('bb-origins', JSON.stringify(next))
                        change('')
                      } catch {
                        fail('请输入可信的 HTTPS 地址')
                      }
                    }}
                  >
                    <input
                      placeholder="https://工作台地址"
                      value={url}
                      onChange={(e) => change(e.target.value)}
                    />
                    <button>添加</button>
                  </form>
                </details>
              </>
            ) : (
              <>
                <div className="spread">
                  <button onClick={() => select('')}>所有任务</button>
                  <small>
                    {t.engine} · {t.project || '项目外'} · {t.phase ? labels[t.phase] : stamp(t.at)}
                  </small>
                </div>
                <strong>{t.question}</strong>
                <Plan steps={t.steps} live={t.status === 'busy'} />
                <small>
                  {[
                    t.queue ? '排队 ' + t.queue : '',
                    t.paused ? '队列暂停，请在电脑处理' : '',
                    t.changes ? '变更 ' + t.changes + ' 个文件' : '',
                    t.failed ? '工具失败 ' + t.failed + ' 项' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {t.input && rights.answer && (
                  <QuestionCard
                    key={t.input.requestId}
                    input={t.input}
                    send={(answers) =>
                      save('answer', { id: t.id, at: t.at, requestId: t.input!.requestId, answers })
                    }
                  />
                )}

                <div className="plainAnswer">{t.answer && <ModelAnswer text={t.answer} />}</div>
                {t.approval && (
                  <>
                    <strong>本轮{t.approval.kind === 'file' ? '文件修改' : '命令执行'}请求</strong>
                    <pre className="console">{t.approval.detail + '\n' + (t.approval.reason || '')}</pre>
                    <div className="inline">
                      <button disabled={pending} onClick={() => request('decide')}>
                        拒绝
                      </button>
                      <button
                        disabled={pending}
                        className="primary"
                        onClick={() =>
                          allow === t.approval?.requestId
                            ? request('decide', true)
                            : confirm(t.approval!.requestId)
                        }
                      >
                        {allow === t.approval.requestId ? '确认仅此次允许' : '允许一次'}
                      </button>
                    </div>
                  </>
                )}
                {rights.stop && t.status === 'busy' && (
                  <button disabled={pending} onClick={() => request('stop')}>
                    停止任务
                  </button>
                )}
                {rights.reply && !t.queue && t.status !== 'busy' && (
                  <>
                    <textarea
                      maxLength={4000}
                      rows={3}
                      value={value}
                      onChange={(e) => edit(e.target.value)}
                      placeholder="只读续聊"
                    />
                    <button
                      disabled={pending || !value.trim()}
                      className="primary"
                      onClick={() => request('reply')}
                    >
                      发送
                    </button>
                  </>
                )}
              </>
            )}
          </section>
        </Dialog>
      )}
    </>
  )
}
