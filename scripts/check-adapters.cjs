'use strict'
// Exercise the installed CLI transports against a loopback fixture, using disposable profiles.
const {detect,run}=require('../build/host/agents.js')
const fs=require('node:fs')
const os=require('node:os')
const http=require('node:http')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'bb-adapters-'))
const installed=detect()
const expected='BullBear loopback OK'
const requests=[]
const sentModels=[]
const codexParams=[]
const longInput='BullBear file fixture\n'+'def evaluate(order) { return order.status } // 模拟\n'.repeat(240)+'最后一行 9X'
let receivedLongInput=false,receivedOpenContext=false,importCheck=''
let editFixture=false
let fileTask=null
const fixtureImage='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../build/host/web/icon-32.png')).toString('base64')
let receivedImage=false,steer,steered=false,receivedSteer=false
const server=http.createServer(async(req,res)=>{
  const chunks=[]
  for await(const c of req)chunks.push(c)
  let body
  try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{}
  if(body?.model?.startsWith('desktop-') && req.headers.authorization!=='Bearer disposable-key'){
    res.writeHead(401);res.end();return
  }
  if(body?.model)sentModels.push(body.model)
  const wire=JSON.stringify(body||{})
  if(wire.includes(JSON.stringify(longInput).slice(1,-1)))receivedLongInput=true
  if(wire.includes('data:image/'))receivedImage=true
  if(wire.includes('linku-native-continue') && wire.includes('native-only-before-import') && wire.includes(expected))importCheck='ok'
  if(wire.includes('follow-up fixture'))receivedSteer=true
  if(wire.includes('open-session-second')&&body?.messages?.some(m=>m.role==='assistant'&&JSON.stringify(m.content).includes(expected)))receivedOpenContext=true
  if(steer&&req.url.includes('/responses')){
    const fn=steer;steer=null
    await new Promise(r=>setTimeout(r,150))
    try{await fn('follow-up fixture');steered=true}catch(e){console.error('Steer failed:',e.message)}
  }
  if(req.url.includes('/responses'))codexParams.push({tier:body?.service_tier,effort:body?.reasoning?.effort})
  requests.push(req.url)
  if(req.url.endsWith('/models')){
    res.setHeader('content-type','application/json')
    res.end(JSON.stringify({data:[{id:'fixture'}]}))
    return
  }
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'})
  const emit=(x,type)=>res.write((type?'event: '+type+'\n':'')+'data: '+JSON.stringify(x)+'\n\n')
  if(req.url.includes('/responses')){
    let item={type:'message',id:'msg_1234',role:'assistant',content:[{type:'output_text',text:expected,annotations:[]}],status:'completed'}
    if(editFixture){
      editFixture=false
      const patch='*** Begin Patch\n*** Update File: fixture.txt\n@@\n-Before\n+BullBear\n*** End Patch\n'
      const tool=body?.tools?.find(t=>t.name==='apply_patch')
      item=!tool&&body?.tools?.some(t=>t.name==='exec_command')?
        {type:'function_call',id:'fc_1',call_id:'call_1',name:'exec_command',arguments:JSON.stringify({
          cmd:process.platform==='win32'?"Set-Content -LiteralPath 'fixture.txt' -Value 'BullBear' -Encoding Ascii":"printf BullBear > fixture.txt"
        }),status:'completed'}:
        tool?.type==='function'?{type:'function_call',id:'fc_1',call_id:'call_1',name:'apply_patch',arguments:JSON.stringify({input:patch}),status:'completed'}:
        {type:'custom_tool_call',id:'ctc_1',call_id:'call_1',name:'apply_patch',input:patch,status:'completed'}
    }
    const response={id:'resp_1234',model:'fixture',object:'response',status:'in_progress',output:[],created_at:Math.floor(Date.now()/1000)}
    const send=(type,fields)=>emit({type,...fields},type)
    send('response.created',{response})
    send('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',content:[]}})
    if(item.type==='message')send('response.output_text.delta',{item_id:item.id,content_index:0,output_index:0,delta:expected})
    send('response.output_item.done',{output_index:0,item})
    send('response.completed',{response:{...response,status:'completed',output:[item],usage:{input_tokens:2,output_tokens:5,total_tokens:7}}})
  }else{
    const data={id:'chatcmpl_test',object:'chat.completion.chunk',model:'fixture',created:Math.floor(Date.now()/1000)}
    const next=fileTask?.steps[0]
    if(next && body?.tools?.some(t=>t.function?.name===next)){
      fileTask.steps.shift()
      const open=fileTask.name==='OpenCode'
      const args=open?{filePath:fileTask.file}:{file_path:'fixture.ts'}
      if(next==='edit')Object.assign(args,open?{oldString:'false',newString:'true'}:{old_string:'false',new_string:'true'})
      const call={id:'call_'+next,type:'function',index:0,function:{name:next,arguments:JSON.stringify(args)}}
      emit({...data,choices:[{index:0,delta:{role:'assistant',content:null,tool_calls:[call]},finish_reason:null}]})
      emit({...data,choices:[{index:0,delta:{},finish_reason:'tool_calls'}]})
      res.end('data: [DONE]\n\n')
      return
    }
    emit({...data,choices:[{index:0,delta:{role:'assistant',content:expected},finish_reason:null}]})
    emit({...data,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:5,total_tokens:7}})
    res.write('data: [DONE]\n\n')
  }
  res.end()
})
async function nativeProjects(installed,temp) {
  const assert=require('node:assert/strict')
  const {run}=require('../build/host/agents.js')
  const {readHistory}=require('../build/host/history.js')
  const {sessionScope}=require('../build/host/codex-runtime.js')
  const {start}=require('../build/host/server.js')
  const store=temp('workbench')
  const selected=fs.realpathSync.native(temp('梯子搭建'))
  const other=fs.realpathSync.native(temp('另一个/梯子搭建'))
  let choice=selected,srv
  const boot=async()=>{srv=await start({dir:store,installed,chooseDirectory:async()=>choice})}
  async function own(action,body={}){
    const response=await fetch(srv.origin+'/api/'+action,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+srv.url.split('#key=')[1]},body:JSON.stringify(body)})
    const data=await response.json()
    if(!response.ok)throw Error(action+': '+data.error)
    return data
  }
  const get=async id=>(await own('state')).threads.find(t=>t.id===id)
  const ask=async (engine,projectId,question,extra={})=>{
    const {id}=await own('private',{engine,projectId,question,...extra})
    for(let i=0;i<320;i++){
      const t=await get(id)
      const pair=t.pairs.at(-1)
      if(pair.status==='error')throw Error(engine+' '+pair.a)
      if(pair.status==='done'){assert.equal(pair.a,expected);return t}
      await new Promise(resolve=>setTimeout(resolve,80))
    }
    throw Error(engine+' session test timed out')
  }
  await boot()
  try{
    const {id:projectId}=await own('add-project')
    choice=other
    const {id:second}=await own('add-project')
    assert.notEqual(projectId,second)
    for(const engine of ['Codex','DSH']){
      const key=engine==='Codex'?'codexSession':'dshSession'
      const a=await ask(engine,projectId,'第一个问题')
      const b=await ask(engine,projectId,'第二个问题')
      const c=await ask(engine,second,'同名项目')
      for(const t of [a,b,c])assert.equal(t[key]?.storage,'native')
      assert.notEqual(a[key].id,b[key].id)
      if(engine==='Codex'){
        assert.ok(a[key].projectId)
        assert.equal(a[key].projectId,b[key].projectId)
        assert.notEqual(a[key].projectId,c[key].projectId)
      }
      srv.close()
      await boot()
      const again=await ask(engine,projectId,'下一轮',{id:a.id})
      assert.equal(again[key].id,a[key].id)
      const history=readHistory(engine,selected)
      console.log(engine,'native project records',history.rows.map(r=>[r.title,r.count]))
      assert.equal(history.rows.length,2)
      const first=history.rows.find(r=>r.title.includes('第一个问题'))
      assert.ok(first)
      const {pairs}=readHistory(engine,selected,first.key)
      assert.deepEqual(pairs.map(p=>p.q),['第一个问题','下一轮'])
      assert.ok(pairs.every(p=>p.a===expected))
      assert.equal(readHistory(engine,other).rows.length,1)
      console.log(engine,'two distinct native sessions, same-name folders and post-restart resume OK')
    }
    const cfg={id:'default',model:'fixture',provider:'loopback',home:process.env.CODEX_HOME}
    const scope=sessionScope(cfg.home,cfg)
    const savedLocal={id:'legacy',title:'旧版问题',engine:'Codex',at:Date.now(),projectId,configId:'default',pairs:[{q:'旧版问题',a:expected,at:Date.now(),status:'done'}]}
    const local=path.join(store,'codex-sessions',scope)
    fs.mkdirSync(local,{recursive:true})
    fs.copyFileSync(path.join(cfg.home,'config.toml'),path.join(local,'config.toml'))
    await run(installed.Codex,'Codex','旧版问题',AbortSignal.timeout(16000),{
      config:{...cfg,home:local},project:{dir:selected,name:'梯子搭建'},
      session:{title:'旧版问题',store,bind:s=>savedLocal.codexSession={...s,storage:'local',scope,projectId:undefined}}
    })
    srv.close()
    const file=path.join(store,'workspace.json')
    const data=JSON.parse(fs.readFileSync(file,'utf8'))
    data.threads.unshift(savedLocal)
    fs.writeFileSync(file,JSON.stringify(data))
    await boot()
    const before=requests.length
    await own('link-native',{id:'legacy',sessionId:savedLocal.codexSession.id})
    assert.equal(requests.length,before)
    const migrated=(await get('legacy')).codexSession
    assert.equal(migrated.id,savedLocal.codexSession.id)
    assert.equal(migrated.storage,'native')
    const target=data.threads.find(t=>t.projectId===projectId&&t.engine==='Codex'&&t.id!=='legacy').codexSession.projectId
    assert.equal(migrated.projectId,target)
    const db=new (require('node:sqlite').DatabaseSync)(path.join(cfg.home,'state_5.sqlite'),{readOnly:true})
    try{
      const ids=db.prepare('select id from threads where project_id=? and archived=0').all(target).map(r=>r.id)
      assert.equal(ids.length,3)
      assert.ok(ids.includes(migrated.id))
    }finally{db.close()}
    assert.equal((await ask('Codex',projectId,'迁移后追问',{id:'legacy'})).codexSession.id,migrated.id)
    assert.equal(readHistory('Codex',selected).rows.length,3)
    console.log('Original Codex rollout linked without a model request; all three indexed in the native project and original ID resumed')
    // Generate an external session using the installed transport and disposable home.
    // Link it into the workbench without sending anything, then check actual wire context.
    for (const engine of ['Codex','DSH','OpenCode']) {
      if(!installed[engine])throw Error(engine+' missing for import test')
      const slot={Codex:'codexSession',DSH:'dshSession',OpenCode:'openSession'}[engine]
      const field={Codex:'session',DSH:'dshSession',OpenCode:'openSession'}[engine]
      const project={dir:other,id:second,name:path.basename(other)}
      let external
      const config={id:'default',provider:'loopback',model:'fixture'}
      await run(installed[engine],engine,'native-only-before-import',AbortSignal.timeout(35000),{
        config,project,[field]:{store,threadId:'external',title:'native-only-before-import',instructions:'local fixture',bind:value=>{external=value}}
      })
      assert.equal(external?.storage,'native')
      const {keyOf}=require('../build/host/history.js')
      const key=keyOf(engine,external.id)
      const before=requests.length
      const {rows}=await own('history',{engine,projectId:second})
      assert.ok(rows.some(x=>x.key===key&&x.resumable),engine+' external record missing')
      const link={engine,key,projectId:second,mode:'resume'}
      if(process.argv.includes('--auto-import') && engine!=='OpenCode'){
        // Re-select the exact folder. Opening a project must discover the
        // external log without needing a second import dialog or model turn.
        choice=other
        assert.equal((await own('add-project')).id,second)
        for(let i=0;i<300;i++){
          const current=await own('state')
          const project=current.projects.find(p=>p.id===second)
          if(project.syncStatus==='scanning'){
            await new Promise(resolve=>setTimeout(resolve,80))
            continue
          }
          assert.equal(project.syncStatus,undefined)
          assert.equal(current.threads.filter(t=>t[slot]?.id===external.id&&t.projectId===second).length,1)
          break
        }
        const linked=(await own('history',{engine,projectId:second})).rows.find(x=>x.key===key)
        assert.ok(linked?.threadId && linked.linked,engine+' auto-import missing')
        assert.equal(requests.length,before)
        console.log(engine,'project automatically linked existing local session without sending a prompt')
      }
      const {id}=await own('history',link)
      const thread=await get(id)
      assert.equal(thread[slot]?.id,external.id)
      assert.equal(thread.privateLocal,true)
      assert.equal((await own('history',link)).id,id)
      assert.equal(requests.length,before)
      srv.close()
      await boot()
      importCheck=''
      const reply=await ask(engine,second,'linku-native-continue',{id})
      assert.equal(reply[slot].id,external.id)
      assert.equal(reply.pairs.at(-1).initialContext,undefined)
      assert.equal(importCheck,'ok',engine+' prior native context missing from loopback')
      assert.ok(readHistory(engine,other,key).pairs.some(p=>p.q.includes('linku-native-continue')))
      console.log(engine,'native import, no replay, same ID after restart, previous context and persisted follow-up verified')
    }
  }finally{srv.close()}
}
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port+'/v1'
  const temp=key=>{const value=path.join(root,key);fs.mkdirSync(value,{recursive:true});return value}
  const safe={}
  for(const key of ['PATH','PATHEXT','SystemRoot','WINDIR','ComSpec','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','ProgramFiles','ProgramFiles(x86)','ProgramData','SYSTEMDRIVE','TEMP','TMP','USERNAME','LANG']){
    if(process.env[key])safe[key]=process.env[key]
  }
  process.env={...safe,HOME:root,USERPROFILE:root,APPDATA:temp('app'),LOCALAPPDATA:temp('local'),
    XDG_CONFIG_HOME:temp('config'),XDG_CACHE_HOME:temp('cache'),XDG_DATA_HOME:temp('data'),XDG_STATE_HOME:temp('state'),
    OPENCODE_DISABLE_AUTOUPDATE:'1',OPENCODE_DISABLE_MODELS_FETCH:'1',OPENCODE_DISABLE_DEFAULT_PLUGINS:'1',
    CODEX_HOME:temp('codex'),DSH_HOME:temp('dsh'),LOOPBACK_KEY:'local-fixture',NO_PROXY:'127.0.0.1,localhost',
    HTTPS_PROXY:'http://127.0.0.1:1',HTTP_PROXY:'http://127.0.0.1:1'}
  fs.writeFileSync(path.join(process.env.CODEX_HOME,'config.toml'),[
    'model="fixture"','model_provider="loopback"','check_for_update_on_startup=false','[analytics]','enabled=false',
    '[model_providers.loopback]','name="loopback"','base_url="'+url+'"','wire_api="responses"','env_key="LOOPBACK_KEY"'
  ].join('\n'))
  const cfg=path.join(root,'opencode.json')
  fs.writeFileSync(cfg,JSON.stringify({model:'loopback/fixture',small_model:'loopback/fixture',enabled_providers:['loopback'],
    provider:{loopback:{npm:'@ai-sdk/openai-compatible',name:'Loopback',options:{baseURL:url,apiKey:'local-fixture'},models:{fixture:{name:'Fixture'},'fixture-alt':{name:'Chosen',attachment:true,modalities:{input:['text','image'],output:['text']}}}}}}))
  process.env.OPENCODE_CONFIG=cfg
  if(process.argv.includes('--open-session')){
    if(!installed.OpenCode)throw Error('OpenCode unavailable')
    const store=temp('store')
    let current
    const ask=(prompt,project)=>run(installed.OpenCode,'OpenCode',prompt,AbortSignal.timeout(30000),{
      config:{model:'fixture-alt',provider:'loopback'},project,
      openSession:{store,existing:current,bind:s=>{current=s}}
    })
    for(const project of [undefined,{dir:temp('sample'),id:'sample',name:'sample'}]){
      current=undefined
      receivedOpenContext=false
      const first=await ask('open-session-first',project)
      if(!current?.id||!first.includes(expected))throw Error('Missing native OpenCode session')
      const next=await ask('open-session-second',project)
      if(!receivedOpenContext||!next.includes(expected))throw Error('OpenCode did not resume')
      console.log('Real OpenCode native session resumed using local fixture:',project?'project':'chat')
    }
    return
  }
  const dsh=installed.DSH
  if(dsh){
    const args=[...(dsh.prefix||[]),'--profile','headless','--dump-config']
    const boot=()=>spawnSync(dsh.exe,args,{env:{...process.env,...dsh.env},encoding:'utf8',windowsHide:true,cwd:root,timeout:8000})
    boot()
    const patch=path.join(process.env.DSH_HOME,'profiles/headless/cordis.patch.yml')
    fs.writeFileSync(patch,JSON.stringify([
      {id:'agent-default-model',config:{provider:'loopback',model:'fixture'}},
      {id:'llm-pi-ai',config:{providers:{loopback:{displayName:'Loopback',apiKeyEnv:'LOOPBACK_KEY',api:'openai-completions',baseURL:url,models:[{id:'fixture',name:'Fixture',contextWindow:64000},{id:'fixture-alt',name:'Chosen',contextWindow:64000}]}}}}
    ]))
    const check=boot()
    if(!check.stdout?.includes(url)||!check.stdout.includes('provider: loopback')){
      console.error('DSH local fixture config not recognized',check.stderr.slice(0,500))
      installed.DSH=null
    }
  }
  if(process.argv.includes('--native-project')){
    await nativeProjects(installed,temp)
    return
  }
  for(const [name,spec] of Object.entries(installed)){
    if(!spec){console.log(name,'not present or fixture unavailable');process.exitCode=1;continue}
    requests.length=0;sentModels.length=0
    try{
      const config={model:'fixture-alt',provider:'loopback'}
      const events=[]
      receivedLongInput=false
      const result=await run(spec,name,longInput,AbortSignal.timeout(16000),{config,progress:x=>events.push(x)})
      if(!receivedLongInput)throw Error('long input was missing or truncated')
      if(!requests.length||!result.includes(expected))throw Error('missing local reply')
      if(!events.some(e=>e.usage?.total===7))throw Error('usage missing')
      if(!sentModels.includes(config.model))throw Error('selected model missing: '+sentModels.join(','))
      console.log(name,requests,'complete long input + selected model + usage OK')
    }catch(err){console.log(name,requests,err.message);process.exitCode=1}
  }
  if(installed.DSH){
    const profile=path.join(process.env.DSH_HOME,'profiles','desktop')
    fs.mkdirSync(profile,{recursive:true})
    const cfg=path.join(profile,'cordis.patch.yml')
    const credentials=path.join(process.env.DSH_HOME,'.credentials.yaml')
    fs.writeFileSync(credentials,JSON.stringify({version:1,refs:{DESKTOP_FIXTURE_KEY:'disposable-key'}}))
    const file=JSON.stringify([
      {id:'agent-default-model',config:{provider:'desk',model:'desktop-base'}},
      {id:'ui-chat',config:{unrelated:true}},
      {id:'llm-pi-ai',config:{providers:{desk:{displayName:'Desktop',apiKeyEnv:'DESKTOP_FIXTURE_KEY',
        api:'openai-completions',baseURL:url,models:['desktop-base','desktop-alt'].map(id=>({id,name:id}))}}}}
    ])
    fs.writeFileSync(cfg,file)
    const catalog=require('../build/host/catalog.js').catalog(installed,[])
    const [row]=await catalog.list('DSH')
    if(row.id!=='desktop:desk'||row.base!=='desktop-base')throw Error('DSH desktop default not found')
    for(const model of ['', 'desktop-alt']){
      sentModels.length=0
      const config=await catalog.select('DSH',row.id,model)
      const result=await run(installed.DSH,'DSH','Local desktop test',AbortSignal.timeout(16000),{config})
      if(!result.includes(expected)||sentModels.length===0||sentModels.some(m=>m!==(model||row.base)))
        throw Error('DSH desktop model did not reach loopback')
    }
    if(fs.readFileSync(cfg,'utf8')!==file)throw Error('Desktop config changed')
    console.log('DSH desktop: default and explicit models reached loopback through headless')
  }
  if(process.argv.includes('--project')){
    if(installed.OpenCode){
      receivedImage=false
      await run(installed.OpenCode,'OpenCode','Image fixture',AbortSignal.timeout(20000),{config:{model:'fixture-alt',provider:'loopback'},images:[fixtureImage]})
      if(!receivedImage)throw Error('OpenCode missing image data')
      console.log('OpenCode image reached loopback')
    }
    for(const name of ['OpenCode','DSH']){
      const dir=fs.realpathSync.native(temp(name+' 项目'))
      for(const write of [false,true]){
        const file=path.join(dir,'fixture.ts')
        const events=[]
        fs.writeFileSync(file,'export const ok = false\n')
        fileTask={name,file,steps:['read','edit']}
        await run(installed[name],name,'Local edit fixture',AbortSignal.timeout(22000),{
          project:{dir},write,config:{provider:'loopback',model:'fixture-alt'},progress:e=>events.push(e)
        })
        const writes=events.filter(e=>e.tool?.label==='更改文件')
        if(!events.some(e=>e.tool?.label==='读取文件' && e.tool.status==='done'))throw Error(name+' read event missing')
        if(fs.readFileSync(file,'utf8').trim()!=='export const ok = '+write) throw Error(name+' incorrect file after edit')
        if(write && !writes.some(e=>e.tool.status==='done'))throw Error(name+' edit event missing')
        if(!write && !fileTask.steps.length && !writes.some(e=>e.tool.status==='error'))
          throw Error(name+' missing read-only rejection')
        fileTask=null
      }
      console.log(name,'read-only and permitted workspace edit verified')
    }
  }
  if(installed.Codex&&process.argv.includes('--project')){
    const dir=temp('project')
    const metadata=path.join(root,'models.json')
    fs.writeFileSync(metadata,JSON.stringify({models:[{slug:'fixture',display_name:'Fixture',description:'Local project smoke test',
      input_modalities:['text','image'],default_reasoning_level:'low',supported_reasoning_levels:[{effort:'low',description:'Low'},{effort:'high',description:'High'}],
      service_tiers:[{id:'priority',name:'Fast',description:'Fast'}],additional_speed_tiers:['fast'],
      visibility:'list',shell_type:'unified_exec',priority:1,supported_in_api:true,apply_patch_tool_type:'freeform',
      base_instructions:'Test on the supplied disposable fixture only.',supports_reasoning_summaries:false,
      support_verbosity:false,truncation_policy:{mode:'tokens',limit:10000},context_window:32000,experimental_supported_tools:[]}]}))
    const profile=path.join(process.env.CODEX_HOME,'config.toml')
    fs.writeFileSync(profile,'service_tier="priority"\nmodel_reasoning_effort="high"\nmodel_catalog_json='+JSON.stringify(metadata)+'\n'+fs.readFileSync(profile,'utf8'))
    for(const project of [undefined,{dir:fs.realpathSync.native(dir)}]){
      for(const [serviceTier,effort] of [[undefined,'default'],['default','high'],['priority','low']]){
        codexParams.length=0
        await run(installed.Codex,'Codex','Local mode check',AbortSignal.timeout(16000),{
          config:{model:'fixture',provider:'loopback',serviceTier},effort,project
        })
        const sent=codexParams.at(-1)
        const expectedTier=serviceTier==='default'?undefined:'priority'
        const expectedEffort=effort==='default'?'high':effort
        if(!sent||sent.tier!==expectedTier||sent.effort!==expectedEffort)
          throw Error('Codex tier/effort mismatch '+JSON.stringify({project:!!project,serviceTier,effort,sent}))
      }
      console.log(project?'App Server':'Codex exec','independent service tier and effort OK')
    }
    receivedImage=false
    await run(installed.Codex,'Codex','Image fixture',AbortSignal.timeout(20000),{config:{model:'fixture',provider:'loopback'},project:{dir:fs.realpathSync.native(dir)},images:[fixtureImage],registerSteer:fn=>{steer=fn}})
    if(!receivedImage||!steered||!receivedSteer)throw Error('Codex verification failed '+JSON.stringify({receivedImage,steered,receivedSteer}))
    console.log('Codex image and in-flight follow-up reached loopback')
    const events=[]
    fs.writeFileSync(path.join(dir,'fixture.txt'),'Before\n')
    editFixture=true
    await run(installed.Codex,'Codex','Local file edit fixture',AbortSignal.timeout(35000),{
      config:{model:'fixture',provider:'loopback'},project:{dir:fs.realpathSync.native(dir)},write:true,progress:e=>events.push(e),
      approve:async request=>request.kind==='file'&&request.detail.startsWith(path.join(fs.realpathSync.native(dir),'fixture.txt')+'\n')&&request.detail.includes('+BullBear')
    })
    const tools=events.filter(e=>e.tool).map(e=>e.tool)
    console.log('Project tool events',tools.map(t=>t.label+' '+t.status))
    if(!tools.some(t=>t.status==='done')||fs.readFileSync(path.join(dir,'fixture.txt'),'utf8').trim()!=='BullBear')throw Error('project tool event or edit missing')
    console.log('Codex temporary edit verified')
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  server.closeAllConnections();server.close()
  await fs.promises.rm(root,{recursive:true,force:true,maxRetries:12})
})
