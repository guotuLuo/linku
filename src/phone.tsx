import { useEffect, useState } from 'react'
import { Check, ChevronDown, Copy, QrCode, Smartphone, Unplug, RefreshCw } from 'lucide-react'
import QRCode from 'qrcode'
import type { PhoneStatus } from '../shared/phone'
import { errorMessage, type Save, type Snapshot } from '../shared/contracts'
import { Banner, Switch } from './ui'
import { api } from './api'

const phaseText = {
  off: '未连接',
  connecting: '正在连接',
  online: '已连接',
  offline: '正在重连',
  occupied: '另一台电脑已连接',
  refused: '请检查连接密钥',
}
export function PhonePanel({ data, save, status }: { data: Snapshot; save: Save; status: PhoneStatus }) {
  const [config, configure] = useState(!status.origin),
    [origin, address] = useState(status.origin),
    [token, update] = useState(''),
    [name, rename] = useState('我的 iPhone'),
    [personal, trust] = useState(false),
    [error, fail] = useState(''),
    [copied, copy] = useState(false),
    [serviceCopied, copiedService] = useState(false),
    [busy, wait] = useState(false),
    [pairedId, acknowledge] = useState(''),
    [invite, set] = useState<{ qr: string; id: string; code: string; expires: number } | null>(null)
  const online = status.phase === 'online'
  const running = ['online', 'offline', 'connecting', 'occupied'].includes(status.phase)
  const consumed = !!invite && data.devices.some((d) => d.id === invite.id)
  const paired = consumed || data.devices.some((d) => d.id === pairedId)
  useEffect(() => {
    if (!invite) return
    if (consumed) {
      acknowledge(invite.id)
      trust(false)
      set(null)
      return
    }
    const t = setTimeout(
      () => {
        set(null)
        fail('二维码已过期，请重新生成')
      },
      Math.max(0, invite.expires - Date.now())
    )
    return () => clearTimeout(t)
  }, [invite, consumed])
  async function perform(run: () => Promise<void>) {
    wait(true)
    fail('')
    try {
      await run()
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  function connect(action: 'start' | 'stop' | 'configure' | 'discover' | 'hide') {
    return perform(async () => {
      await save(
        'phone-connect',
        action === 'configure' ? { action, origin: origin.trim(), token: token.trim() } : { action }
      )
      copiedService(false)
      if (action === 'discover' || action === 'hide') return
      update('')
      configure(false)
      acknowledge('')
      set(null)
    })
  }
  function pair() {
    return perform(async () => {
      const result = await api('phone-invite', { name, personal: personal && !!status.personalAvailable })
      copy(false)
      acknowledge('')
      set({
        ...result,
        qr: await QRCode.toDataURL(result.code, { width: 236, margin: 3, errorCorrectionLevel: 'M' }),
      })
    })
  }
  return (
    <section className="settingsGroup">
      <h2>手机远程</h2>
      <div className="settingsCard">
        <div className="prefRow">
          <div className="phoneName">
            <Smartphone size={18} />
            <div>
              <strong>中转服务</strong>
              <small>
                <i className={'phoneDot ' + status.phase} />
                {phaseText[status.phase]}
              </small>
            </div>
          </div>
          <div className="phoneConnect">
            {(status.phase === 'offline' || status.phase === 'occupied') && (
              <button
                className="icon"
                disabled={busy}
                aria-label="立即重连"
                title="立即重连"
                onClick={() => connect('start')}
              >
                <RefreshCw size={15} />
              </button>
            )}
            {status.origin && (
              <button className="outline" disabled={busy} onClick={() => connect(running ? 'stop' : 'start')}>
                {running ? (
                  <>
                    <Unplug size={14} />
                    断开
                  </>
                ) : (
                  '连接'
                )}
              </button>
            )}
            {status.origin && (
              <button
                className="icon"
                aria-label="中转设置"
                aria-expanded={config}
                onClick={() => configure(!config)}
              >
                <ChevronDown size={16} />
              </button>
            )}
          </div>
        </div>
        {config && (
          <div className="settingsStack">
            <label className="field">
              中转地址
              <input
                inputMode="url"
                autoComplete="off"
                placeholder="https://…"
                value={origin}
                onChange={(e) => address(e.target.value)}
              />
            </label>
            <label className="field">
              电脑连接密钥
              <input
                type="password"
                autoComplete="off"
                placeholder={status.origin ? '更换配置时填写新密钥' : '由自建中转服务提供'}
                value={token}
                onChange={(e) => update(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={busy || !origin || !token}
              onClick={() => connect('configure')}
            >
              保存并连接
            </button>
          </div>
        )}
        {!!status.provider && !config && (online || status.discovery) && (
          <>
            <Switch
              label="同账号免扫码连接"
              on={!!status.discovery}
              set={(on) => {
                if (!busy) void connect(on ? 'discover' : 'hide')
              }}
              detail={
                status.discovery === 'ready'
                  ? '在 iPhone 点「账号登录」，用同一账号选择此电脑。关闭后不再接受新连接。'
                  : status.discovery === 'unavailable'
                    ? '设备目录不可用。请检查登录状态和 phone-directory.sql 配置。'
                    : status.discovery === 'paused'
                      ? '重新连接中转服务后恢复。'
                      : status.discovery === 'connecting'
                        ? '正在登记电脑…'
                        : '允许同账号的 iPhone 同步全部会话和项目。账号服务会保存中转地址、系统类型和临时公钥。'
              }
            />
            {status.discovery === 'unavailable' && (
              <div className="prefRow">
                <span>设备目录</span>
                <button className="outline" disabled={busy} onClick={() => connect('discover')}>
                  <RefreshCw size={14} />
                  重试
                </button>
              </div>
            )}
            {status.discovery === 'ready' && (
              <div className="prefRow">
                <div>
                  <strong>手机登录配置</strong>
                  <small>首次使用时粘贴到 iPhone。仅含账号服务的公开配置。</small>
                </div>
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      const { phoneService } = await api('account', { op: 'phone-service' })
                      if (!phoneService) throw Error('请重新登录')
                      await navigator.clipboard.writeText(phoneService)
                      copiedService(true)
                    })
                  }
                >
                  {serviceCopied ? <Check size={14} /> : <Copy size={14} />}
                  {serviceCopied ? '已复制' : '复制登录配置'}
                </button>
              </div>
            )}
          </>
        )}
        {online && !config && (
          <div className="settingsStack">
            {paired ? (
              <div className="phoneSuccess">
                <Check size={17} />
                {data.devices.find((d) => d.id === (invite?.id || pairedId))?.rights?.personal
                  ? '已配对，正在同步全部会话。'
                  : status.provider
                    ? '在手机「设备」中登录同一账号即可同步全部会话。'
                    : '配对成功，在下方设置会话与权限。'}
                <button
                  className="text"
                  onClick={() => {
                    acknowledge('')
                    trust(false)
                  }}
                >
                  再添加
                </button>
              </div>
            ) : invite ? (
              <div className="phoneCode">
                <img alt="手机远程配对二维码" src={invite.qr} />
                <div>
                  <strong>{personal ? '仅用自己的 iPhone 扫码' : '用 iPhone 扫码'}</strong>
                  <p>在 linku App 内扫描。二维码 5 分钟内有效，仅可使用一次。</p>
                  <button
                    className="outline"
                    onClick={() =>
                      perform(async () => {
                        await navigator.clipboard.writeText(invite.code)
                        copy(true)
                      })
                    }
                  >
                    {copied ? <Check /> : <Copy />}
                    {copied ? '已复制' : '复制配对码'}
                  </button>
                  <button
                    className="text"
                    onClick={() =>
                      perform(async () => {
                        await save('cancel-pair', {})
                        set(null)
                      })
                    }
                  >
                    作废
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="phoneForm">
                  <input
                    aria-label="iPhone 名称"
                    value={name}
                    maxLength={28}
                    onChange={(e) => rename(e.target.value)}
                  />
                  <button className="primary" onClick={pair} disabled={!name.trim() || busy}>
                    <QrCode size={15} />
                    配对手机
                  </button>
                </div>
                {status.personalAvailable && (
                  <label className="pinLine">
                    <input
                      type="checkbox"
                      checked={personal}
                      disabled={busy}
                      onChange={(e) => trust(e.target.checked)}
                    />
                    信任这台 iPhone
                  </label>
                )}
                <small>
                  {personal
                    ? '扫码后可查看和续聊全部未归档会话，含新会话与导入记录，并可添加项目。'
                    : status.provider
                      ? '手机登录同一账号后可同步全部会话，也可手动选择。'
                      : '配对后手动选择共享的会话。'}
                  配对有效期 7 天。
                </small>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="settingsStack">
            <Banner error={error} />
          </div>
        )}
      </div>
    </section>
  )
}
