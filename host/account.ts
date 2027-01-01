import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Workspace } from './types'
import type { Vault } from './phone'
import { CloudAccount, type DesktopAccount } from './cloud-account'
import type { DirectoryAccess } from './phone-directory'
import {
  openProfile,
  portableProfile,
  profileError,
  profileLimit,
  restoreProfile,
  sealProfile,
  type PortableProfile,
} from './portable-profile'
import type { AccountRequest, AccountStatus } from '../shared/account'

export function personalAccount(options: {
  dir: string
  vault?: Vault
  desktop?: DesktopAccount
  workspace: () => Workspace
  save: () => void
}) {
  const { dir, vault, desktop, workspace, save } = options
  const cloud = desktop && vault ? new CloudAccount(dir, vault, desktop) : undefined
  let staged: { ticket: string; profile: PortableProfile; previous: string } | undefined
  let timer: NodeJS.Timeout | undefined
  let busy = false
  let closed = false
  function discard() {
    clearTimeout(timer)
    staged = undefined
  }
  const status = (): AccountStatus => ({ local: !!desktop, cloud: !!cloud, ...cloud?.status() })
  const current = () => {
    const { name, preferences, snippets } = workspace()
    return JSON.stringify([name, preferences, snippets])
  }
  async function execute(action: AccountRequest): Promise<AccountStatus> {
    if (action.op === 'state') return status()
    if (action.op === 'cancel') {
      cloud?.cancel()
      return status()
    }
    if (!desktop || closed) profileError('请在个人桌面版中操作')
    if (action.op === 'apply') {
      const pending = staged
      if (!pending || pending.ticket !== action.ticket) profileError('预览已失效，请重新打开备份')
      discard()
      if (current() !== pending.previous) profileError('本机设置有变化，请重新预览')
      restoreProfile(workspace(), pending.profile, action.snippets === true)
      save()
      return { ...status(), message: '已应用个人设置' }
    }
    discard()
    if (action.op === 'discard') return status()
    if (action.op === 'export' || action.op === 'upload') {
      const sealed = await sealProfile(
        portableProfile(workspace(), action.snippets === true),
        action.passphrase
      )
      if (closed) profileError('工作台已关闭')
      if (action.op === 'export') {
        const target = await desktop.choose(true)
        if (!target) return status()
        if (!target.toLowerCase().endsWith('.linku')) profileError('请使用 .linku 扩展名')
        // Never replace an existing backup or a symlink chosen by mistake.
        try {
          await fs.promises.writeFile(target, sealed, { flag: 'wx', mode: 0o600, flush: true })
        } catch (e) {
          profileError(
            (e as NodeJS.ErrnoException).code === 'EEXIST' ? '文件已存在，请另选名称' : '未能写入设置文件'
          )
        }
        return { ...status(), message: '已导出加密备份' }
      }
      if (!cloud) profileError('此设备未启用账号服务')
      const { remote } = await cloud.snapshot('upload', action.revision, sealed)
      return { ...status(), remote, message: '已上传加密设置' }
    }
    if (action.op === 'import' || action.op === 'download') {
      let text: string
      if (action.op === 'import') {
        const file = await desktop.choose(false)
        if (!file) return status()
        const info = await fs.promises.lstat(file)
        if (!file.toLowerCase().endsWith('.linku') || !info.isFile() || info.size > profileLimit)
          profileError('请选择有效的 .linku 设置文件')
        text = await fs.promises.readFile(file, 'utf8')
      } else {
        if (!cloud) profileError('此设备未启用账号服务')
        text = (await cloud.snapshot('download', action.revision)).sealed!
      }
      const profile = await openProfile(text, action.passphrase)
      if (closed) profileError('工作台已关闭')
      const ticket = randomUUID()
      staged = { ticket, profile, previous: current() }
      timer = setTimeout(discard, 180000)
      timer.unref()
      return {
        ...status(),
        preview: {
          ticket,
          name: profile.name,
          at: profile.at,
          prefs: profile.prefs,
          snippets: profile.snippets?.length,
        },
      }
    }
    if (!cloud) profileError('本机系统密钥库不可用')
    switch (action.op) {
      case 'phone-service':
        return { ...status(), phoneService: cloud.phoneService() }
      case 'connect':
        await cloud.connect(action.origin, action.key)
        return status()
      case 'login':
        await cloud.signIn(action.provider)
        return { ...status(), message: '登录成功' }
      case 'logout':
      case 'forget': {
        const message = await cloud.logout(action.op === 'forget')
        return { ...status(), message }
      }
      case 'check':
        return { ...status(), remote: (await cloud.snapshot('check')).remote }
      case 'remove':
        await cloud.snapshot('remove', action.revision)
        return { ...status(), remote: null, message: '已移除云端备份' }
      default:
        return profileError('不支持的账号操作')
    }
  }
  const directory: DirectoryAccess = {
    binding: () => cloud?.phoneIdentity()?.binding,
    async exchange(op, listing, signal) {
      if (!cloud || closed) profileError('账号服务未连接')
      if (op === 'remove') return cloud.directory(op, listing, signal)
      if (busy) profileError('请等待当前账号操作完成')
      busy = true
      try {
        return await cloud.directory(op, listing, signal)
      } finally {
        busy = false
      }
    },
  }
  return {
    directory,
    phoneIdentity: () => cloud?.phoneIdentity(),
    cancelPhone: (id: string) => cloud?.cancelPhone(id),
    async phoneLogin(device: string, ticket?: string, code?: string) {
      if (!cloud || closed || !cloud.phoneIdentity()) profileError('请先在电脑登录')
      if (busy) profileError('请等待当前账号操作完成')
      busy = true
      try {
        if (ticket === undefined) return { login: await cloud.beginPhone(device) }
        return { owner: await cloud.confirmPhone(device, ticket, code) }
      } finally {
        busy = false
      }
    },
    async run(action: AccountRequest) {
      const lock = action.op !== 'state' && action.op !== 'cancel'
      if (lock && busy) profileError('请等待当前操作完成')
      if (lock) busy = true
      try {
        return await execute(action)
      } catch (e) {
        if (e instanceof Error && 'status' in e && e.status === 422) throw e
        return profileError('操作未完成，请检查文件、账号服务和网络')
      } finally {
        if (lock) busy = false
      }
    },
    close() {
      closed = true
      cloud?.cancel()
      discard()
    },
  }
}
