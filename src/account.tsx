import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronRight,
  CircleCheck,
  Cloud,
  FileLock2,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  UserRound,
} from 'lucide-react'
import { api } from './api'
import { errorMessage, type Save } from '../shared/contracts'
import type { AccountRequest, AccountStatus, CloudRevision, Provider } from '../shared/account'
import { Dialog } from './ui'
import './account.css'

export function Portrait({ name }: { name: string }) {
  const initial = Array.from(name.trim())[0]
  return (
    <span
      className="person"
      aria-hidden="true"
      data-initial={name === '我' ? undefined : initial?.toLocaleUpperCase()}
    >
      {(!initial || name === '我') && <UserRound />}
    </span>
  )
}

const stamp = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const actions = { export: '导出加密备份', import: '导入加密备份', upload: '上传到云端', download: '从云端恢复' }
const labels: Record<Provider, string> = { google: 'Google', apple: 'Apple' }
type Mode = keyof typeof actions | 'connect' | 'preview' | 'remove' | 'logout' | 'forget'
const prompts = { remove: '删除云端备份', logout: '退出登录', forget: '移除账号服务' }

export function AccountPanel({
  name,
  edit,
  save,
  onApply,
  count,
}: {
  name: string
  edit: ReactNode
  save: Save
  onApply: (name: string) => void
  count: number
}) {
  const [status, update] = useState<AccountStatus>()
  const [version, revision] = useState<CloudRevision | null>()
  const [notice, say] = useState('')
  const [error, fail] = useState('')
  const [pending, wait] = useState<AccountRequest['op']>()
  const [mode, show] = useState<Mode>()
  const [secret, pass] = useState(''),
    [repeat, confirm] = useState(''),
    [snippets, include] = useState(false)
  const [origin, url] = useState(''),
    [key, token] = useState('')
  const running = useRef<AccountRequest['op'] | undefined>(undefined)
  const login = status?.identity
  const preview = status?.preview
  const writing = mode === 'export' || mode === 'upload'
  const locked = !!pending
  useEffect(() => {
    let live = true
    api('account', { op: 'state' })
      .then((s) => {
        if (live) {
          update(s)
          say(s.message || '')
        }
      })
      .catch((e) => {
        if (live) fail(errorMessage(e))
      })
    return () => {
      live = false
      const op = running.current === 'login' ? 'cancel' : 'discard'
      if (!running.current || op === 'cancel') void api('account', { op }).catch(() => {})
    }
  }, [])
  function reset(next?: Mode) {
    if (locked && !next) return
    if (mode === 'preview' && !next) void api('account', { op: 'discard' }).catch(() => {})
    pass('')
    confirm('')
    token('')
    url(status?.service || '')
    include(false)
    fail('')
    say('')
    show(next)
  }
  async function perform(request: AccountRequest) {
    if (running.current) return
    running.current = request.op
    wait(request.op)
    fail('')
    say('')
    try {
      const result = request.op === 'apply' ? await save('account', request) : await api('account', request)
      if (request.op === 'apply' && preview) onApply(preview.name)
      if (result.remote !== undefined || !result.identity) revision(result.remote)
      update(result)
      say(result.message || '')
      show(result.preview ? 'preview' : undefined)
      pass('')
      confirm('')
      include(false)
      token('')
    } catch (e) {
      if (request.op === 'apply' || request.op === 'remove') show(undefined)
      if (['upload', 'remove', 'download'].includes(request.op) && errorMessage(e).includes('云端已变化')) {
        revision(undefined)
        show(undefined)
        pass('')
        confirm('')
      }
      fail(errorMessage(e))
    } finally {
      running.current = undefined
      wait(undefined)
    }
  }
  function submit() {
    if (locked || !mode) return
    if (mode === 'connect')
      return perform({ op: mode, origin: origin.trim().replace(/\/+$/, ''), key: key.trim() })
    if (mode === 'logout' || mode === 'forget') return perform({ op: mode })
    if (mode === 'preview' && preview) return perform({ op: 'apply', ticket: preview.ticket, snippets })
    if (mode === 'remove') return version && perform({ op: 'remove', revision: version.id })
    if (writing && secret !== repeat) {
      fail('两次输入的备份密码不一致')
      return
    }
    if (secret.trim().length < 10) {
      fail('备份密码至少需要 10 个字符')
      return
    }
    if (mode === 'export') return perform({ op: mode, passphrase: secret, snippets })
    if (mode === 'import') return perform({ op: mode, passphrase: secret })
    if (mode === 'upload' && version !== undefined)
      return perform({ op: mode, passphrase: secret, snippets, revision: version?.id ?? null })
    if (mode === 'download' && version) return perform({ op: mode, passphrase: secret, revision: version.id })
  }
  const title =
    mode === 'preview'
      ? '确认恢复个人设置'
      : mode === 'connect'
        ? '配置登录服务'
        : !mode
          ? ''
          : mode in prompts
            ? prompts[mode as keyof typeof prompts]
            : actions[mode as keyof typeof actions]
  const prompt =
    mode === 'logout'
      ? '只退出这台电脑，个人会话和已配对设备将保留。'
      : mode === 'forget'
        ? '清除此电脑保存的服务地址和登录状态。云端备份会保留。'
        : mode === 'remove'
          ? '永久移除这份云端备份。本机设置和会话会保留。'
          : ''
  const toggle = (label: string) => (
    <label className="backupCheck">
      <input type="checkbox" checked={snippets} onChange={(e) => include(e.target.checked)} />
      {label}
    </label>
  )
  const cancelLogin = () => void api('account', { op: 'cancel' }).catch((e) => fail(errorMessage(e)))
  const feedback = error ? (
    <div role="alert" className="profileWarning">
      {error}
    </div>
  ) : notice ? (
    <div role="status" className="profileSuccess">
      <CircleCheck />
      {notice}
    </div>
  ) : null
  return (
    <div className="accountPage">
      <section className="settingsGroup">
        <h2>个人资料</h2>
        <div className="settingsCard">
          <div className="prefRow profileIdentity">
            <Portrait name={name} />
            <div>
              <strong>{name}</strong>
              <small>{login ? labels[login.provider] + ' · ' + (login.email || '已登录') : '本机工作台'}</small>
            </div>
            {login && (
              <button className="outline" disabled={locked} onClick={() => reset('logout')}>
                退出登录
              </button>
            )}
          </div>
          {edit}
        </div>
      </section>
      {status?.local && (
        <section className="settingsGroup">
          <h2>个人设置</h2>
          <div className="settingsCard">
            <div className="prefRow">
              <div className="profileLabel">
                <FileLock2 />
                <div>
                  <strong>加密备份</strong>
                  <small>昵称、外观、默认引擎和显示偏好</small>
                </div>
              </div>
              <div className="profileControls">
                <button className="outline" disabled={locked} onClick={() => reset('import')}>
                  <ArrowDownToLine />
                  导入
                </button>
                <button className="outline" disabled={locked} onClick={() => reset('export')}>
                  <ArrowUpFromLine />
                  导出
                </button>
              </div>
            </div>
            {status.cloud && !login && (
              <div className="prefRow">
                <div className="profileLabel">
                  <Cloud />
                  <div>
                    <strong>云同步</strong>
                    <small>
                      {!status.service
                        ? '使用自己的账号服务'
                        : pending === 'login'
                          ? '请在系统浏览器里完成登录'
                          : '登录后可手动同步'}
                    </small>
                  </div>
                </div>
                <div className="profileControls">
                  {pending === 'login' ? (
                    <button className="outline" onClick={cancelLogin}>
                      <LoaderCircle className="spin" />
                      取消登录
                    </button>
                  ) : status.service ? (
                    status.providers?.map((p) => (
                      <button
                        className="outline"
                        key={p}
                        disabled={locked}
                        onClick={() => perform({ op: 'login', provider: p })}
                      >
                        使用 {labels[p]} 登录
                      </button>
                    ))
                  ) : (
                    <button className="outline" disabled={locked} onClick={() => reset('connect')}>
                      配置登录
                      <ChevronRight />
                    </button>
                  )}
                </div>
              </div>
            )}
            {login && (
              <>
                <div className="prefRow">
                  <div className="profileLabel">
                    <Cloud />
                    <div>
                      <strong>云同步</strong>
                      <small>
                        {version
                          ? '云端备份 · ' + stamp(version.at)
                          : version === null
                            ? '云端暂无备份'
                            : '仅在你操作时同步'}
                      </small>
                    </div>
                  </div>
                  <div className="profileControls">
                    <button
                      className={version === undefined ? 'outline' : 'icon'}
                      disabled={locked}
                      onClick={() => perform({ op: 'check' })}
                      aria-label="检查云端备份"
                      title="检查云端备份"
                    >
                      <RefreshCw className={pending === 'check' ? 'spin' : ''} />
                      {version === undefined && '检查云端备份'}
                    </button>
                    {version && (
                      <button className="outline" disabled={locked} onClick={() => reset('download')}>
                        恢复
                      </button>
                    )}
                    {version !== undefined && (
                      <button className="outline" disabled={locked} onClick={() => reset('upload')}>
                        上传
                      </button>
                    )}
                  </div>
                </div>
                {version && (
                  <div className="prefRow">
                    <strong>移除云端副本</strong>
                    <button className="text danger" disabled={locked} onClick={() => reset('remove')}>
                      删除备份
                    </button>
                  </div>
                )}
              </>
            )}
            {status.service && (
              <div className="prefRow">
                <div>
                  <strong>账号服务</strong>
                  <small>{status.service}</small>
                </div>
                <div className="profileControls">
                  {!login && (
                    <button className="text" disabled={locked} onClick={() => reset('connect')}>
                      更改
                    </button>
                  )}
                  <button className="text" disabled={locked} onClick={() => reset('forget')}>
                    移除
                  </button>
                </div>
              </div>
            )}
          </div>
          <p className="privacyNote">
            <LockKeyhole />
            会话、项目文件、模型密钥和设备授权保留在本机。
          </p>
        </section>
      )}
      {!mode && feedback}
      {mode && (
        <Dialog title={title} close={() => reset()}>
          <form
            className="profileForm"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            {mode === 'connect' ? (
              <>
                <p>连接你信任的 Supabase 项目。首次配置见安装包内的 account.md。</p>
                <label>
                  项目地址
                  <input
                    autoFocus
                    required
                    value={origin}
                    type="url"
                    placeholder="https://…supabase.co"
                    onChange={(e) => url(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <label>
                  可发布密钥
                  <input
                    required
                    value={key}
                    placeholder="sb_publishable_…"
                    onChange={(e) => token(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <small>回调地址允许列表</small>
                <code>http://127.0.0.1:*/linku/*</code>
              </>
            ) : prompt ? (
              <p>{prompt}</p>
            ) : mode === 'preview' && preview ? (
              <>
                <div className="previewSummary">
                  <strong>{preview.name}</strong>
                  <small>{stamp(preview.at)}</small>
                  <span>
                    {{ light: '浅色', dark: '深色', system: '跟随系统' }[preview.prefs.theme]} · 默认引擎{' '}
                    {preview.prefs.engine === 'auto' ? '自动' : preview.prefs.engine} ·{' '}
                    {preview.prefs.start === 'chat' ? '新会话' : '最近项目'}
                  </span>
                </div>
                <p>将替换本机昵称和显示偏好。会话和草稿保留。</p>
                {!!preview.snippets && toggle('用备份中的 ' + preview.snippets + ' 条提示词替换本机提示词')}
              </>
            ) : (
              <>
                {mode === 'upload' && version && <p>将替换 {stamp(version.at)} 的云端备份。</p>}
                <label>
                  备份密码
                  <input
                    required
                    autoFocus
                    type="password"
                    minLength={10}
                    maxLength={256}
                    autoComplete="new-password"
                    value={secret}
                    placeholder={writing ? '至少 10 个字符' : '输入备份时设置的密码'}
                    onChange={(e) => pass(e.target.value)}
                  />
                </label>
                {writing && (
                  <>
                    <label>
                      再次输入
                      <input
                        type="password"
                        required
                        maxLength={256}
                        autoComplete="new-password"
                        value={repeat}
                        onChange={(e) => confirm(e.target.value)}
                      />
                    </label>
                    {count > 0 && toggle('包含 ' + count + ' 条常用提示词')}
                    <small>请保存好密码。遗失后无法恢复这份备份。</small>
                  </>
                )}
              </>
            )}
            {feedback}
            <div className="profileControls">
              <button type="button" className="text" disabled={locked} onClick={() => reset()}>
                取消
              </button>
              <button
                type="submit"
                className={mode === 'remove' ? 'danger' : 'primary'}
                disabled={locked || ((mode === 'upload' || mode === 'download') && version === undefined)}
              >
                {locked && <LoaderCircle className="spin" />}
                {mode === 'connect'
                  ? '检查并连接'
                  : mode === 'preview'
                    ? '应用设置'
                    : mode === 'export'
                      ? '选择保存位置'
                      : mode === 'import'
                        ? '选择文件'
                        : mode === 'download'
                          ? '预览设置'
                          : title}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  )
}
