import { createHash } from 'node:crypto'
import {
  efforts,
  type Engine,
  type ModelRow,
  type Thread,
  type Preset,
  type ModelInfo,
} from '../shared/contracts'
import type { PhoneModels, PhoneRequest } from '../shared/phone'
import { modelName } from './catalog'

// The phone can request one authorized directory at a time. Credentials,
// profile IDs, paths and endpoints never travel with the picker.
export function phoneDirectories(rows: ModelRow[], bound?: string, configs?: string[]) {
  return rows
    .filter(
      (row) =>
        row.directory === 'api' &&
        (!bound || row.id === bound) &&
        (!configs || configs.includes('Codex:' + row.id))
    )
    .map((row) => ({
      row,
      key: createHash('sha256')
        .update(JSON.stringify(['directory', 'Codex', row.id]))
        .digest('base64url'),
      label: row.label.slice(0, 110),
    }))
}

// A phone can select a displayed catalog entry, never supply raw model IDs,
// account paths or command-line flags. Rebuild this mapping at send time.
export function phoneModels(
  engine: Engine,
  rows: ModelRow[],
  thread: Thread | undefined,
  preset: Preset | undefined,
  permits: (engine: Engine, id: string, model?: string) => boolean
) {
  const last = thread?.pairs.at(-1)
  const configId = thread ? thread.configId || 'default' : preset?.configId || 'default'
  const selected = thread ? last?.model : preset?.model
  const result: PhoneModels = {
    options: [],
    effort: thread ? last?.effort : preset?.effort,
    serviceTier: thread ? last?.serviceTier : preset?.serviceTier,
  }
  const lookup = new Map<string, { id: string; option: PhoneModels['options'][number] }>()
  function add(row: ModelRow, model: string, info?: ModelInfo) {
    if (model && !modelName(model)) return
    if (
      preset?.locked &&
      (preset.engine !== engine ||
        preset.configId !== row.id ||
        (preset.model || preset.base || '') !== (model || row.base || ''))
    )
      return
    if (!permits(engine, row.id, model || undefined)) return
    const key = createHash('sha256')
      .update(JSON.stringify([engine, row.id, model, model ? '' : row.base]))
      .digest('base64url')
    const current = row.id === configId && model === (selected || '')
    if (lookup.has(key) || (lookup.size >= 1500 && !current)) return
    const option: PhoneModels['options'][number] = {
      key,
      label: row.label.slice(0, 110),
      model,
      base: !model ? row.base : undefined,
    }
    if (engine === 'Codex') {
      const supported = info?.efforts?.length ? info.efforts : ['low', 'medium', 'high']
      option.efforts = efforts.filter((level) => level === 'default' || supported.includes(level))
      option.inherited = row.configuredEffort || info?.defaultEffort
      if (info?.fast) {
        option.fast = true
        option.tier = row.configuredTier ?? info.defaultTier ?? 'default'
      }
    }
    if (current) result.current = key
    lookup.set(key, { id: row.id, option })
    result.options.push(option)
  }
  for (const row of rows) {
    if (thread && row.id !== configId) continue
    const base = row.models.find((m) => m.id === row.base)
    if (!row.required) add(row, '', base)
    if (row.base && !base && engine !== 'DSH') add(row, row.base)
    for (const model of row.models) add(row, model.id, model)
    if (thread && row.id === 'default' && engine === 'OpenCode') {
      for (const provider of rows)
        if (provider.id.startsWith('provider:'))
          for (const model of provider.models) add(row, provider.id.slice(9) + '/' + model.id, model)
    }
  }
  return {
    result,
    select(r: PhoneRequest) {
      const item = r.choice && lookup.get(r.choice)
      if (!item) throw Object.assign(Error('模型或项目配置已变化，请重新选择'), { status: 409 })
      if (
        (r.effort !== undefined && !item.option.efforts?.includes(r.effort)) ||
        (r.serviceTier !== undefined && (!item.option.fast || !['priority', 'default'].includes(r.serviceTier)))
      )
        throw Object.assign(Error('当前模型不支持所选推理等级或快速模式'), { status: 422 })
      return { configId: item.id, model: item.option.model, effort: r.effort, serviceTier: r.serviceTier }
    },
  }
}
