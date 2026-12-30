import { useEffect, useState } from 'react'
import { api } from './api'
import { Banner, stamp } from './ui'
import { errorMessage, type Result } from '../shared/contracts'
export function Admin() {
  const [report, set] = useState<Result<'admin'>>(),
    [error, fail] = useState(''),
    [filter, change] = useState('')
  const load = () => api('admin', {}).then(set, (e) => fail(errorMessage(e)))
  useEffect(() => {
    void load()
  }, [])
  return (
    <section className="settingsGroup">
      <h2>企业接入与审计</h2>
      <div className="settingsCard settingsStack statBlock">
        <Banner error={error} />
        {report && (
          <>
            <div className="spread">
              <strong>企业登录 · {report.sso ? '已配置' : '未配置'}</strong>
              <button onClick={load}>刷新</button>
            </div>
            <small>
              消息机{' '}
              {report.bridge.enabled
                ? report.bridge.last
                  ? '上次轮询 ' + stamp(report.bridge.last)
                  : '待连接'
                : '未启用'}{' '}
              · 待回传 {report.bridge.waiting} · 内网模型 {report.bridge.internal ? '已配置' : '未配置'}
            </small>
            <Banner error={report.bridge.error || ''} />
            <div className="scope">
              <strong>权限策略</strong>
              {Object.keys(report.policy).length ? (
                Object.entries(report.policy).map(([k, v]) => (
                  <div className="spread" key={k}>
                    <span>{k}</span>
                    <small>{Array.isArray(v) ? v.join('、') || '无' : v ? '开启' : '关闭'}</small>
                  </div>
                ))
              ) : (
                <small>本机默认配置</small>
              )}
            </div>
            <div className="spread">
              <strong>最近操作</strong>
              <select value={filter} onChange={(e) => change(e.target.value)}>
                <option value="">全部</option>
                <option value="failed">未成功</option>
                {[...new Set(report.recent.map((r) => r.role))].map((role) => (
                  <option key={role}>{role}</option>
                ))}
              </select>
            </div>
            <div className="pickList">
              {report.recent
                .filter((r) => (filter === 'failed' ? r.status >= 400 : !filter || r.role === filter))
                .map((r, i) => (
                  <div
                    className="spread"
                    key={i}
                    title={'操作人 ' + r.actor + ' · 对象 ' + (r.target || '-')}
                  >
                    <small>
                      {stamp(r.at)} · {r.role}
                    </small>
                    <span className="clip">{r.action}</span>
                    <small>{r.status}</small>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
