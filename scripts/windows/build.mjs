import {join, resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {rcedit} from 'rcedit'

export async function launcher(dest,metadata) {
  const exe=join(dest,'linku.exe')
  const csc=join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  execFileSync(csc,['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/out:'+exe,
    '/win32manifest:'+resolve('scripts/windows/launcher.manifest'),'/win32icon:'+metadata.icon,
    '/r:System.Windows.Forms.dll','/r:System.Drawing.dll',resolve('scripts/windows/Launcher.cs')],{windowsHide:true,stdio:'inherit'})
  await rcedit(exe,metadata)
  const helper=join(dest,'runtime','linku.Unpack.exe')
  execFileSync(csc,['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/out:'+helper,
    '/r:System.IO.Compression.dll',resolve('scripts/windows/UnpackUpdate.cs')],{windowsHide:true,stdio:'inherit'})
  await rcedit(helper,{...metadata,'version-string':{...metadata['version-string'],
    FileDescription:'linku 更新解压',OriginalFilename:'linku.Unpack.exe'}})
}
