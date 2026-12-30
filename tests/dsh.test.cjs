const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {catalog}=require('../build/host/catalog.js')
const {dshPatch}=require('../build/host/dsh.js')
const {invocation}=require('../build/host/agents.js')

function fixture(t){
  const prev=process.env.DSH_HOME
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bb-dsh-'))
  t.after(()=>{
    if(prev===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=prev
    fs.rmSync(home,{recursive:true,force:true})
  })
  process.env.DSH_HOME=home
  const profile=path.join(home,'profiles','desktop')
  fs.mkdirSync(profile,{recursive:true})
  const file=path.join(profile,'cordis.patch.yml')
  const dump=path.join(home,'fake-headless.cjs')
  fs.writeFileSync(dump,"console.log(JSON.stringify([{id:'agent-default-model',config:{provider:'desk',model:'headless-only'}}]))")
  const c=catalog({DSH:{exe:process.execPath,prefix:[dump]}},[])
  return {file,c}
}
const text=String.raw`
- id: agent-default-model
  config: { provider: desk, model: current }
- id: ui-settings
  config: { enabled: true }
- id: llm-pi-ai
  config:
    providers:
      second:
        api: openai-completions
        baseURL: https://second.invalid/v1
        models: [{id: "other"}]
      desk:
        api: openai-completions
        apiKeyEnv: DESKTOP_TEST_KEY
        apiKey: NEVER_EXPORT_THIS
        baseURL: https://desk.invalid/v1
        headers: { X-Mock: NEVER_EXPORT_THIS }
        models:
          - { id: alt, name: Alternative }
          - { id: current }
          - { id: alt }
`
test('DSH selects the active desktop provider first, preserves headless and isolates the model patch',async t=>{
  const {c,file}=fixture(t)
  fs.writeFileSync(file,text)
  const rows=await c.list('DSH')
  assert.deepEqual(rows.map(r=>r.id),['desktop:desk','desktop:second','default'])
  assert.equal(rows[0].base,'current')
  assert.deepEqual(rows[0].models.map(m=>m.id),['alt','current'])
  assert.doesNotMatch(JSON.stringify(rows),/apiKey|DESKTOP_TEST_KEY|NEVER_EXPORT_THIS|\.invalid|baseURL/)
  const cfg=await c.select('DSH',rows[0].id)
  assert.equal(dshPatch(cfg)[0].config.model,'current')
  const chosen=await c.select('DSH',rows[0].id,'alt')
  const patch=dshPatch(chosen)
  assert.deepEqual(patch[0].config,{provider:'desk',model:'alt'})
  assert.equal(patch[1].config.providers.desk.apiKeyEnv,'DESKTOP_TEST_KEY')
  assert.deepEqual(Object.keys(patch[1].config.providers),['desk'])
  assert.doesNotMatch(JSON.stringify(patch),/NEVER_EXPORT_THIS|headers|ui-settings|second.invalid/)
  assert.equal(fs.readFileSync(file,'utf8'),text)
  const args=invocation('DSH','ignored','default',{config:chosen,patch:'temporary.yml'})
  assert.deepEqual(args.slice(0,4),['--profile','headless','--patch','temporary.yml'])
  assert.ok(args.includes('read-only'))
  assert.equal(dshPatch(await c.select('DSH','default')),undefined)
  const existing=dshPatch(await c.select('DSH','default','headless-only'))
  assert.deepEqual(existing,[{id:'agent-default-model',config:{provider:'desk',model:'headless-only'}}])
  await assert.rejects(c.select('DSH','desktop:second'),/请选择模型/)
  await assert.rejects(c.select('DSH','desktop:missing','x'),/找不到/)
})
test('DSH refresh re-reads desktop settings and never sends a missing provider to the headless default',async t=>{
  const {file,c}=fixture(t)
  assert.equal((await c.list('DSH'))[0].base,'headless-only')
  fs.writeFileSync(file,text)
  c.clear('DSH')
  const current=await c.select('DSH','desktop:desk')
  assert.equal(current.base,'current')
  fs.writeFileSync(file,text.replace('https://desk.invalid/v1','https://desk.invalid/v1?token=private'))
  assert.throws(()=>dshPatch(current),/供应商配置不兼容/)
  fs.writeFileSync(file,'[invalid YAML')
  assert.throws(()=>dshPatch(current),/供应商已变化/)
  c.clear('DSH')
  assert.equal((await c.list('DSH'))[0].base,'headless-only')
})

test('DSH distinguishes failed commands, permission restrictions and sandbox setup without storing tool output',()=>{
  const events=require('../build/host/workspace.js').harnessTools()
  const run=(status,result,error,tool='pwsh')=>{
    events({type:'tool_call',callId:'a',tool,input:{command:'Get-ChildItem'}})
    const report=events({type:'tool_result',callId:'a',status,result,error})
    assert.doesNotMatch(JSON.stringify(report),/SECRET|PRIVATE/)
    return report
  }
  const denied=run('error','Failed to set ACL on PRIVATE: Access is denied. SECRET')
  assert.equal(denied.restriction,'sandbox')
  assert.match(denied.reason,/沙箱/)
  assert.equal(run('error','Access is denied. SECRET').restriction,'permission')
  assert.equal(run('error','approval unavailable SECRET').restriction,'permission')
  assert.equal(run('completed','normal output, permission denied SECRET').status,'done')
  assert.equal(run('completed','SECRET\n[exit code: 1]','', 'read').status,'done')
  assert.equal(run('completed','PRIVATE\n[exit code: 0]').status,'done')
  const failed=run('completed','[stderr]\nSECRET PathNotFound\n[exit code: 1]')
  assert.equal(failed.status,'error')
  assert.equal(failed.exit,1)
  assert.match(failed.reason,/不存在/)
  assert.equal(run('cancelled','SECRET').status,'interrupted')
  assert.equal(run('error','SECRET',{code:'FS_NOT_FOUND'},'read').reason,'文件或目录不存在')
})

