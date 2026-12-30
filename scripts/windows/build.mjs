import fs from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {rcedit} from 'rcedit'

const version='1.0.4443.33'
const sha256='a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b'
const cache=resolve('tmp/desktop-sdk')
const sdk=join(cache,'Microsoft.Web.WebView2.'+version+'.zip')
const run=(exe,args)=>execFileSync(exe,args,{windowsHide:true,stdio:'inherit'})

export async function launcher(dest,metadata) {
  await fs.mkdir(cache,{recursive:true})
  const check=async()=>createHash('sha256').update(await fs.readFile(sdk)).digest('hex')===sha256
  if(!await check().catch(()=>false)){
    const url='https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'+version+'/microsoft.web.webview2.'+version+'.nupkg'
    run('curl.exe',['--proto','=https','--proto-redir','=https','--retry','2','--max-time','300','-fsSL',url,'-o',sdk])
    if(!await check())throw Error('Unexpected WebView2 SDK checksum')
  }
  const dlls=['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']
  const files=[...dlls.map(name=>'lib/net462/'+name),'runtimes/win-x64/native/WebView2Loader.dll','LICENSE.txt']
  run('tar.exe',['-xf',sdk,'-C',cache,...files])
  for(const file of files)await fs.copyFile(join(cache,file),
    join(dest,file==='LICENSE.txt'?'LICENSE-WebView2.txt':file.split('/').pop()))

  const exe=join(dest,'BullBear.exe')
  const csc=join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  run(csc,['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/out:'+exe,
    '/win32manifest:'+resolve('scripts/windows/launcher.manifest'),'/win32icon:'+metadata.icon,
    '/r:System.Windows.Forms.dll','/r:System.Drawing.dll',...dlls.map(file=>'/r:'+join(dest,file)),
    resolve('scripts/windows/Launcher.cs'),resolve('scripts/windows/Workbench.cs'),
    resolve('scripts/windows/WindowFrame.cs'),resolve('scripts/windows/FolderPicker.cs')])
  await rcedit(exe,metadata)
}
