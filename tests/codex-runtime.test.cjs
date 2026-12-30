const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {isolatedCodex,writableHome,prepareCodex,sessionScope}=require('../build/host/codex-runtime.js')

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bb-codex-runtime-'))
  const home=path.join(root,'profile')
  fs.mkdirSync(home)
  const auth=JSON.stringify({tokens:{access_token:'ACCESS_FIXTURE',account_id:'test-account',refresh_token:'REFRESH_FIXTURE'}})
  fs.writeFileSync(path.join(home,'auth.json'),auth)
  fs.writeFileSync(path.join(home,'config.toml'),'model="base"\n[model_providers.hidden]\nexperimental_bearer_token="PRIVATE_VALUE"\n')
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
  return {root,home,auth}
}

test('isolated native login stays off disk, does not send refresh credentials and preserves the selected model',async t=>{
  const {root,home,auth}=fixture(t)
  assert.equal(writableHome(home),true)
  assert.equal(writableHome(path.join(home,'missing')),false)
  assert.deepEqual(fs.readdirSync(home).sort(),['auth.json','config.toml'])
  fs.writeFileSync(path.join(home,'team.config.toml'),'model="chosen"\nservice_tier="priority"\n')
  const env={CODEX_HOME:home}
  const run=isolatedCodex(env,home,{profile:'team'},root)
  assert.notEqual(env.CODEX_HOME,home)
  assert.equal(env.CODEX_SQLITE_HOME,env.CODEX_HOME)
  assert.deepEqual(run.login(),{type:'chatgptAuthTokens',accessToken:'ACCESS_FIXTURE',chatgptAccountId:'test-account'})
  assert.deepEqual(fs.readdirSync(env.CODEX_HOME),['config.toml'])
  const text=fs.readFileSync(path.join(env.CODEX_HOME,'config.toml'),'utf8')
  assert.match(text,/chosen/)
  assert.match(text,/ephemeral/)
  assert.doesNotMatch(text+JSON.stringify(env),/PRIVATE_VALUE|ACCESS_FIXTURE|REFRESH_FIXTURE|test-account/)
  await run.close()
  assert.equal(fs.existsSync(env.CODEX_HOME),false)
  assert.equal(fs.readFileSync(path.join(home,'auth.json'),'utf8'),auth)
})

test('custom providers cannot receive native login data or stage inline keys',async t=>{
  const {root,home}=fixture(t)
  fs.appendFileSync(path.join(home,'config.toml'),'[model_providers.intranet]\nname="local"\nbase_url="http://127.0.0.1/v1"\nenv_key="TEST_ENV"\n')
  const env={TEST_ENV:'NOT_IN_CONFIG'}
  const run=isolatedCodex(env,home,{provider:'intranet'},root)
  assert.equal(run.login(),undefined)
  const text=fs.readFileSync(path.join(env.CODEX_HOME,'config.toml'),'utf8')
  assert.match(text,/TEST_ENV/)
  assert.doesNotMatch(text,/NOT_IN_CONFIG|PRIVATE_VALUE|ACCESS_FIXTURE|REFRESH_FIXTURE/)
  await run.close()
  assert.throws(()=>isolatedCodex({},home,{provider:'hidden'},root),/供应商密钥/)
  assert.throws(()=>isolatedCodex({},home,{profile:'../other'},root),/配置/)
})

test('persistent fallback reopens only the original profile and never copies credentials',async t=>{
  const {root,home,auth}=fixture(t)
  const cfg={home,id:'default'}
  const scope=sessionScope(home,cfg)
  const session={store:root,existing:{id:'fixture',storage:'local',scope}}
  const env={}
  const first=prepareCodex(env,cfg,session)
  const dir=env.CODEX_HOME
  assert.ok(dir&&dir!==home)
  assert.equal(first.login().chatgptAccountId,'test-account')
  fs.writeFileSync(path.join(dir,'marker'),'saved')
  await first.close()
  const next={}
  await prepareCodex(next,{...cfg,model:'changed'},session).close()
  assert.equal(next.CODEX_HOME,dir)
  assert.equal(fs.readFileSync(path.join(dir,'marker'),'utf8'),'saved')
  assert.equal(fs.existsSync(path.join(dir,'auth.json')),false)
  assert.doesNotMatch(fs.readFileSync(path.join(dir,'config.toml'),'utf8'),/PRIVATE_VALUE|ACCESS_FIXTURE|REFRESH_FIXTURE/)
  assert.equal(fs.readFileSync(path.join(home,'auth.json'),'utf8'),auth)
  assert.throws(()=>prepareCodex({},{...cfg,home:root},session),/配置已改变/)
  assert.throws(()=>prepareCodex({},{...cfg,provider:'other'},session),/配置已改变/)
  assert.throws(()=>prepareCodex({},{...cfg,profile:'other'},session),/配置已改变/)
  assert.equal(prepareCodex({},cfg,{store:root}),undefined)
})
