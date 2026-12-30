import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { validHarnessId } from './native-project'
import { harnessTools, type HarnessEvent } from './workspace'
import type { Progress } from './types'

interface AcpUpdate {
  sessionUpdate?: string
  used?: number
  size?: number
  content?: { type?: string; text?: string }
  status?: string
  title?: string
  toolCallId?: string
  rawInput?: HarnessEvent['input']
}

interface Packet {
  id?: number | string
  method?: string
  error?: { code?: number; message?: string }
  result?: {
    protocolVersion?: number
    agentCapabilities?: {
      promptCapabilities?: { image?: boolean }
      sessionCapabilities?: { resume?: object }
    }
    sessionId?: string
    configOptions?: { id: string; currentValue?: string }[]
    stopReason?: string
  }
  params?: { sessionId?: string; update?: AcpUpdate }
}

const unavailable = '本机 DSH 未能启动图片接口，请检查 DeepSeek Harness 版本和配置。'
const unsupported = '当前 DSH 模型未声明支持图片，请选择支持图片的模型后重试。'

// One stdio ACP connection per image turn. No binary data in command-line arguments,
// configuration files or diagnostic messages. Never retry through a different model.
export function dshImages(
  stdin: Writable,
  stdout: Readable,
  options: {
    cwd: string
    provider: string
    model: string
    previous?: string
    signal: AbortSignal
    bind: (id: string) => void
    input: string
    images: string[]
    progress: Progress
    complete: (text: string, error?: string) => void
  }
) {
  const { cwd, provider, model, previous, progress, complete } = options
  const tools = harnessTools()
  let sessionId: string | undefined
  let answer = ''
  let pending = 0
  const send = (packet: object) => stdin.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n')
  const request = (id: number, method: string, params: object) => {
    pending = id
    send({ id, method, params })
  }
  const fail = (message: string) => complete('', message)

  function update(event: AcpUpdate) {
    const { sessionUpdate, content, toolCallId } = event
    if (
      sessionUpdate === 'usage_update' &&
      typeof event.size === 'number' &&
      event.size > 0 &&
      typeof event.used === 'number'
    )
      progress({ window: { context: event.size, occupied: event.used } })
    if (
      sessionUpdate === 'agent_message_chunk' &&
      content?.type === 'text' &&
      typeof content.text === 'string'
    ) {
      answer += content.text
      progress({ partial: answer.slice(0, 30000) })
    } else if (sessionUpdate === 'tool_call' || sessionUpdate === 'tool_call_update') {
      const tool = tools(
        sessionUpdate === 'tool_call'
          ? { type: 'tool_call', callId: toolCallId, tool: event.title, input: event.rawInput }
          : {
              type: 'tool_result',
              callId: toolCallId,
              status: event.status === 'completed' ? 'completed' : 'error',
            }
      )
      if (tool) progress({ tool })
    }
  }
  function receive({ id, method, params, error, result }: Packet) {
    if (method) {
      // ACP may ask for escalation. A workspace grant never grants extra capabilities.
      if (id != null) {
        if (method === 'session/request_permission')
          send({ id, result: { outcome: { outcome: 'cancelled' } } })
        else send({ id, error: { code: -32601, message: 'Method not supported' } })
      } else if (
        method === 'session/update' &&
        sessionId &&
        params?.sessionId === sessionId &&
        params.update
      ) {
        update(params.update)
      }
      return
    }
    if (id !== pending) return
    if (pending === 1) {
      const caps = result?.agentCapabilities
      if (error || result?.protocolVersion !== 1 || !caps) return fail(unavailable)
      if (caps.promptCapabilities?.image !== true) return fail(unsupported)
      if (previous && !caps.sessionCapabilities?.resume)
        return fail('此版本 DSH 不支持图片会话续接，请升级后重试。')
      request(2, previous ? 'session/resume' : 'session/new', { cwd, mcpServers: [], sessionId: previous })
    } else if (pending === 2) {
      const active = result?.configOptions?.find((o) => o.id === 'model')
      const key = result?.sessionId ?? previous
      if (error || !result || !validHarnessId(key) || (previous && previous !== key))
        return fail('无法打开 DSH 图片会话，请检查原项目、会话和权限。')
      if (active?.currentValue !== JSON.stringify([provider, model]))
        return fail('DSH 会话的模型与当前选择不一致，图片未发送。请刷新配置。')
      sessionId = key
      if (!previous) options.bind(key)
      progress({ phase: 'thinking', actualModel: model })
      const blocks = options.images.map((url) => {
        const comma = url.indexOf(',')
        return { type: 'image', mimeType: url.slice(5, url.indexOf(';')), data: url.slice(comma + 1) }
      })
      request(3, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: options.input }, ...blocks] })
    } else if (pending === 3) {
      if (error) {
        if (/does not declare image|image input.*not supported/i.test(error.message || ''))
          return fail(unsupported)
        return fail(
          error.code === -32602
            ? 'DSH 无法读取图片，请检查图片格式和尺寸。'
            : 'DSH 图片请求失败，请检查模型的图片能力和本机附件目录。'
        )
      }
      if (result?.stopReason === 'cancelled') return fail('已停止')
      if (!answer.trim() || !['end_turn', 'max_tokens'].includes(result?.stopReason || ''))
        return fail('DSH 未返回图片答复，请检查模型和服务商是否支持图片。')
      complete(answer.trim())
    }
  }
  const reader = createInterface({ input: stdout })
  reader.on('line', (line) => {
    if (!line.trim() || options.signal.aborted || stdin.writableEnded || stdin.destroyed) return
    try {
      receive(JSON.parse(line))
    } catch {
      fail('DSH 图片会话响应异常，请检查版本与会话配置。')
    }
  })
  request(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} })
  return () => (pending === 1 ? unavailable : 'DSH 图片会话意外中断，请检查模型配置。')
}
