const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawn,execFileSync}=require('node:child_process')
const {createInterface}=require('node:readline')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')

test('Windows desktop host accepts a folder only through its pipe and stops on EOF', {timeout:12000}, async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'bullbear-launch-'))
  const repository=path.join(data,'项目 A')
  fs.mkdirSync(repository)
  execFileSync('git',['init','--quiet'],{cwd:repository,windowsHide:true})
  const child=spawn(process.execPath,['build/host/windows.js'],{
    windowsHide:true,env:{...process.env,BULLBEAR_DATA:data,BULLBEAR_PUBLIC_URL:'',BULLBEAR_PORT:'0'}
  })
  const done=new Promise((resolve,reject)=>{
    child.once('exit',resolve)
    child.once('error',reject)
  })
  t.after(async()=>{
    if(child.exitCode===null)child.kill()
    await done
    await fs.promises.rm(data,{recursive:true,force:true,maxRetries:3})
  })
  const output=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const {value}=await output.next()
  const url=new URL(value)
  assert.equal(url.hostname,'127.0.0.1')
  const request=async (action,body={})=>{
    const res=await fetch(url.origin+'/api/'+action,{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+url.hash.slice(5)},
      body:JSON.stringify(body)})
    assert.equal(res.status,200)
    return res.json()
  }
  assert.equal((await request('state')).canBrowse,true)
  const adding=request('add-project',{dir:'ignored'})
  assert.equal((await output.next()).value,'pick project')
  child.stdin.write(Buffer.from(repository).toString('base64')+'\n')
  assert.ok((await adding).id)
  assert.equal((await request('state')).projects[0].name,'项目 A')
  const folder=path.join(data,'普通 文件夹')
  fs.mkdirSync(folder)
  const pick=request('add-project',{dir:repository})
  assert.equal((await output.next()).value,'pick project')
  child.stdin.write(Buffer.from(folder).toString('base64')+'\n')
  const {id}=await pick
  const {projects}=await request('state')
  assert.equal(projects[0].git,true)
  assert.deepEqual(projects[1],{name:'普通 文件夹',dir:fs.realpathSync.native(folder),git:false,id})
  const cancelFolder=request('add-project',{dir:folder})
  assert.equal((await output.next()).value,'pick project')
  child.stdin.write('\n')
  assert.equal((await cancelFolder).cancelled,true)
  assert.equal((await request('state')).projects.length,2)
  const cancel=request('add-account',{name:'test'})
  assert.equal((await output.next()).value,'pick account')
  child.stdin.write('\n')
  assert.equal((await cancel).cancelled,true)
  child.stdin.end()
  assert.equal(await done,0)
  await assert.rejects(fetch(url.origin))
})
