const {test}=require('node:test')
const assert=require('node:assert/strict')
const {routeFor,windowsProxy,codexEvents,describeFailure}=require('../build/host/codex-run.js')
const {invocation}=require('../build/host/agents.js')
const {toolEvent}=require('../build/host/workspace.js')

test('command startup failures have a safe summary without reporting file access errors',()=>{
  const command={type:'command_execution',command:'Get-Location',status:'failed',exit_code:-1}
  for(const message of ['open sandbox provisioning pipe','app runtime provisioning service is unavailable']){
    const report=toolEvent({...command,aggregatedOutput:'CreateProcess '+message+' SENSITIVE_RAW_OUTPUT'})
    assert.equal(report.status,'error')
    assert.match(report.reason,/沙箱启动失败/)
    assert.doesNotMatch(JSON.stringify(report),/SENSITIVE_RAW_OUTPUT|provisioning/)
  }
  assert.equal(toolEvent(command).reason,undefined)
  assert.equal(toolEvent({...command,exit_code:1,aggregatedOutput:'permission denied'}).reason,undefined)
})
const registry=(value,enabled='0x1')=>[
  'HKEY_CURRENT_USER\\...','    ProxyEnable    REG_DWORD    '+enabled,
  '    ProxyServer    REG_SZ    '+value,'    ProxyOverride    REG_SZ    localhost;*.example.internal;<local>',''
].join('\r\n')

test('Codex uses only explicitly enabled loopback proxies and respects CLI environment',()=>{
  const read=()=>registry('http=localhost:7890;https=127.0.0.1:8123')
  const original={NO_PROXY:'dev.local'}
  const r=routeFor(original,read)
  assert.equal(r.options.HTTPS_PROXY,'http://127.0.0.1:8123')
  assert.match(r.options.NO_PROXY,/dev\.local/)
  assert.match(r.options.NO_PROXY,/\.example\.internal/)
  assert.deepEqual(original,{NO_PROXY:'dev.local'})
  assert.equal(windowsProxy(registry('127.0.0.1:7890')).url,'http://127.0.0.1:7890')
  assert.equal(windowsProxy(registry('127.0.0.1:7890','0x0')),null)
  for(const endpoint of ['bad.example:443','localhost:7890@evil','127.0.0.1:0','http=localhost:8000','127.0.0.1:65536'])
    assert.equal(windowsProxy(registry(endpoint)),null)
  for(const key of ['HTTPS_PROXY','https_proxy','All_Proxy','HTTP_PROXY'])
    assert.equal(routeFor({[key]:'existing'},()=>assert.fail()).name,'env')
  assert.equal(routeFor({BULLBEAR_CODEX_PROXY:'off'},()=>assert.fail()).name,'default')
  assert.ok(invocation('Codex','reply').includes('--json'))
})
test('Codex speed is independent of reasoning effort and inherits the profile by default',()=>{
  const standard=invocation('Codex','reply')
  assert.ok(!standard.includes('--effort')&&!standard.includes('--service-tier'))
  for(const tier of ['default','priority']){
    for(const effort of ['low','high','max','default']){
      const args=invocation('Codex','reply',effort,{config:{serviceTier:tier}})
      assert.equal(args[args.indexOf('--service-tier')+1],tier)
      if(effort==='default')assert.ok(!args.includes('--effort'))
      else assert.equal(args[args.indexOf('--effort')+1],effort)
    }
  }
  for(const name of ['DSH','OpenCode'])assert.ok(!invocation(name,'reply','high',{config:{serviceTier:'priority'}}).includes('--service-tier'))
})
test('Codex event processing returns only the completed answer, before process exit',()=>{
  const visible=[],text=[]
  const p=codexEvents('windows',s=>visible.push(s),result=>text.push(result),assert.fail)
  p.data('{"type":"thread.started"}\r\n{"type":"turn.st')
  p.data('arted"}\n{"type":"item.completed","item":{"type":"reasoning","text":"not visible"}}\n')
  p.data('{"type":"item.completed","item":{"type":"agent_message","text":"成功"}}\n')
  assert.deepEqual(text,[])
  p.data('{"type":"turn.completed"}\n')
  assert.deepEqual(text,['成功'])
  assert.deepEqual(visible.map(x=>x.phase),['connected','thinking','formatting'])
  p.finish()
})
test('Reconnection progress is bounded, skips duplicates and never shows raw diagnostics',()=>{
  const events=[],errors=[]
  const p=codexEvents('windows',s=>events.push(s),assert.fail,e=>errors.push(e))
  for(const n of [1,2,3]){
    p.diagnostic('WARN retrying response stream turn_id=x retries='+n+' max_retries=5 error_kind="request_timeout"')
    p.data('{"type":"error","message":"Reconnecting... '+n+'/5"}\n')
  }
  assert.deepEqual(events.map(x=>x.attempt),[1,2,3])
  assert.equal(errors.length,1)
  assert.match(errors[0],/Windows 本地代理/)
  const auth=describeFailure('401 Unauthorized secret=https://invalid.local/private')
  assert.match(auth,/codex login/)
  assert.doesNotMatch(auth,/invalid|secret/)
  assert.match(describeFailure('rate limit exceeded'),/额度/)
  assert.match(describeFailure('model not supported'),/模型/)
})

test('Codex Windows startup failure identifies local permissions without exposing stderr or misdiagnosing HTTP 403',()=>{
  const events=codexEvents('windows',()=>{},assert.fail,assert.fail)
  events.diagnostic('WARNING: failed to clean up stale arg0 temp dirs: 拒绝访问。 (os error 5)')
  assert.equal(events.finish(),'')
  events.diagnostic('WARN codex_rollout::state_db: failed to initialize state runtime at D:/private/abc: 拒绝访问。 (os error 5)')
  events.diagnostic('Error: failed to initialize in-process app-server client: 拒绝访问。 (os error 5)')
  const error=events.finish()
  assert.match(error,/无法写入本机运行目录/)
  assert.doesNotMatch(error,/private|abc|登录|模型|token|os error/i)
  assert.match(describeFailure('Error: failed to initialize sqlite state runtime under /private: Permission denied (os error 13)'),/无法写入/)
  assert.match(describeFailure('HTTP 403 Forbidden: access denied'),/拒绝了请求/)
})
