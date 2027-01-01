require('./isolated-homes.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {start}=require('../build/host/server.js')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')

test('Desktop accepts folders only from the native chooser and respects cancellation', {timeout:12000}, async t=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'bullbear-launch-'))
  const repository=path.join(data,'项目 A')
  fs.mkdirSync(repository)
  execFileSync('git',['init','--quiet'],{cwd:repository,windowsHide:true})
  const folder=path.join(data,'普通 文件夹')
  fs.mkdirSync(folder)
  const choices=[repository,folder,null,null]
  const requests=[]
  const server=await start({dir:path.join(data,'store'),chooseDirectory:async kind=>{
    requests.push(kind)
    return choices.shift()
  }})
  t.after(async()=>{
    server.close()
    await fs.promises.rm(data,{recursive:true,force:true,maxRetries:3})
  })
  const url=new URL(server.url)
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
  assert.ok((await adding).id)
  assert.equal((await request('state')).projects[0].name,'项目 A')
  const pick=request('add-project',{dir:repository})
  const {id}=await pick
  const {projects}=await request('state')
  assert.equal(projects[0].git,true)
  const {syncStatus,...plain}=projects[1]
  assert.ok(syncStatus===undefined||syncStatus==='scanning')
  assert.deepEqual(plain,{name:'普通 文件夹',dir:fs.realpathSync.native(folder),git:false,id})
  const cancelFolder=request('add-project',{dir:folder})
  assert.equal((await cancelFolder).cancelled,true)
  assert.equal((await request('state')).projects.length,2)
  const cancel=request('add-account',{name:'test'})
  assert.equal((await cancel).cancelled,true)
  assert.deepEqual(requests,['project','project','project','account'])
})
