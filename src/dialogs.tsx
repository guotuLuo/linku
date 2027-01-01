import { ChoiceGroup } from './motion'
import { useEffect, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  deviceRoles,
  engines,
  errorMessage,
  type AgentForm,
  type EditableAgent,
  type Invite,
  type DeviceRole,
  type Save,
  type Snapshot,
} from '../shared/contracts'
import QRCode from 'qrcode'
import {
  ArchiveRestore,
  ChevronRight,
  Folder,
  Plus,
  Trash2,
  Monitor,
  Smartphone,
  Copy,
  Check,
  Users,
  Headset,
  Lock,
} from 'lucide-react'
import { Dialog, Pick, Switch, Emblem, Banner, ThreadTitle, stamp } from './ui'
import { api } from './api'

export function AgentEditor({
  agent,
  canPublishDepartment,
  save,
  close,
}: {
  agent: EditableAgent | null
  canPublishDepartment: boolean
  save: Save
  close: () => void
}) {
  const [form, update] = useState<AgentForm>(() =>
    agent
      ? structuredClone(agent)
      : {
          title: '',
          about: '',
          category: 'own',
          engine: 'DSH',
          team: false,
          support: false,
          auto: false,
          qa: [['', '']],
        }
  )
  const [error, setError] = useState(''),
    [pending, setPending] = useState(false)
  const patch = (fields: Partial<AgentForm>) => update((old) => ({ ...old, ...fields }))
  const change = (i: number, j: 0 | 1, v: string) => {
    const qa = structuredClone(form.qa)
    qa[i][j] = v
    patch({ qa })
  }
  return (
    <Dialog title={agent ? '管理共享助手' : '共享助手'} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          setPending(true)
          try {
            await save('agent', { ...form, agent: agent?.id })
            close()
          } catch (e) {
            setError(errorMessage(e))
          } finally {
            setPending(false)
          }
        }}
      >
        <section className="fields">
          {!agent && canPublishDepartment && (
            <ChoiceGroup value={form.category} className="segments" role="group" aria-label="助手归属">
              <button
                type="button"
                aria-pressed={form.category === 'own'}
                onClick={() => patch({ category: 'own' })}
              >
                我的共享
              </button>
              <button
                type="button"
                aria-pressed={form.category === 'dept'}
                onClick={() => patch({ category: 'dept' })}
              >
                部门公用
              </button>
            </ChoiceGroup>
          )}
          {form.category === 'dept' && <small>团队共用，待确认问题由工作台负责人处理。</small>}
          <div className="spread">
            <label className="field grow">
              助手名称
              <input
                placeholder="例如 行情答疑"
                maxLength={28}
                value={form.title}
                onChange={(e) => patch({ title: e.target.value })}
                required
              />
            </label>
            <div className="field">
              起草引擎
              <Pick value={form.engine} change={(engine) => patch({ engine })} />
            </div>
          </div>
          <label className="field">
            能力简介
            <input
              placeholder="同事可以向它咨询什么？"
              maxLength={96}
              value={form.about}
              onChange={(e) => patch({ about: e.target.value })}
              required
            />
          </label>
          <div className="scope">
            <Switch
              label="团队成员"
              detail="允许组内成员提问"
              on={form.team}
              set={(team) => patch({ team })}
            />
            <Switch
              label="客服"
              detail="客服只能访问已开放的助手"
              on={form.support}
              set={(support) => patch({ support, auto: false })}
            />
            {form.support && (
              <Switch
                label="客服标准问答自动回复"
                detail="关闭时每次需你确认。未命中时始终转入收件箱"
                on={form.auto}
                set={(auto) => patch({ auto })}
              />
            )}
          </div>
          <details className="statBlock">
            <summary>授权时段与路由</summary>
            <div className="scope">
              {form.team && (
                <Switch
                  label="组内自动匹配"
                  detail="关闭后逐条确认"
                  on={form.teamAuto !== false}
                  set={(teamAuto) => patch({ teamAuto })}
                />
              )}
              <Switch
                label="限定时段"
                detail="按工作台本机时间"
                on={!!form.hours}
                set={(v) => patch({ hours: v ? { from: '09:00', to: '17:30', weekdays: true } : undefined })}
              />
              {form.hours && (
                <>
                  <div className="inline">
                    <input
                      type="time"
                      required
                      value={form.hours.from}
                      onChange={(e) => patch({ hours: { ...form.hours!, from: e.target.value } })}
                    />
                    至
                    <input
                      type="time"
                      required
                      value={form.hours.to}
                      onChange={(e) => patch({ hours: { ...form.hours!, to: e.target.value } })}
                    />
                  </div>
                  <label className="pinLine">
                    <input
                      type="checkbox"
                      checked={form.hours.weekdays}
                      onChange={(e) => patch({ hours: { ...form.hours!, weekdays: e.target.checked } })}
                    />
                    周一至周五
                  </label>
                </>
              )}
              <label className="field">
                授权截止
                <input
                  type="datetime-local"
                  value={
                    form.expiresAt
                      ? new Date(form.expiresAt - new Date(form.expiresAt).getTimezoneOffset() * 60000)
                          .toISOString()
                          .slice(0, 16)
                      : ''
                  }
                  onChange={(e) =>
                    patch({ expiresAt: e.target.value ? Date.parse(e.target.value) : undefined })
                  }
                />
              </label>
              {form.support && (
                <>
                  <label className="field">
                    客服路由关键词
                    <input
                      maxLength={160}
                      placeholder="例如 行情、期权"
                      value={form.keywords || ''}
                      onChange={(e) => patch({ keywords: e.target.value })}
                    />
                  </label>
                  <Switch
                    label="内网模型起草"
                    detail="外部工单未命中时，可用已发布问答起草，仍需人工审核"
                    on={!!form.internalDraft}
                    set={(internalDraft) => patch({ internalDraft })}
                  />
                </>
              )}
            </div>
          </details>
          <div className="spread">
            <strong>已审核问答</strong>
            <small>{form.qa.length} / 60</small>
          </div>
          {form.qa.map(([q, a], i) => (
            <div className="faq" key={i}>
              <div className="spread">
                <input
                  aria-label={'标准问题 ' + (i + 1)}
                  placeholder="标准问题"
                  maxLength={300}
                  value={q}
                  onChange={(e) => change(i, 0, e.target.value)}
                  required
                />
                {form.qa.length > 1 && (
                  <button
                    type="button"
                    className="icon"
                    aria-label={'移除问题 ' + (i + 1)}
                    onClick={() => patch({ qa: form.qa.filter((_, j) => i !== j) })}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
              <textarea
                aria-label={'标准回答 ' + (i + 1)}
                rows={3}
                maxLength={3000}
                placeholder="向授权对象公开的标准回答"
                value={a}
                onChange={(e) => change(i, 1, e.target.value)}
                required
              />
            </div>
          ))}
          <button
            type="button"
            className="outline"
            disabled={form.qa.length >= 60}
            onClick={() => patch({ qa: [...form.qa, ['', '']] })}
          >
            <Plus />
            添加问答
          </button>
          <small className="inline">
            <Lock />
            不会分享个人会话、登录信息或文件。可随时关闭共享。
          </small>
          <Banner error={error} />
        </section>
        <footer>
          <button type="button" className="text" onClick={close}>
            取消
          </button>
          <button className="primary" disabled={pending}>
            保存设置
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

interface PanelProps {
  data: Snapshot
  save: Save
}
import { Rights } from './remote'
import { PhonePanel } from './phone'
export function Pairing({ data, save, team }: PanelProps & { team: boolean }) {
  const [role, setRole] = useState<DeviceRole>('mobile'),
    [name, setName] = useState('我的手机'),
    [invite, setInvite] = useState<(Invite & { qr: string | null }) | null>(null),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false)
  const roles: Record<DeviceRole, [LucideIcon, string, string]> = {
    mobile: [Smartphone, '我的手机', '可查看本人项目外会话、管理共享和审批回复。远程任务单独授权。'],
    member: [Users, '团队同事', '可使用团队助手、管理本人发布的问答和处理收到的问题。'],
    support: [Headset, '客服', '仅可向开放给客服的助手提问，查看本设备的已发问题和最终回复。'],
  }
  const generate = async () => {
    try {
      setError('')
      setCopied(false)
      const r = await api('pair', { role, name })
      setInvite({ ...r, qr: r.local ? null : await QRCode.toDataURL(r.url, { width: 220, margin: 1 }) })
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  useEffect(() => {
    if (!invite) return
    const timer = setTimeout(
      () => {
        setInvite(null)
        setError('配对链接已失效，请重新生成')
      },
      Math.max(0, invite.expires - Date.now())
    )
    return () => clearTimeout(timer)
  }, [invite])
  return (
    <div className="pairingPanel">
      {data.phone && <PhonePanel data={data} save={save} status={data.phone}/>}
      {(!data.phone || team || data.remoteReady) && <section className="settingsGroup">
        <h2>{data.phone ? '浏览器配对' : team ? '添加设备' : '连接我的手机'}</h2>
        <div className="settingsCard settingsStack">
          {team && (
            <ChoiceGroup value={role} className="segments">
              {deviceRoles.map((id) => {
                const [Icon, label] = roles[id]
                return (
                  <button
                    key={id}
                    aria-pressed={role === id}
                    onClick={() => {
                      setRole(id)
                      setName(id === 'mobile' ? '我的手机' : '')
                      if (invite) api('cancel-pair', {}).catch(() => {})
                      setInvite(null)
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                )
              })}
            </ChoiceGroup>
          )}
          <small>{team ? roles[role][2] : '手机可查看项目外会话。项目任务需单独授权。'}</small>
          {!data.remoteReady && (
            <div className="notice">
              <Monitor />
              当前仅限本机浏览器。连接其他设备需配置 HTTPS 地址。
            </div>
          )}
          <label className="field">
            设备名称
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setInvite(null)
              }}
              maxLength={28}
              placeholder="设备名称"
            />
          </label>
          <button className="primary" disabled={!name.trim()} onClick={generate}>
            生成一次性链接
          </button>
          {invite && (
            <div className="invite">
              {invite.qr && <img alt="一次性配对二维码" src={invite.qr} />}
              <button
                className="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invite.url)
                    setCopied(true)
                  } catch {
                    setError('无法访问剪贴板，请手动复制')
                  }
                }}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? '已复制' : '复制配对链接'}
              </button>
              <input readOnly aria-label="一次性链接" value={invite.url} onFocus={(e) => e.target.select()} />
              <small>5 分钟内使用一次。仅发给指定人员，设备授权 7 天后到期。</small>
              <button
                className="text"
                onClick={async () => {
                  await api('cancel-pair', {})
                  setInvite(null)
                }}
              >
                作废链接
              </button>
            </div>
          )}
          <Banner error={error} />
        </div>
      </section>}
      <section className="settingsGroup">
        <h2>已配对设备</h2>
        <div className="settingsCard settingsStack">
          {!data.devices.length && <small>还没有配对设备</small>}
          {data.devices.map((d) => (
            <div key={d.id}>
              <div className="spread">
                <div>
                  {d.name}
                  <small>
                    {d.relay ? '手机远程' : roles[d.role][1]} · {stamp(d.expires)} 到期
                  </small>
                </div>
                <button
                  className="outline"
                  onClick={async () => {
                    try {
                      await save('revoke', { id: d.id })
                    } catch (e) {
                      setError(errorMessage(e))
                    }
                  }}
                >
                  撤销
                </button>
              </div>
              {d.role === 'mobile' && <Rights device={d} data={data} save={save} />}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

export function ArchivedThreads({
  data,
  save,
  openThread,
}: PanelProps & { openThread: (id: string) => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const archived = data.threads.filter((t) => t.archived).sort((a, b) => b.at - a.at)
  const projects = new Map(data.projects.map((p) => [p.id, p]))
  const update = async (id: string, change: { title: string } | { archived: false }) => {
    setError('')
    setSaving(true)
    try {
      await save('update-thread', { id, ...change })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="settingsGroup archiveSettings">
      <h2>按引擎归档</h2>
      <div className="archiveList settingsCard">
        <Banner error={error} />
        {!archived.length && <small className="archiveEmpty">暂无归档会话</small>}
        {engines.map((name) => {
          const items = archived.filter((t) => t.engine === name)
          if (!items.length) return null
          return (
            <details key={name} open className="archiveGroup">
              <summary>
                <Emblem name={name} />
                <span className="archiveCount">{items.length}</span>
                <ChevronRight className="disclosure" />
              </summary>
              {items.map((t) => {
                const project = t.projectId && projects.get(t.projectId)
                return (
                  <div className="archiveRow" key={t.id}>
                    <ThreadTitle
                      className="archiveTitle"
                      name={t.title}
                      title={[t.title, project && project.dir].filter(Boolean).join(' · ')}
                      open={() => openThread(t.id)}
                      rename={(title) => update(t.id, { title })}
                    >
                      <span>{t.title}</span>
                      {project && (
                        <small>
                          <Folder />
                          {project.name}
                        </small>
                      )}
                    </ThreadTitle>
                    <time>{stamp(t.at)}</time>
                    <button
                      className="icon restoreThread"
                      aria-label="恢复会话"
                      title="恢复会话"
                      disabled={saving}
                      onClick={() => update(t.id, { archived: false })}
                    >
                      <ArchiveRestore />
                    </button>
                  </div>
                )
              })}
            </details>
          )
        })}
      </div>
    </section>
  )
}
