import type { StoredAgent } from './types'
import type { Schedule } from '../shared/contracts'
const clock = (s: unknown) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
export function schedule(value: unknown): Schedule | undefined {
  if (value === undefined) return
  const hours = value as Schedule
  if (!hours || !clock(hours.from) || !clock(hours.to) || hours.from === hours.to)
    throw Object.assign(Error('请设置有效共享时间段'), { status: 422 })
  return { from: hours.from, to: hours.to, weekdays: hours.weekdays === true }
}
export function active(a: StoredAgent, now = new Date()) {
  if (a.expiresAt && a.expiresAt <= +now) return false
  if (!a.hours) return true
  const { from, to, weekdays } = a.hours,
    minute = now.toTimeString().slice(0, 5)
  const overnight = from > to
  if (weekdays) {
    const day = (now.getDay() + (overnight && minute < to ? 6 : 0)) % 7
    if (day === 6 || day === 0) return false
  }
  return overnight ? minute >= from || minute < to : minute >= from && minute < to
}
export function matchAgent(agents: StoredAgent[], q: string, preferred?: string) {
  if (preferred) return agents.find((a) => a.id === preferred)
  const rank = agents
    .map((a) => ({
      a,
      score: Math.max(
        0,
        ...(a.keywords || '')
          .split(/[,，、\s]+/)
          .filter((w) => w.length >= 2 && q.toLowerCase().includes(w.toLowerCase()))
          .map((w) => w.length)
      ),
    }))
    .sort((x, y) => y.score - x.score)
  return rank[0]?.score && rank[0].score !== rank[1]?.score ? rank[0].a : undefined
}
export function restricted(text: string) {
  return /查.{0,10}(客户|账户|账号|委托|交易记录|持仓|余额)|身份证|银行卡|手机号|密码|密钥|口令|验证码|客户号|资金账号|生产日志|导出明细|[0-9]{7,}|[\w.-]+@[\w.-]+\.\w+|\b(?:authorization\s*:|sk-[\w-]{10,}|bearer\s+\S+|(?:api[_-]?key|password|token)\s*[:=]\s*\S+)/i.test(
    text
  )
}
