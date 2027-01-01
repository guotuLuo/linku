require('./isolated-homes.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const os=require('node:os')
const path=require('node:path')
const fs=require('node:fs')
const {start}=require('../build/host/server.js')
const {engines,extract,invocation,detect}=require('../build/host/agents.js')

async function fixture(t,run=async (_spec,name)=>'测试回显 '+name,extra={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-test-'))
  const options={dir,installed:Object.fromEntries(engines.map(x=>[x,true])),runner:run,...extra}
  let server=await start(options)
  t.after(()=>{server.close();fs.rmSync(dir,{recursive:true,force:true})})
  async function send(token,name,body={},extra={}){
    const r=await fetch(server.origin+'/api/'+name,{method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,...extra},body:JSON.stringify(body)})
    const result=await r.json()
    if(!r.ok)throw Error('HTTP '+r.status+' '+result.error)
    return result
  }
  const user=token=>(...args)=>send(token,...args)
  const own=(...args)=>send(server.url.split('#key=')[1],...args)
  async function pair(role,name){
    const {url}=await own('pair',{name,role})
    const code=url.split('#pair=')[1]
    const {token}=await send('','claim',{code})
    await assert.rejects(send('','claim',{code}),/401/)
    return user(token)
  }
  return {own,pair,send,restart:async change=>{
    server.close()
    if(change){
      const file=path.join(dir,'workspace.json')
      const data=JSON.parse(fs.readFileSync(file,'utf8'))
      change(data)
      fs.writeFileSync(file,JSON.stringify(data))
    }
    server=await start(options)
  }}
}
test('older workspaces preserve existing conversations and initialize missing collections',async t=>{
  const {own,restart}=await fixture(t)
  const legacy={id:'old',title:'旧会话',at:123,engine:'Codex',pairs:[{q:'问题',a:'原有回答',at:123,status:'done'}]}
  await restart(data=>{
    delete data.accounts
    delete data.projects
    data.threads=[legacy]
  })
  const state=await own('state')
  assert.deepEqual(state.threads,[legacy])
  assert.deepEqual(state.projects,[])
  assert.deepEqual(state.accounts,[])
  await restart()
  assert.deepEqual((await own('state')).threads,[legacy])
})
test('Windows panel width saves survive short file locks and roll back on persistent ones',{skip:process.platform!=='win32'},async t=>{
  const {own,restart}=await fixture(t)
  const rename=fs.renameSync
  let attempts=0,blockedAttempts=2
  const replace=t.mock.method(fs,'renameSync',(src,dest)=>{
    if(path.basename(dest)==='workspace.json' && ++attempts<=blockedAttempts)
      throw Object.assign(Error('file in use'),{code:'EPERM'})
    return rename(src,dest)
  })
  await own('preferences',{sidebarWidth:332})
  assert.equal(attempts,3)
  attempts=0
  blockedAttempts=Infinity
  await assert.rejects(own('preferences',{sidebarWidth:520}),/500/)
  assert.equal(attempts,4)
  replace.mock.restore()
  await restart()
  assert.equal((await own('state')).preferences.sidebarWidth,332)
})
test('personal preferences persist across launch and only the host can edit them',async t=>{
  const {own,pair,restart}=await fixture(t)
  const phone=await pair('mobile','My phone')
  const member=await pair('member','Test member')
  assert.equal((await phone('state')).remote.teamUI,false)
  await own('preferences',{engine:'DSH',theme:'dark',tokens:false,sidebarWidth:320})
  await own('preferences',{start:'chat',prompts:false,panelWidth:465})
  await assert.rejects(own('preferences',{illustrations:true}),/400/)
  for(const bad of [{sidebarWidth:199},{sidebarWidth:521},{panelWidth:1281},{panelWidth:301.5},{panelWidth:'360'}]){
    await assert.rejects(own('preferences',bad),/400/)
  }
  await assert.rejects(own('preferences',{theme:'light',teamUI:1}),/400/)
  await assert.rejects(own('preferences',{engine:'fake'}),/400/)
  await assert.rejects(own('preferences',{unexpected:true}),/400/)
  // Upgrading a workspace with the old illustration enabled preserves all other preferences.
  await restart(data=>{data.preferences.illustrations=true})
  const expected={engine:'DSH',theme:'dark',tokens:false,start:'chat',timestamps:true,prompts:false,teamUI:false,sidebarWidth:320,panelWidth:465}
  assert.deepEqual((await own('state')).preferences,expected)
  await own('preferences',{panelWidth:null})
  assert.deepEqual((await own('state')).preferences,{...expected,panelWidth:null})
  for(const other of [phone,member]){
    await assert.rejects(other('preferences',{teamUI:true}),/403/)
    assert.equal((await other('state')).preferences,undefined)
  }
  assert.equal((await own('state')).devices.length,2)
  await own('preferences',{teamUI:true})
  assert.equal((await phone('state')).remote.teamUI,true)
  assert.equal((await own('state')).devices.length,2)
})
test('untyped requests cannot select unknown engines or use non-string model settings',async t=>{
  const {own}=await fixture(t)
  for(const fields of [{engine:'unlisted'},{model:42},{configId:['default']},{effort:'fast'},
    {serviceTier:'low'},{engine:'OpenCode',serviceTier:'priority'},{engine:'DSH',serviceTier:'default'}]){
    await assert.rejects(own('private',{question:'fixture',engine:'Codex',...fields}),/422/)
  }
  await assert.rejects(own('pair',{name:'test',role:'host'}),/403/)
  assert.deepEqual((await own('state')).threads,[])
})
test('Codex profiles expose speed and effort independently and reject unsupported Fast requests',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-modes-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.writeFileSync(path.join(dir,'config.toml'),'model="example"\nmodel_reasoning_effort="max"\nservice_tier="priority"')
  fs.writeFileSync(path.join(dir,'models_cache.json'),JSON.stringify({models:[
    {slug:'example',service_tiers:[{id:'priority',name:'Fast'}],supported_reasoning_levels:[{effort:'low'},{effort:'max'}]},
    {slug:'legacy',additional_speed_tiers:['fast']},
    {slug:'standard',service_tiers:[],additional_speed_tiers:['fast']}
  ]}))
  const calls=[]
  const {own}=await fixture(t,async (_s,_n,_p,_signal,options)=>{calls.push(options);return 'ok'},{chooseDirectory:async()=>dir})
  const {id:configId}=await own('add-account',{name:'test profile'})
  const profile=(await own('catalog',{engine:'Codex'})).rows.find(row=>row.id===configId)
  assert.deepEqual(profile.models.map(m=>m.fast),[true,true,false])
  assert.deepEqual(profile.models[0].efforts,['low','max'])
  assert.equal(profile.configuredEffort,'max')
  assert.equal(profile.configuredTier,'priority')
  assert.equal(profile.home,undefined)
  const request={engine:'Codex',configId,question:'test'}
  const {id}=await own('private',request)
  await own('private',{...request,id,effort:'max',serviceTier:'default'})
  await own('private',{...request,id,effort:'low',serviceTier:'priority'})
  await assert.rejects(own('private',{...request,id,model:'standard',serviceTier:'priority'}),/422/)
  assert.deepEqual(calls.map(c=>[c.effort,c.config.serviceTier]),[['default',undefined],['max','default'],['low','priority']])
  const pairs=(await own('state')).threads[0].pairs
  assert.equal(pairs[0].configuredTier,'priority')
  assert.equal(pairs[1].serviceTier,'default')
  assert.equal(pairs[2].serviceTier,'priority')
})
test('owner, colleague, phone and support see only the intended data',async t=>{
  const {own,pair,send,restart}=await fixture(t)
  const support=await pair('support','客服 S')
  const other=await pair('support','客服 T')
  const member=await pair('member','员工 A')
  const phone=await pair('mobile','我的手机')
  await assert.rejects(send('','state'),/401/)
  await assert.rejects(own('state',{}, {origin:'https://unrelated.invalid'}),/403/)
  const first=await support('state')
  assert.deepEqual(first.agents.map(x=>x.id),['quotes'])
  assert.equal(first.agents[0].qa,undefined)
  assert.equal(first.tickets.length,0)
  await assert.rejects(support('ask',{agent:'options',question:'示例'}),/403/)
  await assert.rejects(member('pair',{role:'mobile',name:'mine'}),/403/)
  await assert.rejects(member('agent',{agent:'quotes'}),/403/)
  for(const actor of [support,member,phone])await assert.rejects(actor('private',{engine:'DSH',question:'测试'}),/403/)
  await own('private',{engine:'Codex',question:'仅本人可见'})
  assert.equal((await member('state')).threads.length,0)
  assert.equal((await phone('state')).threads.length,1)
  assert.equal((await support('state')).threads.length,0)
  const {id}=await support('ask',{agent:'quotes',question:'测试人工确认'})
  assert.equal((await other('state')).tickets.length,0)
  await assert.rejects(member('respond',{id,revision:1,reply:'hello'}),/403/)
  await own('draft',{id,revision:1,engine:'OpenCode'})
  const pending=(await phone('state')).tickets.find(t=>t.id===id)
  assert.equal(pending.draft,'测试回显 OpenCode')
  assert.equal((await support('state')).tickets[0].draft,undefined)
  await assert.rejects(phone('respond',{id,revision:1,reply:'too late'}),/409/)
  await phone('respond',{id,revision:2,reply:'最终版本'})
  assert.equal((await support('state')).tickets[0].reply,'最终版本')
  await assert.rejects(own('respond',{id,revision:2,reply:'重复发送'}),/409/)
  await restart()
  assert.equal((await support('state')).tickets[0].reply,'最终版本')
  const device=(await own('state')).devices.find(x=>x.role==='mobile')
  await own('revoke',{id:device.id})
  await assert.rejects(phone('state'),/401/)
})
test('automatic answers are exact, sharing scopes and restricted requests are independent',async t=>{
  let calls=0
  const {own,pair}=await fixture(t,async()=>{calls++;return '模拟模型'})
  const member=await pair('member','新成员')
  const cs=await pair('support','新客服')
  const sample={engine:'DSH',title:'测试助手',about:'测试使用',team:false,support:true,auto:true,qa:[['测试问题？','命中']]}
  await own('agent',sample)
  const agent=(await own('state')).agents.at(-1).id
  await assert.rejects(member('ask',{agent,question:'测试问题'}),/403/)
  await cs('ask',{agent,question:'测试问题'})
  assert.equal((await cs('state')).tickets[0].reply,'命中')
  assert.equal((await cs('ask',{agent,question:'测试问题和其他问题'})).status,'pending')
  assert.equal((await cs('ask',{agent,question:'查一下今天的委托记录'})).status,'blocked')
  assert.doesNotMatch(JSON.stringify(await own('state')),/查一下今天的委托记录/)
  await own('agent',{...sample,agent,revision:1,team:true,support:false})
  await assert.rejects(cs('ask',{agent,question:'测试问题'}),/403/)
  assert.equal((await member('ask',{agent,question:'测试问题'})).status,'answered')
  assert.equal(calls,0)
  await own('clear-samples')
  assert.equal((await own('state')).agents.length,1)
})
test('department directory survives example cleanup, expired employee access pauses sharing',async t=>{
  const {own,pair,restart}=await fixture(t)
  const employee=await pair('member','同事 A')
  const visitor=await pair('support','客服 B')
  const shared={category:'dept',engine:'DSH',title:'部门工单',about:'工单模板',team:true,support:true,auto:false,qa:[['模板','示例内容']]}
  await own('clear-samples')
  await assert.rejects(employee('agent',shared),/403/)
  await own('agent',shared)
  const [dept]=(await employee('state')).agents
  assert.equal(dept.category,'dept')
  assert.equal(dept.edit,false)
  const {id}=await employee('ask',{agent:dept.id,question:'另一个问题'})
  assert.equal((await own('state')).tickets.find(t=>t.id===id).inbox,true)
  await own('respond',{id,revision:1,reply:'负责人回复'})
  assert.equal((await employee('state')).tickets[0].reply,'负责人回复')
  await employee('agent',{...shared,category:'own',title:'我的助手'})
  const previous=(await visitor('state')).agents
  assert.equal(previous.length,2)
  await restart(data=>{data.devices.find(d=>d.role==='member').expires=Date.now()-1})
  assert.deepEqual((await visitor('state')).agents.map(a=>a.id),[dept.id])
  await assert.rejects(visitor('ask',{agent:previous[1].id,question:'模板'}),/403/)
  await assert.rejects(employee('state'),/401/)
})
test('private threads, cancellation, CLI format and standard output',async t=>{
  let latest
  const {own}=await fixture(t,(_spec,engine,input,signal)=>{
    latest=input
    if(input.endsWith('stop'))return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('已停止')),{once:true}))
    return Promise.resolve(engine+' ok')
  })
  for(const engine of engines){
    const {id}=await own('private',{engine,question:'第一条'})
    await own('private',{id,engine,question:'stop'})
    assert.match(latest,/第一条/)
    await own('stop',{id})
    const thread=(await own('state')).threads.find(x=>x.id===id)
    assert.equal(thread.pairs[1].status,'error')
    await own('remove-thread',{id})
    assert.equal((await own('state')).threads.length,0)
  }
  assert.equal(extract('OpenCode','{"type":"text","part":{"text":"ok"}}\n'), 'ok')
  assert.ok(invocation('DSH').includes('read-only'))
  assert.ok(invocation('Codex','foo').includes('read-only'))
  assert.deepEqual(Object.keys(detect()),engines)
})
test('native Codex bindings are host-only, survive restart and skip isolated turns and team drafts',async t=>{
  const calls=[]
  const stored={id:'codex-native-test',storage:'native',scope:'test-profile'}
  const {own,pair,restart}=await fixture(t,async(_spec,engine,input,_signal,options)=>{
    const {session}=options
    calls.push({input,existing:session?.existing,enabled:!!session})
    if(session&&!session.existing)session.bind(stored)
    return '本机回复'
  })
  const support=await pair('support','客服')
  const member=await pair('member','同事')
  const phone=await pair('mobile','手机')
  const ask={engine:'Codex',codexSession:{id:'untrusted'},threadId:'untrusted'}
  const {id}=await own('private',{...ask,question:'单轮',context:false})
  assert.equal(calls.at(-1).enabled,false)
  await own('private',{...ask,id,question:'第一条'})
  assert.deepEqual(calls.at(-1),{input:'第一条',existing:undefined,enabled:true})
  await restart()
  assert.deepEqual((await own('state')).threads[0].codexSession,stored)
  await own('private',{...ask,id,question:'临时',context:false})
  assert.equal(calls.at(-1).enabled,false)
  assert.doesNotMatch(calls.at(-1).input,/第一条/)
  await own('private',{...ask,id,question:'追问'})
  assert.deepEqual(calls.at(-1),{input:'追问',existing:stored,enabled:true})
  for(const view of [phone,support,member]){
    assert.doesNotMatch(JSON.stringify(await view('state')),/codex-native-test|test-profile|codexSession/)
  }
  const ticket=await support('ask',{agent:'quotes',question:'测试人工确认'})
  await own('draft',{id:ticket.id,revision:1,engine:'Codex'})
  assert.equal(calls.at(-1).enabled,false)
  assert.doesNotMatch(calls.at(-1).input,/临时|第一条|追问|codex-native-test/)
})
test('retry is private, reuses the failed question once, and exposes live status to the desktop',async t=>{
  let attempts=0,resolve,question
  const {own,pair}=await fixture(t,(_spec,_name,text,signal,options)=>{
    attempts++
    if(attempts===1)return Promise.reject(Error('已停止'))
    question=text
    options.progress({phase:'retry',attempt:1,network:'windows'})
    return new Promise(done=>{resolve=done})
  })
  const cs=await pair('support','测试')
  const {id}=await own('private',{question:'你是谁',engine:'Codex'})
  const old=(await own('state')).threads[0].pairs[0]
  const request={id,engine:'Codex',retry:true,previousAt:old.at,question:'另一个问题'}
  await assert.rejects(own('private',{...request,previousAt:-1}),/409/)
  await assert.rejects(cs('private',request),/403/)
  await own('private',request)
  assert.match(question,/你是谁$/)
  assert.equal((await own('state')).activity[id].phase,'retry')
  assert.deepEqual((await cs('state')).activity,{})
  await assert.rejects(own('private',request),/409/)
  resolve('回复')
  const record=await own('state')
  assert.equal(record.threads[0].pairs.length,1)
  assert.equal(record.threads[0].pairs[0].a,'回复')
  assert.equal(record.running.length,0)
  assert.equal(attempts,2)
})
test('project home follows the last selected local folder, including empty projects and old workspaces',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-home-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  let pick
  const {own,pair,restart}=await fixture(t,undefined,{chooseDirectory:async()=>pick})
  assert.equal((await own('state')).lastProjectId,undefined)
  async function add(name){
    pick=path.join(dir,name)
    fs.mkdirSync(pick)
    return (await own('add-project')).id
  }
  const a=await add('项目 A')
  await own('private',{engine:'Codex',projectId:a,question:'项目问题'})
  const b=await add('项目 B')
  await own('private',{engine:'Codex',question:'普通问题'})
  await restart()
  assert.equal((await own('state')).lastProjectId,b)
  await restart(data=>{delete data.lastProjectId})
  assert.equal((await own('state')).lastProjectId,a)
  await own('select-project',{projectId:b})
  await assert.rejects(own('select-project',{projectId:'missing'}),/422/)
  await restart()
  assert.equal((await own('state')).lastProjectId,b)
  assert.equal((await own('state')).threads.length,2)
  pick=path.join(dir,'项目 A')
  await own('add-project')
  assert.equal((await own('state')).lastProjectId,a)
  for(const role of ['mobile','member','support']){
    const other=await pair(role,'test')
    assert.equal((await other('state')).lastProjectId,undefined)
    await assert.rejects(other('select-project',{projectId:b}),/403/)
  }
  assert.equal((await own('state')).lastProjectId,a)
})

test('local folders stay scoped to the selected directory and retain history after restart',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-folder-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  const folder=path.join(dir,'资料 A')
  const file=path.join(dir,'outside.txt')
  fs.mkdirSync(folder)
  fs.writeFileSync(file,'outside')
  let pick=folder,observed
  const {own,pair,restart}=await fixture(t,async(_spec,_name,_prompt,_signal,options)=>{
    observed=options
    return '测试'
  },{chooseDirectory:async()=>pick})
  const {id:projectId}=await own('add-project',{dir})
  assert.equal((await own('add-project')).id,projectId)
  const [{syncStatus,...added},...rest]=(await own('state')).projects
  assert.ok(syncStatus===undefined||syncStatus==='scanning')
  assert.deepEqual([added,...rest],[{id:projectId,name:'资料 A',dir:fs.realpathSync.native(folder),git:false}])
  assert.equal(fs.existsSync(path.join(folder,'.git')),false)
  pick=file
  await assert.rejects(own('add-project'),/422/)
  pick=path.parse(dir).root
  await assert.rejects(own('add-project'),/422/)
  pick=null
  assert.deepEqual(await own('add-project'),{cancelled:true})
  require('node:child_process').execFileSync('git',['init','--quiet'],{cwd:dir,windowsHide:true})
  pick=folder
  assert.equal((await own('add-project')).id,projectId)
  await assert.rejects(own('changes',{projectId}),/422.*Git/)
  const {id}=await own('private',{engine:'Codex',projectId,question:'你是谁'})
  assert.equal(observed.project.dir,fs.realpathSync.native(folder))
  assert.equal(observed.write,false)
  await own('update-thread',{id,pinned:true,archived:true})
  await restart()
  const state=await own('state')
  assert.equal(state.threads.length,1)
  assert.equal(state.threads[0].title,'你是谁')
  assert.equal(state.threads[0].archived,true)
  assert.equal(state.threads[0].pinned,true)
  assert.equal(state.threads[0].projectId,projectId)
  await own('private',{id,engine:'Codex',question:'继续'})
  assert.equal(observed.project.dir,fs.realpathSync.native(folder))
  const after=(await own('state')).threads
  assert.equal(after.length,1)
  assert.equal(after[0].pairs.length,2)
  assert.equal(after[0].title,'你是谁')
  assert.ok(!after[0].archived)
  for(const role of ['mobile','member','support']){
    const other=await pair(role,'test')
    const snapshot=await other('state')
    assert.equal(snapshot.canBrowse,false)
    assert.deepEqual(snapshot.projects,[])
    assert.deepEqual(snapshot.threads,[])
    await assert.rejects(other('update-thread',{id,archived:true}),/403/)
  }
  fs.rmdirSync(folder)
  await assert.rejects(own('private',{id,engine:'Codex',question:'已移走的文件夹'}),/422/)
})
test('coding in each engine needs the host, a fixed workspace and fresh write confirmation',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bb-code-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const folder=path.join(root,'代码')
  fs.mkdirSync(folder)
  const seen=[]
  const {own,pair}=await fixture(t,async(_spec,engine,_prompt,_signal,opts)=>{
    seen.push({engine,write:opts.write,dir:opts.project.dir})
    return 'ok'
  },{chooseDirectory:async()=>folder})
  const {id:projectId}=await own('add-project')
  const body={projectId,write:true,question:'修改示例'}
  for (const engine of engines){
    const job={...body,engine}
    await assert.rejects(own('private',job),/403/)
    await assert.rejects(own('private',{...job,projectId:undefined,confirmWrite:projectId}),/403/)
    await assert.rejects(own('private',{...job,confirmWrite:'another'}),/403/)
    const {id}=await own('private',{...job,confirmWrite:projectId})
    await assert.rejects(own('private',{...job,id}),/403/)
    await assert.rejects(own('private',{...job,id,projectId:'other',confirmWrite:projectId}),/409/)
    await own('private',{id,engine,question:'分析'})
    const args=(options)=>invocation(engine,'out','default',options)
    const mode=engine==='OpenCode'?'build':'workspace-write'
    assert.ok(args({write:true,project:{dir:folder}}).includes(mode))
    assert.ok(!args({write:true}).includes(mode))
    assert.ok(!args({project:{dir:folder}}).includes(mode))
  }
  assert.deepEqual(seen,engines.flatMap(engine=>[true,false].map(write=>({engine,write,dir:fs.realpathSync.native(folder)}))))
  for (const role of ['mobile','member','support']){
    const other=await pair(role,'test')
    await assert.rejects(other('private',{...body,engine:'OpenCode',confirmWrite:projectId}),/403/)
    await assert.rejects(other('project-files',{projectId,relative:''}),/403/)
  }
})
test('project explorer previews only plain files below a chosen root and never writes to the project',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bb-files-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const folder=path.join(root,'app')
  fs.mkdirSync(path.join(folder,'src'),{recursive:true})
  fs.mkdirSync(path.join(folder,'.git'))
  fs.writeFileSync(path.join(root,'outside.txt'),'private')
  fs.writeFileSync(path.join(folder,'.env.local'),'sensitive')
  fs.writeFileSync(path.join(folder,'src','a.ts'),'export const a = 1\n// password=MASK_THIS\n')
  fs.writeFileSync(path.join(folder,'src','file.bin'),Buffer.from([0,1]))
  fs.symlinkSync(root,path.join(folder,'link'),process.platform==='win32'?'junction':'dir')
  const {own}=await fixture(t,undefined,{chooseDirectory:async()=>folder})
  const {id:projectId}=await own('add-project')
  const list=relative=>own('project-files',{projectId,relative})
  assert.deepEqual((await list('')).entries,[{name:'src',folder:true}])
  assert.equal((await list('src')).entries.length,2)
  const file=await list('src/a.ts')
  assert.match(file.text,/export const a/)
  assert.doesNotMatch(file.text,/MASK_THIS/)
  for (const name of ['../outside.txt','..\\outside.txt','link/outside.txt','.env.local','.git','src/a.ts:stream','src/file.bin',root,123])
    await assert.rejects(list(name),/422/)
  assert.match(fs.readFileSync(path.join(folder,'src','a.ts'),'utf8'),/MASK_THIS/)
})
test('Codex project tools list and read only eligible, bounded files inside the selected folder',async t=>{
  const {readProjectTool}=require('../build/host/codex-files.js')
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'bb-reader-')))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:5}))
  const dir=path.join(temp,'中文 项目')
  fs.mkdirSync(path.join(dir,'src'),{recursive:true})
  fs.mkdirSync(path.join(dir,'.codex'))
  fs.writeFileSync(path.join(dir,'.env'),'DO_NOT_RETURN')
  fs.writeFileSync(path.join(dir,'.codex','config.toml'),'DO_NOT_RETURN')
  fs.writeFileSync(path.join(dir,'src','文件.txt'),'password=DO_NOT_RETURN\n'+'a'.repeat(17000))
  fs.writeFileSync(path.join(dir,'src','file.bin'),Buffer.from([0,1]))
  fs.writeFileSync(path.join(temp,'outside'),'DO_NOT_RETURN')
  fs.symlinkSync(temp,path.join(dir,'linked'),process.platform==='win32'?'junction':'dir')
  fs.linkSync(path.join(temp,'outside'),path.join(dir,'src','link.txt'))
  const updates=[]
  const run=(name,relative,offset)=>readProjectTool(dir,name,{path:relative,offset},'test',e=>updates.push(e.tool))
  const list=async relative=>run('list_project_files',relative)
  const read=async (relative,offset)=>run('read_project_file',relative,offset)
  const parsed=r=>{ assert.equal(r.success,true);return JSON.parse(r.contentItems[0].text) }
  assert.deepEqual(parsed(await list('.')).entries,['src/'])
  assert.equal((await list('src/文件.txt')).success,false)
  const first=parsed(await read('src\\文件.txt'))
  assert.equal(first.text.length,16000)
  assert.equal(first.nextOffset,16000)
  assert.match(first.text,/password=\*\*\*/)
  assert.doesNotMatch(first.text,/DO_NOT_RETURN/)
  assert.equal(parsed(await read('src/文件.txt',first.nextOffset)).nextOffset,null)
  assert.equal(updates.at(-1).status,'done')
  for(const name of ['../outside','..\\outside','linked/outside','src/link.txt','src/file.bin',
    'src','src/文件.txt:stream','.env','.codex/config.toml',path.join(temp,'outside'),'/outside',null]){
    const reply=await read(name)
    assert.equal(reply.success,false)
    assert.doesNotMatch(JSON.stringify(reply),/DO_NOT_RETURN/)
  }
  assert.equal((await run('write','src/文件.txt')).success,false)
  assert.equal((await read('src/文件.txt',-1)).success,false)
  assert.doesNotMatch(JSON.stringify(updates),/DO_NOT_RETURN|password|aaaaa/)
  assert.match(fs.readFileSync(path.join(dir,'src','文件.txt'),'utf8'),/DO_NOT_RETURN/)
})
test('profiles, repositories, app server approvals and change previews stay on the host',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bb-project-'))
  const repo=path.join(dir,'test-git'),home=path.join(dir,'account')
  fs.mkdirSync(home);fs.mkdirSync(repo)
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  require('node:child_process').execFileSync('git',['init','--quiet'],{cwd:repo,windowsHide:true})
  fs.writeFileSync(path.join(repo,'local.txt'),'hello test')
  fs.writeFileSync(path.join(repo,'.env'),'NO_EXPOSE_TEST')
  fs.writeFileSync(path.join(home,'config.toml'),'model="original"\n[model_providers.company]\nexperimental_bearer_token="NO_EXPOSE_TEST"')
  let seen
  const {own,pair}=await fixture(t,async(_spec,_name,_prompt,_signal,options)=>{
    seen=options
    const result=await options.approve({kind:'file',detail:'local.txt diff contents'})
    return result?'approved':'declined'
  },{chooseDirectory:async type=>type==='account'?home:repo})
  const {id:projectId}=await own('add-project')
  const {id:account}=await own('add-account',{name:'work'})
  const catalog=await own('catalog',{engine:'Codex'})
  const configId=account+':provider:company'
  assert.ok(catalog.rows.some(r=>r.id===configId))
  assert.doesNotMatch(JSON.stringify(catalog),/NO_EXPOSE_TEST/)
  const b={engine:'Codex',configId,model:'demo-v2',projectId,question:'private project',write:true,confirmWrite:projectId}
  await assert.rejects(own('private',{...b,confirmWrite:undefined}),/403/)
  await assert.rejects(own('private',{...b,projectId:'unknown'}),/422/)
  await assert.rejects(own('private',{...b,configId:'unsaved'}),/422/)
  await assert.rejects(own('private',{...b,model:'--flag'}),/422/)
  const {id}=await own('private',b)
  const {requestId}= (await own('state')).activity[id].approval
  await assert.rejects(own('update-thread',{id,archived:true}),/409/)
  assert.equal(seen.config.home,fs.realpathSync(home))
  assert.equal(seen.config.provider,'company')
  assert.equal(seen.config.model,'demo-v2')
  const reply={id,requestId,allow:true}
  for(const role of ['support','member','mobile']){
    const other=await pair(role,'test')
    const state=await other('state')
    assert.deepEqual(state.projects,[])
    assert.deepEqual(state.threads,[])
    assert.deepEqual(state.accounts,[])
    assert.doesNotMatch(JSON.stringify(state),/NO_EXPOSE_TEST|local.txt|demo-v2|diff contents/)
    for(const route of ['approve-tool','changes','add-account','add-project','subscription','catalog','update-thread'])
      await assert.rejects(other(route,{...reply,projectId,engine:'Codex'}),/403/)
  }
  await assert.rejects(own('approve-tool',{...reply,requestId:'stale'}),/409/)
  await own('approve-tool',{...reply,allow:false})
  await assert.rejects(own('approve-tool',reply),/409/)
  assert.equal((await own('state')).threads[0].pairs[0].a,'declined')
  await assert.rejects(own('private',{...b,id,configId:'default'}),/409/)
  const changes=await own('changes',{projectId})
  assert.doesNotMatch(JSON.stringify(changes),/NO_EXPOSE_TEST/)
  assert.ok(changes.files.find(f=>f.name==='local.txt').lines.includes('+hello test'))
})
