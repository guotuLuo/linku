'use strict'
const fs=require('node:fs'),path=require('node:path')
const {chromium,_electron}=require('playwright-core')
const {start}=require('../build/host/server.js')
const assert=require('node:assert/strict')
const {execFileSync,spawn}=require('node:child_process')
const out=path.resolve('tmp')
fs.mkdirSync(out,{recursive:true})
const root=fs.mkdtempSync(path.join(out,'bullbear-check-'))
function ui(page){
  const button=(name)=>page.getByRole('button',{name,exact:true})
  const click=async name=>button(name).first().click()
  const shot=async name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'})
  const shown=text=>page.getByText(text,{exact:false}).first().waitFor({state:'visible'})
  return {click,shot,shown,button}
}
async function threadAction(page,name,target=page.locator('.sidebar .thread.selected')){
  await target.click({button:'right'})
  await page.getByRole('menuitem',{name,exact:true}).click()
}
async function checkSplit(page,primary,secondary,capture){
  const {click,button}=ui(page)
  const right=page.locator('.panes .secondary')
  const left=page.locator('.panes > .chatBody')
  const title=await secondary.locator('span').first().innerText()
  const input=left.getByLabel('输入问题')
  const other=right.getByLabel('输入问题')
  await input.fill('主会话的草稿')
  await secondary.click({button:'right'})
  await page.getByRole('menuitem',{name:'在右侧打开'}).waitFor()
  // The pending scroll event for a row just brought into view must not instantly close its menu.
  await page.locator('.navbody').dispatchEvent('scroll')
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(true))))
  assert.ok(await page.getByRole('menuitem',{name:'在右侧打开'}).isVisible())
  assert.equal(await primary.getAttribute('aria-current'),'page')
  assert.equal(await page.locator('.toolbar .threadActions [aria-label="会话详情"]').count(),0)
  if(capture)await capture('windows-thread-menu')
  await page.getByRole('menuitem',{name:'在右侧打开'}).click()
  await right.locator('.outlineNav').waitFor()
  assert.equal(await page.locator('.secondaryHeading h1').innerText(),title)
  const close=button('关闭分屏')
  const checkClose=async()=>{
    assert.ok(await close.evaluate(b=>{
      const rect=b.getBoundingClientRect()
      return document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest('button')===b
    }),'Close button must stay above the message outline and outside the window controls')
    await click('关闭分屏')
    await right.waitFor({state:'detached'})
    assert.equal(await primary.getAttribute('aria-current'),'page')
    assert.equal(await input.inputValue(),'主会话的草稿')
    assert.equal(await secondary.count(),1)
  }
  if(capture)await capture('windows-split')
  await other.fill('右侧的草稿')
  await checkClose()
  await threadAction(page,'在右侧打开',secondary)
  assert.equal(await other.inputValue(),'右侧的草稿')
  assert.equal(await input.inputValue(),'主会话的草稿')
  await threadAction(page,'会话详情',secondary)
  await right.locator('.detailRail').waitFor()
  await right.getByRole('button',{name:'关闭详情'}).click()
  await threadAction(page,'关闭分屏',secondary)
  await right.waitFor({state:'detached'})
  await threadAction(page,'分屏查看',primary)
  await page.locator('dialog .pickList button').filter({hasText:title}).first().click()
  assert.equal(await other.inputValue(),'右侧的草稿')
  await other.fill('')
  if(!capture){
    const size=page.viewportSize()
    await page.setViewportSize({width:820,height:720})
    assert.ok(await right.isVisible()&&!await left.isVisible())
    await checkClose()
    await page.setViewportSize(size)
  }else await checkClose()
  await input.fill('')
  console.log('Thread menu, picker, multi-turn split, details, close hit target and instant draft restoration OK')
}
async function checkStartLayout(page){
  const original=page.viewportSize()
  await page.evaluate(()=>document.fonts.ready.then(()=>true))
  for(const width of [320,390,721,1190,1560]){
    await page.setViewportSize({width,height:775})
    const layout=await page.locator('.newChatHome').evaluate(home=>{
      const bounds=selector=>home.querySelector(selector).getBoundingClientRect()
      const heading=bounds('.startChat h1'),panel=bounds('.inputPanel'),actions=bounds('.inputActions')
      const image=getComputedStyle(home.querySelector('.inputPanel'),'::before')
      const buttons=Array.from(home.querySelectorAll('.quickPrompts button'),b=>b.getBoundingClientRect())
      return {
        centered:Math.abs((heading.top+panel.bottom)/2-innerHeight/2)<60,
        aligned:Math.abs(heading.left-panel.left)<5,
        compact:panel.width<=720 && panel.height<=100 && heading.height<=36 &&
          buttons.every(b=>b.height<=33) && buttons[0].top-heading.bottom<=16 &&
          panel.top-buttons.at(-1).bottom<=18,
        fit:home.scrollWidth<=home.clientWidth+1 && actions.height<=40 &&
          buttons.every(b=>b.bottom<panel.top&&b.left>=panel.left&&b.right<=panel.right),
        plain:!home.querySelector('.welcomePattern')&&image.backgroundImage==='none'&&
          getComputedStyle(home.querySelector('.quickPrompts')||home.querySelector('.startChat h1')).paddingRight==='0px'&&
          getComputedStyle(home).backgroundImage==='none'
      }
    })
    assert.deepEqual(layout,{centered:true,aligned:true,compact:true,fit:true,plain:true},'New chat at '+width)
  }
  await page.setViewportSize(original)
  const input=page.getByLabel('输入问题')
  const initial=await input.boundingBox()
  await input.fill('第一行\n第二行\n第三行')
  assert.ok((await input.boundingBox()).height>initial.height)
  await input.fill('')
  assert.equal((await input.boundingBox()).height,initial.height)
  assert.ok(await page.locator('.account').evaluate(b=>{
    const bounds=selector=>b.querySelector(selector).getBoundingClientRect()
    const person=bounds('.person'),name=bounds('strong'),theme=bounds('[aria-label="切换外观"]'),settings=bounds('[aria-label="设置"]')
    return person.right<=name.left&&name.right<=theme.left&&theme.right<=settings.left&&
      theme.top===settings.top&&Math.abs(person.top-theme.top)<2
  }))
  console.log('Compact start layout 320 to 1560 px, multiline growth, plain background and account layout OK')
}
async function checkThreadRows(rows){
  assert.ok(await rows.evaluateAll(items=>items.length>0&&items.every(row=>{
    const icon=row.querySelector(':scope > svg.engineIcon'),title=row.querySelector(':scope > span')
    if(!icon||!title||row.querySelector('.sessionMeta'))return false
    const a=icon.getBoundingClientRect(),b=title.getBoundingClientRect()
    return row.offsetHeight<=36&&a.right<b.left&&Math.abs(a.top+a.height/2-b.top-b.height/2)<1&&
      title.scrollHeight===title.clientHeight&&getComputedStyle(title).whiteSpace==='nowrap'&&
      icon.classList.contains(row.getAttribute('aria-description').toLowerCase())
  })),'Rows should have one aligned engine icon and title, including while running')
}
async function checkEngineMenu(page,selected){
  const rows=await page.locator('.agentMenu').evaluate(menu=>{
    const bounds=menu.getBoundingClientRect()
    const text=document.createRange()
    text.selectNodeContents(menu.querySelector(':scope > small'))
    const heading=text.getBoundingClientRect().left
    return Array.from(menu.querySelectorAll('button'),button=>{
      const row=button.getBoundingClientRect()
      const icon=button.querySelector('.engineIcon').getBoundingClientRect()
      const label=button.querySelector('span')
      text.selectNodeContents(label)
      const status=button.querySelector(':scope > svg:last-child, :scope > small')
      return {name:label.textContent,top:row.top,bottom:row.bottom,icon:icon.left-heading,
        label:text.getBoundingClientRect().left-heading,right:status&&bounds.right-status.getBoundingClientRect().right,
        active:button.getAttribute('aria-pressed')==='true',checked:status?.matches('svg')||false}
    })
  })
  assert.equal(rows.length,3)
  assert.equal(rows.filter(r=>r.active).length,1)
  if(selected)assert.deepEqual(rows.filter(r=>r.checked).map(r=>r.name),[selected])
  for(const [i,row] of rows.entries()){
    assert.ok(!i||row.top>=rows[i-1].bottom,'Engine rows must not overlap')
    assert.ok(Math.abs(row.icon)<=1&&row.icon===rows[0].icon,'Icons align with the menu heading')
    assert.ok(row.label===rows[0].label&&row.label-row.icon>=20,'Engine names align after the icons')
    if(row.right!==null)assert.ok(row.right>=10&&row.right<=20,'Engine status stays at the right edge')
  }
}
async function checkInputOptions(page){
  const menu=page.locator('.miniMenu.extras')
  const {rows,width,inside}=await menu.evaluate(el=>{
    const box=el.getBoundingClientRect()
    const rows=Array.from(el.querySelectorAll('button'),button=>{
      const icons=button.querySelectorAll('svg')
      const range=document.createRange()
      range.selectNodeContents([...button.childNodes].find(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim()))
      const label=range.getBoundingClientRect(),icon=icons[0].getBoundingClientRect()
      const check=icons[1]?.getBoundingClientRect()
      return {icon:icon.left-box.left,text:label.left-box.left,right:check&&box.right-check.right,
        checked:button.getAttribute('aria-pressed')==='true',fits:label.right+6<=(check?.left??box.right)}
    })
    return {rows,width:box.width,inside:box.left>=0&&box.right<=innerWidth&&el.scrollWidth<=el.clientWidth}
  })
  assert.ok(inside&&rows.length>=4,'Input menu fits the viewport without horizontal scrolling')
  for(const row of rows){
    assert.ok(row.icon===rows[0].icon&&row.icon<22,'Input icons align on the left')
    assert.ok(row.text===rows[0].text&&row.text-row.icon>=20&&row.fits,'Input labels align and clear the checkmark')
    assert.equal(row.right!==undefined,row.checked)
    if(row.checked)assert.ok(Math.abs(row.right-row.icon)<1,'Checkmarks align at the right inset')
  }
  return width
}
async function checkPersonalSettings(page){
  const {click,shown,shot,button}=ui(page)
  const settings=page.locator('dialog.settingsDialog')
  const sidebarBackground=()=>page.locator('.sidebar').evaluate(el=>getComputedStyle(el).backgroundImage)
  assert.equal(await sidebarBackground(),'none')
  const toggle=name=>page.getByRole('switch',{name,exact:true})
  const pick=async(name,value)=>{
    const select=settings.getByLabel(name,{exact:true})
    await select.selectOption(value)
    await page.waitForFunction(([name,value])=>document.querySelector('select[aria-label="'+name+'"]')?.value===value,[name,value])
  }
  assert.doesNotMatch(await page.locator('.sidebar').innerText(),/证券后台|客服|团队|收件箱|设备配对/)
  assert.equal(await page.locator('.account').innerText(),'我')
  await click('搜索工作台')
  await page.getByLabel('搜索关键词').fill('期权排障助手')
  await shown('没有找到匹配项')
  await click('关闭')
  await page.keyboard.press('Control+,')
  await settings.waitFor()
  await page.setViewportSize({width:1266,height:955})
  await page.mouse.move(0,0)
  await page.evaluate(()=>document.fonts.ready.then(()=>true))
  await shot('settings-general')
  assert.equal(await settings.locator('nav button').count(),6)
  await click('模型与工具')
  await shown('检测连接')
  await click('通用')
  assert.equal(await toggle('团队入口').getAttribute('aria-checked'),'false')
  assert.equal(await settings.locator('.prefRow').evaluateAll(rows=>new Set(rows.map(r=>r.lastElementChild.getBoundingClientRect().right)).size),1)
  await click('设备配对')
  assert.equal(await settings.getByText(/团队同事|客服/).count(),0)
  await click('生成一次性链接')
  const phone=await page.context().browser().newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  try{
    phone.setDefaultTimeout(5000)
    await phone.goto(await settings.getByLabel('一次性链接').inputValue())
    await phone.getByText('我的会话',{exact:true}).waitFor()
    assert.doesNotMatch(await phone.locator('body').innerText(),/客服|团队|收件箱|期权排障助手/)
    await click('撤销')
    await shown('还没有配对设备')
  }finally{await phone.close()}
  await page.keyboard.press('/')
  const search=page.getByLabel('搜索设置')
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索设置')
  await search.fill('Codex')
  await search.press('Enter')
  await shown('本机引擎')
  await shot('settings-engines')
  await click('通用')
  await page.getByLabel('显示名称').fill('小林')
  await click('保存')
  await settings.locator('.prefName button').waitFor({state:'hidden'})
  await click('深色')
  await page.locator('html[data-theme=dark]').waitFor()
  const dark=await sidebarBackground()
  assert.match(dark,/linear-gradient\(/)
  await shot('settings-dark')
  assert.equal(await toggle('新会话插画').count(),0)
  await toggle('快捷提示').click()
  await settings.locator('[aria-label="快捷提示"][aria-checked=false]').waitFor()
  await click('关闭')
  assert.equal(await page.locator('.account').innerText(),'小林')
  assert.equal(await page.getByLabel('输入问题').inputValue(),'先选择目录')
  assert.equal(await page.locator('.quickPrompts').count(),0)
  await click('设置')
  await pick('默认引擎','OpenCode')
  await pick('启动时打开','chat')
  await page.reload()
  await shown('想和 OpenCode 聊点什么？')
  assert.equal(await page.locator('.quickPrompts').count(),0)
  assert.equal(await page.locator('.welcomePattern').count(),0)
  assert.equal(await page.locator('.inputPanel').evaluate(panel=>getComputedStyle(panel,'::before').backgroundImage),'none')
  await shot('new-chat-dark')
  await page.locator('html[data-theme=dark]').waitFor()
  assert.equal(await sidebarBackground(),dark)
  await click('设置')
  assert.equal(await page.getByLabel('启动时打开').inputValue(),'chat')
  await click('恢复默认偏好')
  await click('确认恢复')
  await page.locator('html[data-theme=light]').waitFor()
  assert.equal(await sidebarBackground(),'none')
  assert.equal(await page.locator('.inputPanel').evaluate(panel=>getComputedStyle(panel,'::before').backgroundImage),'none')
  assert.equal(await settings.getByLabel('默认引擎').inputValue(),'auto')
  assert.equal(await settings.getByLabel('显示名称').inputValue(),'小林')
  await settings.getByLabel('显示名称').fill('我')
  await click('保存')
  await settings.locator('.prefName button').waitFor({state:'hidden'})
  for(const width of [320,390,710,721,960]){
    await page.setViewportSize({width,height:820})
    const over=await settings.locator('.settingsPage,.settingsContent,.prefRow,.switchline,.prefTheme,.settingsHeader').evaluateAll(
      nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className))
    assert.deepEqual(over,[],width+'px settings')
    if(width===390){
      await shot('settings-narrow')
      await click('设置分类')
      await click('已归档会话')
      await shown('暂无归档会话')
      await click('设置分类')
      await click('通用')
    }
  }
  await page.setViewportSize({width:1190,height:775})
  await toggle('团队入口').click()
  await button('企业接入与审计').waitFor()
  await page.keyboard.press('Escape')
  await settings.waitFor({state:'hidden'})
  console.log('Personal UI, settings search, draft preservation, theme, defaults, mobile menu and optional team navigation OK')
}
const attachmentSample='# 验证长文本\n'+'const rows = amounts.filter(v => v > 0)\n'.repeat(205)+'结束标记 89A'
const attachmentPrompt='请检查附件里的示例代码'
async function checkAttachments(page){
  const {click,shot}=ui(page)
  const input=page.getByLabel('输入问题')
  const draft=page.locator('.attachmentList.draftList')
  const preview=page.locator('dialog .attachmentViewer')
  const paste=content=>input.evaluate((el,text)=>{
    const clipboardData=new DataTransfer()
    clipboardData.setData('text/plain',text)
    return !el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}))
  },content)
  await input.fill(attachmentPrompt)
  assert.equal(await paste(attachmentSample),true)
  await draft.getByText('粘贴的文本.md').waitFor()
  assert.equal(await input.inputValue(),attachmentPrompt)
  await click('预览 粘贴的文本.md')
  await preview.locator('pre').waitFor()
  assert.equal(await preview.locator('pre').textContent(),attachmentSample)
  await page.keyboard.press('Escape')
  await preview.waitFor({state:'hidden'})
  await click('输入选项')
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('添加文件或图片')])
  assert.ok(chooser.isMultiple())
  await chooser.setFiles([
    {name:'订单状态.groovy',mimeType:'text/plain',buffer:Buffer.from('def checkOrder() { return true }\n')},
    {name:'参考图.png',mimeType:'image/png',buffer:fs.readFileSync('build/host/web/icon-512.png')},
  ])
  await draft.locator('.fileThumb img').waitFor()
  assert.equal(await draft.locator('.fileOpen').count(),3)
  await shot('attachments-draft')
  await click('预览 参考图.png')
  const image=preview.locator('img')
  await image.waitFor()
  await page.waitForFunction(()=>document.querySelector('.imageStage img')?.naturalWidth===512)
  const bounds=await image.boundingBox()
  await click('放大')
  assert.ok((await image.boundingBox()).width>bounds.width)
  await click('适应窗口')
  await image.dblclick()
  assert.ok((await image.boundingBox()).width>bounds.width)
  await shot('attachments-zoom')
  await click('上一个附件')
  await preview.locator('pre').waitFor()
  assert.match(await preview.locator('pre').textContent(),/checkOrder/)
  await click('编辑文本附件')
  await preview.getByLabel('编辑附件内容').fill('def checkOrder() { return true } // updated')
  await click('保存修改')
  await preview.waitFor({state:'hidden'})
  assert.equal(await draft.locator('.fileOpen').count(),3)
  await click('发送')
  const turn=page.locator('.exchange').first()
  await turn.locator('.responseTools').waitFor({timeout:25000})
  assert.equal(await draft.count(),0)
  assert.equal(await input.inputValue(),'')
  await turn.locator('.fileThumb img').waitFor()
  await shot('attachments-sent')
  await turn.getByLabel('预览 参考图.png').click()
  await image.waitFor()
  await page.waitForFunction(()=>document.querySelector('.imageStage img')?.naturalWidth===512)
  await page.keyboard.press('ArrowRight')
  await preview.locator('pre').waitFor()
  assert.equal(await preview.locator('pre').textContent(),attachmentSample)
  await page.keyboard.press('ArrowRight')
  await preview.locator('pre').filter({hasText:'updated'}).waitFor()
  assert.equal(await preview.getByLabel('编辑文本附件').count(),0)
  await page.keyboard.press('Escape')
  await preview.waitFor({state:'hidden'})
  assert.equal(await paste('完整保留\n'.repeat(43)),true)
  await draft.getByText('粘贴的文本.txt').waitFor()
  await click('移除 粘贴的文本.txt')
  await draft.waitFor({state:'hidden'})
  console.log('Long paste, multi-file picker, zoom, keyboard navigation, separate removal and history preview OK')
}
async function attachmentUI(){
  const sent=[]
  const srv=await start({dir:path.join(root,'file-fixture'),installed:{Codex:true,OpenCode:true,DSH:true},
    runner:async(_,engine,input,signal,options)=>{sent.push({input,images:options.images});return '已读取示例。'}})
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  const page=await browser.newPage({viewport:{width:1190,height:775}})
  page.setDefaultTimeout(6500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  try{
    await page.goto(srv.url)
    await ui(page).shown('想和 Codex 聊点什么？')
    await checkAttachments(page)
    assert.equal(sent.length,1)
    assert.ok(sent[0].input.includes(attachmentSample))
    assert.match(sent[0].input,/checkOrder.*updated/)
    assert.equal(sent[0].images.length,1)
    await page.setViewportSize({width:390,height:755})
    await page.locator('.personalQuestion .fileThumb').click()
    await page.locator('.imageStage img').waitFor()
    assert.ok(await page.locator('.viewerBar').evaluate(el=>el.scrollWidth<=el.clientWidth))
    await page.keyboard.press('Escape')
    assert.deepEqual(errors,[])
  }catch(e){
    await ui(page).shot('attachment-failure')
    console.error(errors)
    throw e
  }finally{await browser.close();srv.close()}
}
async function testUI(){
  process.env.CODEX_HOME=path.join(root,'codex')
  fs.mkdirSync(process.env.CODEX_HOME)
  fs.writeFileSync(path.join(process.env.CODEX_HOME,'config.toml'),'model="fixture"\nmodel_reasoning_effort="max"\nservice_tier="priority"\n')
  fs.writeFileSync(path.join(process.env.CODEX_HOME,'models_cache.json'),JSON.stringify({models:[
    {slug:'fixture',service_tiers:[{id:'priority',name:'Fast'}],supported_reasoning_levels:['low','medium','high','max'].map(effort=>({effort}))},
    {slug:'standard-only',service_tiers:[],supported_reasoning_levels:[{effort:'low'}]}
  ]}))
  const project=path.join(root,'trade-tools')
  const folder=path.join(root,'本地资料')
  fs.mkdirSync(folder)
  fs.mkdirSync(path.join(folder,'src'))
  fs.writeFileSync(path.join(folder,'src','index.ts'),'export const version = 1\n')
  let selectedFolder=project
  fs.mkdirSync(project)
  const git=(...args)=>execFileSync('git',args,{cwd:project,windowsHide:true,stdio:'pipe'})
  git('init','--quiet')
  const source=path.join(project,'quotes.ts')
  fs.writeFileSync(source,'export function readQuote(value: string) {\n  return Number(value)\n}\n')
  git('add','quotes.ts')
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','--quiet','-m','Base')
  let current,releaseFirst,releaseQueued,releaseCoding
  const guided=[]
  const firstCoding=new Promise(resolve=>{releaseCoding=resolve})
  const pausedReply=new Promise(resolve=>{releaseQueued=resolve})
  const firstReply=new Promise(resolve=>{releaseFirst=resolve})
  const srv=await start({dir:root,installed:{Codex:true,OpenCode:true,DSH:true},chooseDirectory:async()=>selectedFolder,
    runner:async(s,engine,input,signal,options)=>{
      current=options
      if(input==='你是谁'||input.endsWith('用户：你是谁')){
        options.registerSteer(async text=>{guided.push(text)})
        options.progress({partial:'示例\n\n~~~ts\nconst ready = true'})
        await firstReply
      }
      if(engine==='OpenCode'&&input.endsWith('用户：编码测试 OpenCode'))await firstCoding
      if(engine==='DSH'&&input.endsWith('暂缓输出'))await pausedReply
      if(engine==='DSH'&&input.endsWith('继续')){
        options.progress({tool:{id:'p',label:'执行命令',detail:'Get-ChildItem -Force',status:'error',restriction:'sandbox',reason:'PowerShell 沙箱初始化失败，命令未启动'}})
        options.progress({tool:{id:'g',label:'调用 glob',detail:'*',status:'done'}})
      }
      if(options.project&&options.write&&engine==='Codex'){
        options.progress({tool:{id:'1',label:'执行命令',detail:'git status --short',status:'done',exit:0}})
        options.progress({tool:{id:'2',label:'更改文件',detail:'quotes.ts',status:'busy'}})
        const approved=await options.approve({kind:'file',detail:'quotes.ts\n+ if (!value.trim()) return null'})
        if(!approved)throw Error('测试文件改动未批准')
        options.progress({tool:{id:'2',label:'更改文件',detail:'quotes.ts',status:'done'}})
        fs.writeFileSync(source,'export function readQuote(value: string) {\n  if (!value.trim()) return null\n  const price = Number(value)\n  return Number.isFinite(price) ? price : null\n}\n')
        options.progress({usage:{input:322,output:91,cached:0,total:413}})
        return '已更新 `quotes.ts`。空字符串和非法数值现在返回 `null`，有效的零报价会保留。'
      }
      return '回显测试 '+engine
    }})
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  const errors=[]
  const page=await browser.newPage({viewport:{width:1190,height:775}})
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(5000)
  const {click,shot,shown}=ui(page)
  try{
    await page.goto(srv.url)
    await shown('想和 Codex 聊点什么？')
    assert.equal(await page.getByText(/开始编码|在哪个项目里编码|纯对话/).count(),0)
    await shot('empty-start')
    await checkStartLayout(page)
    selectedFolder=null
    await page.getByLabel('输入问题').fill('先选择目录')
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/add-project')),click('选择文件夹')])
    assert.equal(current,undefined)
    assert.equal(await page.getByLabel('输入问题').inputValue(),'先选择目录')
    await checkPersonalSettings(page)
    await click('团队 Agent')
    await shown('期权排障助手')
    await shot('desktop')
    await click('提问期权排障助手')
    await click('期权快照没落库，先查什么？')
    await shown('记下最近一条快照')
    await shot('conversation')
    await click('新建个人会话')
    assert.equal(await page.locator('.startChat p,.transmitNote').count(),0)
    const fast=page.getByRole('switch',{name:'快速模式'})
    const effort=page.getByRole('button',{name:'推理强度'})
    await page.locator('.modelToggle .fastIndicator').waitFor()
    await shown('Max')
    await shot('start')
    await click('推理强度')
    assert.doesNotMatch(await page.locator('.levelMenu').innerText(),/快速/)
    await click('低')
    assert.equal(await page.locator('.modelToggle .fastIndicator').count(),1)
    await click('选择配置和模型')
    assert.equal(await fast.getAttribute('aria-checked'),'true')
    await fast.click()
    assert.equal(await fast.getAttribute('aria-checked'),'false')
    assert.equal(await effort.innerText(),'低')
    await page.keyboard.press('Escape')
    await click('推理强度')
    await click('高')
    assert.equal(await page.locator('.modelToggle .fastIndicator').count(),0)
    await page.getByLabel('输入问题').fill('检查独立参数')
    await click('发送')
    await shown('回显测试')
    assert.equal(current.config.serviceTier,'default')
    assert.equal(current.effort,'high')
    await click('选择配置和模型')
    assert.equal(await fast.getAttribute('aria-checked'),'false')
    await fast.click()
    assert.equal(await fast.getAttribute('aria-checked'),'true')
    assert.equal(await effort.innerText(),'高')
    await click('standard-only')
    await click('选择配置和模型')
    assert.equal(await fast.count(),0)
    await page.keyboard.press('Escape')
    await click('新建个人会话')
    await click('输入选项')
    const optionsWidth=await checkInputOptions(page)
    for(let i=0;i<2;i++){
      await click('保存并续接 Codex 会话')
      await click('输入选项')
      assert.equal(await checkInputOptions(page),optionsWidth,'Toggling context keeps input menu width')
    }
    await page.keyboard.press('Escape')
    await click('选择引擎')
    await shot('engine-menu')
    await checkEngineMenu(page,'Codex')
    for(const name of ['OpenCode','DSH']){
      await page.locator('.agentMenu button').filter({hasText:name}).click()
      await page.getByPlaceholder('发消息给 '+name+'…').waitFor()
      assert.equal(await effort.count(),0)
      assert.equal(await page.locator('.modelToggle .fastIndicator').count(),0)
      await click('输入选项')
      await checkInputOptions(page)
      await page.setViewportSize({width:320,height:775})
      await checkInputOptions(page)
      await page.keyboard.press('Escape')
      await page.setViewportSize({width:1190,height:775})
      await click('选择引擎')
      await checkEngineMenu(page,name)
    }
    await page.setViewportSize({width:320,height:775})
    await checkEngineMenu(page,'DSH')
    await page.setViewportSize({width:1190,height:775})
    await page.locator('.agentMenu button').filter({hasText:'Codex'}).click()
    await click('选择配置和模型')
    await page.locator('.modelOptions button').first().waitFor()
    await shot('models')
    await page.getByLabel('搜索模型或输入模型 ID').fill('fixture-model')
    await page.locator('.customModel').click()
    assert.equal(await page.locator('.footnote').count(),1)
    assert.equal(await page.locator('.footnote').innerText().then(s=>s.replace(/\s/g,'')),'选择文件夹仅自己可见')
    await page.getByLabel('输入问题').fill('仅本机')
    await click('发送')
    await shown('回显测试')
    assert.equal(current.config.model,'fixture-model')
    await shot('private')
    await threadAction(page,'会话详情')
    await shown('会话目录')
    await shot('details')
    await click('关闭详情')
    await page.keyboard.press('Control+k')
    await page.getByLabel('搜索关键词').fill('仅本机')
    await page.getByLabel('搜索关键词').press('Enter')
    await shown('回显测试')
    await click('切换侧栏')
    await click('切换侧栏')
    const recent=page.locator('.recentThreads .thread')
    const who=recent.filter({hasText:'你是谁'})
    const question=page.getByLabel('输入问题')
    await click('开始新会话')
    await click('最近')
    await question.fill('你是谁')
    await click('发送')
    await who.locator('.spin').waitFor()
    assert.equal(await page.locator('.welcomePattern').count(),0)
    await checkThreadRows(who)
    await page.locator('.answerLine .answerBlock code').filter({hasText:'const ready = true'}).waitFor()
    await page.evaluate(()=>{
      window.streamCopies=[]
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(s){window.streamCopies.push(s)}}})
    })
    await click('复制代码')
    await click('复制回复')
    assert.deepEqual(await page.evaluate(()=>window.streamCopies),['const ready = true','示例\n\n~~~ts\nconst ready = true'])
    await page.evaluate(()=>{delete navigator.clipboard;delete window.streamCopies})
    assert.equal(await recent.first().locator('span').innerText(),'你是谁')
    assert.equal(await who.getAttribute('aria-current'),'page')
    const rows=page.locator('.queueRow')
    const order=async expected=>{
      await page.waitForFunction(values=>JSON.stringify([...document.querySelectorAll('.queueRow .clip')].map(n=>n.textContent))===JSON.stringify(values),expected)
    }
    const [one,two,three]=['先检查当前的实现','补充回归测试','保留现有的接口']
    for(const text of [one,two,three]){
      await question.fill(text)
      await question.press('Enter')
      await rows.getByText(text,{exact:true}).waitFor()
    }
    const grip=await rows.last().locator('.queueGrip').boundingBox()
    const first=await rows.first().boundingBox()
    await page.mouse.move(grip.x+10,grip.y+12)
    await page.mouse.down()
    await page.mouse.move(grip.x+10,first.y+10,{steps:10})
    await page.mouse.up()
    await order([three,one,two])
    await rows.last().hover()
    await rows.last().getByLabel('上移').click()
    await order([three,two,one])
    await question.fill('原有的草稿')
    await rows.nth(1).getByLabel('编辑排队消息').click()
    await page.waitForFunction(text=>document.activeElement?.value===text,two)
    await question.fill('暂不保存')
    await question.press('Escape')
    await order([three,two,one])
    await page.waitForFunction(()=>document.querySelector('.inputPanel textarea').value==='原有的草稿')
    await rows.nth(1).getByLabel('编辑排队消息').click()
    await page.waitForFunction(text=>document.activeElement?.value===text,two)
    await question.fill('补充回归测试')
    await question.press('Shift+Enter')
    await question.pressSequentially('test')
    await shot('queue-editor')
    await question.press('Enter')
    await order([three,two+'\ntest',one])
    assert.equal(await question.inputValue(),'原有的草稿')
    await shot('queued')
    await rows.nth(1).getByRole('button',{name:'引导',exact:true}).click()
    await order([three,one])
    assert.deepEqual(guided,[two+'\ntest'])
    assert.equal(await question.inputValue(),'原有的草稿')
    await question.fill('')
    await click('移出队列')
    await order([one])
    await click('移出队列')
    await page.locator('.queue').waitFor({state:'detached'})
    console.log('Queue drag, move, main composer edit/cancel, draft restore and live steering OK')
    releaseFirst()
    await shown('回显测试')
    assert.equal(await page.locator('.answerLine .answerBlock').count(),0)
    console.log('Streaming output: partial block and entire draft copy, final text replaces both OK')
    await who.hover()
    await shot('recent')
    await question.fill('整理本地资料')
    selectedFolder=null
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/add-project')),click('选择文件夹')])
    assert.equal(await question.inputValue(),'整理本地资料')
    selectedFolder=folder
    await click('选择文件夹')
    await page.locator('.startChat h1').getByText('本地资料').waitFor()
    assert.equal(await question.inputValue(),'整理本地资料')
    assert.equal(await ui(page).button('代码变更').count(),0)
    assert.equal(await ui(page).button('编码').getAttribute('aria-pressed'),'true')
    await page.locator('.fileEntry').getByText('src',{exact:true}).click()
    await page.locator('.fileEntry').getByText('index.ts',{exact:true}).click()
    await shown('export const version = 1')
    await click('引用')
    assert.match(await question.inputValue(),/@src\/index.ts/)
    await question.fill('整理本地资料')
    assert.equal(await question.inputValue(),'整理本地资料')
    await click('上一级')
    await click('上一级')
    await click('只读')
    await click('回到临时工作区')
    await shown('想和 Codex 聊点什么？')
    await click('打开文件夹')
    await page.locator('.folderFoot').getByText('本地资料').waitFor()
    assert.equal(await question.inputValue(),'整理本地资料')
    await click('只读')
    await click('发送')
    await shown('回显测试')
    assert.equal(current.project.dir,fs.realpathSync.native(folder))
    assert.equal(current.write,false)
    const row=page.locator('.projectTree .historyRow').filter({hasText:'整理本地资料'})
    assert.equal(await row.locator('.thread').getAttribute('aria-current'),'page')
    assert.equal(await recent.filter({hasText:'整理本地资料'}).count(),0)
    assert.equal(await recent.first().locator('span').innerText(),'你是谁')
    await shot('folder-chat')
    const inline=page.locator('input.threadRename')
    const updates=[]
    page.on('request',r=>{if(r.url().endsWith('/api/update-thread'))updates.push(r.postDataJSON())})
    await question.fill('保留当前项目草稿')
    await who.locator('span').dblclick()
    await inline.waitFor()
    assert.deepEqual(await inline.evaluate(el=>[el.selectionStart,el.selectionEnd]),[0,3])
    await inline.fill('不保存')
    await inline.press('Escape')
    await who.waitFor()
    await who.dblclick()
    await inline.fill('   ')
    await inline.press('Enter')
    await who.waitFor()
    await who.dblclick()
    await inline.fill('  自我介绍  ')
    await inline.dispatchEvent('keydown',{key:'Enter',isComposing:true})
    assert.equal(await inline.count(),1)
    await inline.press('Enter')
    const intro=recent.filter({hasText:'自我介绍'})
    await intro.waitFor()
    assert.deepEqual(updates.map(({title})=>title),['自我介绍'])
    assert.equal(await question.inputValue(),'保留当前项目草稿')
    assert.equal(await row.locator('.thread').getAttribute('aria-current'),'page')
    await intro.dblclick()
    await inline.fill('你是谁')
    await question.click()
    await who.waitFor()
    assert.deepEqual(updates.map(({title})=>title),['自我介绍','你是谁'])
    await question.fill('')
    await who.click()
    await page.locator('.recentThreads .thread.selected').filter({hasText:'你是谁'}).waitFor()
    await question.fill('再介绍一下')
    await click('发送')
    await page.locator('.exchange').nth(1).locator('.prose').waitFor()
    assert.equal(await who.count(),1)
    assert.equal(await recent.first().locator('span').innerText(),'你是谁')
    assert.equal(current.project,undefined)
    const projectThread=row.locator('.thread')
    await projectThread.click()
    await page.locator('.projectTree .thread.selected').waitFor()
    if(await page.locator('.projectFiles').count())await click('关闭项目文件')
    await checkSplit(page,projectThread,who)
    await who.click()
    await page.locator('.recentThreads .thread.selected').filter({hasText:'你是谁'}).waitFor()
    await threadAction(page,'删除会话',projectThread)
    await page.locator('dialog .fields').filter({hasText:'整理本地资料'}).waitFor()
    await click('取消')
    assert.equal(await who.getAttribute('aria-current'),'page')
    await row.hover()
    await row.getByRole('button',{name:'更多操作'}).click()
    await page.getByRole('menuitem',{name:'置顶会话'}).click()
    await row.locator('.pinned').waitFor({state:'attached'})
    assert.equal(await recent.first().locator('span').innerText(),'你是谁')
    await projectThread.press('Shift+F10')
    await page.getByRole('menuitem',{name:'取消置顶'}).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({state:'detached'})
    await threadAction(page,'归档会话',projectThread)
    await row.waitFor({state:'detached'})
    await page.reload()
    await page.locator('.startChat h1').getByText('本地资料').waitFor()
    assert.equal(await page.locator('.projectFiles').count(),0)
    await who.waitFor()
    assert.equal(await row.count(),0)
    assert.doesNotMatch(await page.locator('.sidebar').innerText(),/已归档|整理本地资料/)
    await page.keyboard.press('Control+k')
    assert.doesNotMatch(await page.locator('.searchPanel').innerText(),/整理本地资料/)
    await page.getByLabel('搜索关键词').fill('整理本地资料')
    await page.locator('.searchPanel .chosen').filter({hasText:'已归档'}).waitFor()
    await click('关闭')
    await click('设置')
    await page.getByLabel('显示名称').fill('保留未保存的修改')
    assert.equal(await page.locator('.archiveList').count(),0)
    await click('已归档会话')
    assert.deepEqual(await page.locator('.archiveGroup .engine').allTextContents(),['Codex'])
    const archivedProject=page.locator('.archiveRow').filter({hasText:'整理本地资料'})
    assert.equal(await archivedProject.locator('small').innerText(),'本地资料')
    await page.setViewportSize({width:375,height:720})
    await page.locator('.archiveList').scrollIntoViewIfNeeded()
    assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth))
    assert.ok(await archivedProject.evaluate(r=>r.scrollWidth<=r.clientWidth))
    await shot('archive-narrow')
    await page.setViewportSize({width:1190,height:775})
    await archivedProject.getByRole('button',{name:'恢复会话'}).click()
    await shown('暂无归档会话')
    await click('通用')
    assert.equal(await page.getByLabel('显示名称').inputValue(),'保留未保存的修改')
    await click('关闭')
    await row.waitFor()
    assert.equal(await row.locator('.pinned').count(),1)
    assert.equal(await recent.filter({hasText:'整理本地资料'}).count(),0)
    await page.keyboard.press('Control+k')
    await page.getByLabel('搜索关键词').fill('再介绍一下')
    await page.getByLabel('搜索关键词').press('Enter')
    await page.locator('.exchange').nth(1).waitFor()
    assert.equal(await who.getAttribute('aria-current'),'page')
    console.log('Recent: first question before reply, follow-up ordering, plain folders, pin, archive, reload and search OK')
    for(const name of ['OpenCode','DSH']){
      await click('开始新会话')
      await click('选择引擎')
      await page.locator('.agentMenu button').filter({hasText:name}).click()
      await click('打开项目 本地资料')
      await page.locator('.projectFiles .fileEntry').first().waitFor()
      assert.equal(await ui(page).button('编码').getAttribute('aria-pressed'),'true')
      await question.fill('编码测试 '+name)
      const before=current
      await click('发送')
      await shown('允许 '+name+' 编辑此项目？')
      await click('取消')
      assert.equal(before,current)
      await click('发送')
      await click('允许本轮编辑')
      if(name==='OpenCode'){
        await page.locator('.exchange').waitFor()
        await question.fill('还有呢')
        await question.press('Enter')
        await page.locator('.queue').filter({hasText:'还有呢'}).waitFor()
        releaseCoding()
      }
      await shown('回显测试 '+name)
      assert.equal(current.project.dir,fs.realpathSync.native(folder))
      assert.equal(current.write,true)
      if(name==='OpenCode'){
        await page.locator('.queueActions').filter({hasText:'仅允许下一条'}).waitFor()
        assert.equal(await ui(page).button('继续队列').count(),0)
        assert.equal(await page.locator('dialog[open]').count(),0)
        await shot('edit-queue')
      }else{
        await question.fill('继续处理')
        await click('发送')
        await shown('允许 '+name+' 编辑此项目？')
        await shot('edit-permission')
      }
      await click('允许本会话编辑')
      await page.locator('.exchange').nth(1).locator('.prose').waitFor()
      await page.locator('.taskMode .scopeLabel').filter({hasText:'本会话可编辑'}).waitFor()
      await question.fill('还有呢')
      await question.press('Enter')
      await page.locator('.exchange').nth(2).locator('.prose').waitFor()
      assert.equal(current.write,true)
      if(name==='DSH'){
        await click('输入选项')
        await checkInputOptions(page)
        await page.keyboard.press('Escape')
        console.log('Input menu: aligned icons, labels and checkmarks for all three engines and narrow windows OK')
        await question.fill('暂缓输出')
        await question.press('Enter')
        await page.locator('.exchange').nth(3).waitFor()
        await queueFollowUps(page)
        assert.equal(await page.locator('.queueActions').count(),0)
        assert.equal(await rows.getByRole('button',{name:'引导'}).count(),0)
        await rows.last().getByLabel('移到队首').click()
        await order(['继续','还有呢'])
        await rows.first().getByLabel('调整排队顺序').press('ArrowDown')
        await order(['还有呢','继续'])
        await shot('queue-auto')
        releaseQueued()
        await checkFollowUps(page)
        await shot('queue-done')
        assert.equal(current.write,true)
        await page.locator('.toolSummary').filter({hasText:'1 项受限'}).click()
        await page.locator('.toolRow').filter({hasText:'Get-ChildItem'}).locator('summary').click()
        await shown('PowerShell 沙箱初始化失败')
        await ui(page).button('恢复 PowerShell').waitFor()
        await shot('edit-scope')
        await click('恢复 PowerShell')
        await ui(page).button('恢复 PowerShell').waitFor({state:'detached'})
        await click('只读')
      }else await click('计划')
      await ui(page).button('编码').waitFor()
      await click('编码')
      await question.fill('只查看')
      await click('发送')
      await click('只读发送')
      await page.locator('.exchange').nth(name==='DSH'?6:3).locator('.prose').waitFor()
      assert.equal(current.write,false)
      assert.equal(await ui(page).button('只读').getAttribute('aria-pressed'),'true')
    }
    console.log('Edit confirmation: one turn, session, queue, tool limits, revoke, plan and read-only send OK')
    await page.keyboard.press('Control+n')
    await shown('想和 Codex 聊点什么？')
    assert.equal(await question.inputValue(),'')
    selectedFolder=project
    await click('打开文件夹')
    await shown('实现功能')
    await page.locator('.projectFiles .fileEntry').filter({hasText:'quotes.ts'}).waitFor()
    await shot('coding-workspace')
    await page.locator('.fileEntry').getByText('quotes.ts').click()
    await shown('return Number(value)')
    await shot('coding-file')
    await click('上一级')
    assert.equal(await page.locator('.startChat p,.transmitNote').count(),0)
    await click('引用 quotes.ts')
    assert.equal(await question.inputValue(),'@quotes.ts ')
    await page.getByLabel('输入问题').fill('处理空报价和非法数值，保留有效的零报价。')
    await click('发送')
    await click('允许本轮编辑')
    await shown('Codex 请求修改文件')
    await shot('approval-file')
    await click('仅允许这一次')
    await shown('空字符串和非法数值')
    await shown('工具运行')
    assert.equal(current.project.dir,fs.realpathSync.native(project))
    assert.equal(current.write,true)
    await page.locator('.toolSummary').click()
    await click('代码变更')
    await shown('quotes.ts')
    await page.locator('.inserted').first().waitFor()
    assert.equal(await page.locator('.inserted').count(),3)
    assert.equal(await page.locator('.deleted').count(),1)
    await page.setViewportSize({width:1400,height:840})
    await shot('project')
    await click('关闭代码变更')
    await click('本轮变更 1')
    await page.locator('dialog .inserted').first().waitFor()
    await shot('review-turn')
    await page.locator('dialog .inserted').first().click()
    await page.getByLabel('行内批注').fill('这里请加一个测试')
    await shot('comment')
    await click('添加到输入框')
    assert.match(await question.inputValue(),/@quotes\.ts:2[\s\S]*这里请加一个测试/)
    await question.fill('')
    await click('输入选项')
    await click('Git 与终端')
    await page.locator('dialog .console').filter({hasText:'quotes.ts'}).waitFor()
    await shot('git-panel')
    await click('关闭')
    await click('计划')
    assert.equal(await ui(page).button('计划').getAttribute('aria-pressed'),'true')
    await click('编码')
    await click('项目文件')
    await page.locator('.fileEntry').getByText('quotes.ts').click()
    await shown('const price = Number(value)')
    await click('关闭项目文件')
    await threadAction(page,'重命名')
    await inline.fill('报价校验')
    await inline.press('Enter')
    const projectName=page.locator('.projectTree .thread.selected')
    await projectName.filter({hasText:'报价校验'}).waitFor()
    await threadAction(page,'置顶会话')
    await projectName.locator('.pinned').waitFor({state:'attached'})
    const toolbarName=page.locator('.toolbar .sessionName')
    await toolbarName.dblclick()
    assert.equal(await inline.inputValue(),'报价校验')
    await inline.fill('报价数据校验')
    await inline.press('Enter')
    await projectName.filter({hasText:'报价数据校验'}).waitFor()
    await projectName.dblclick()
    await inline.fill('报价校验')
    await shot('rename-project')
    await inline.press('Enter')
    await toolbarName.filter({hasText:'报价校验'}).waitFor()
    assert.equal(await projectName.locator('.pinned').count(),1)
    console.log('Inline rename: inactive thread, selection, preserved draft, IME, Esc, empty, blur, header, project and pin OK')
    await page.reload()
    await page.locator('.startChat h1').getByText('trade-tools').waitFor()
    await page.locator('.projectTree .thread').filter({hasText:'报价校验'}).waitFor()
    assert.equal(await recent.filter({hasText:'报价校验'}).count(),0)
    assert.equal(await page.locator('.projectTree .thread').count(),1)
    assert.equal(await page.locator('.exchange,.projectFiles').count(),0)
    await page.mouse.move(800,130)
    await page.evaluate(()=>document.fonts.ready.then(()=>true))
    await shot('workspace-projects')
    await click('开始新会话')
    await shown('想和 Codex 聊点什么？')
    assert.equal(await page.locator('.taskMode,.projectFiles').count(),0)
    await question.fill('项目外会话')
    await click('发送')
    await shown('回显测试 Codex')
    assert.equal(current.project,undefined)
    assert.equal(await recent.first().locator('span').innerText(),'项目外会话')
    await shot('workspace-recent')
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/select-project')),click('在 本地资料 新建会话')])
    await page.reload()
    await page.locator('.startChat h1').getByText('本地资料').waitFor()
    await click('项目')
    await page.keyboard.press('Control+k')
    await page.getByLabel('搜索关键词').fill('报价校验')
    await page.getByLabel('搜索关键词').press('Enter')
    await page.locator('.projectTree .thread.selected').filter({hasText:'报价校验'}).waitFor()
    assert.equal(await page.locator('.sidebar .thread').filter({hasText:'报价校验'}).count(),1)
    console.log('Project startup, scoped history, direct chat, folder selection and project search OK')
    await click('选择引擎')
    await checkEngineMenu(page,'Codex')
    await page.keyboard.press('Escape')
    await click('设置')
    await click('用量统计')
    await page.locator('dialog').getByText('413 tokens').waitFor()
    await shot('usage')
    await click('企业接入与审计')
    await page.locator('dialog').getByText('最近操作').waitFor()
    await click('关闭')
    await page.setViewportSize({width:1190,height:775})
    await click('团队 Agent')
    await click('共享助手')
    await click('部门公用')
    await shown('团队共用，待确认问题由工作台负责人处理。')
    await click('我的共享')
    await page.getByPlaceholder('例如 行情答疑').fill('问答测试')
    await page.getByPlaceholder('同事可以向它咨询什么？').fill('给同事的演示')
    await page.getByRole('switch',{name:'团队成员',exact:true}).click()
    await page.getByRole('switch',{name:'客服',exact:true}).click()
    await page.getByLabel('标准问题 1').fill('问题测试')
    await page.getByLabel('标准回答 1').fill('草稿不能提前展示')
    await click('保存设置')
    await shown('问答测试')
    await click('客服端预览')
    await ui(page).button('返回工作台').waitFor()
    assert.equal(await page.locator('.recentThreads,.projectTree,.archiveSettings').count(),0)
    assert.equal(await ui(page).button('设置').count(),0)
    await click('提问问答测试')
    await click('问题测试')
    await shown('已提交')
    assert.equal(await page.getByText('草稿不能提前展示').count(),0)
    await click('返回工作台')
    await click('设置')
    await click('设备配对')
    await click('生成一次性链接')
    const link=await page.getByLabel('一次性链接').inputValue()
    await click('关闭')
    const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
    phone.on('pageerror',e=>errors.push(e.message))
    phone.setDefaultTimeout(6000)
    await phone.goto(link)
    const handheld=ui(phone)
    await handheld.shown('问答测试')
    await handheld.shot('phone')
    await click('设置')
    await click('设备配对')
    await page.locator('dialog summary').filter({hasText:'任务授权'}).first().click()
    await page.locator('dialog .pinLine').filter({hasText:'报价校验'}).first().locator('input').check()
    await click('保存授权')
    await shown('已保存')
    await click('关闭')
    await phone.locator('.toolbar').getByRole('button',{name:/任务/}).click()
    await phone.locator('dialog button').filter({hasText:'报价校验'}).click()
    await phone.locator('dialog .plainAnswer').waitFor()
    await handheld.shot('phone-task')
    await handheld.click('关闭')
    await phone.locator('.mobilebar').getByRole('button',{name:/收件箱/}).click()
    await phone.getByText('问题测试',{exact:true}).click()
    assert.equal(await phone.getByLabel('回复草稿').inputValue(),'草稿不能提前展示')
    await phone.getByLabel('回复草稿').fill('手机确认后的最终回复')
    await handheld.shot('approval')
    await handheld.click('确认回复')
    await handheld.shown('待确认')
    await click('客服端预览')
    await click('提问问答测试')
    await shown('手机确认后的最终回复')
    await page.getByLabel('输入问题').fill('帮忙查客户的委托记录')
    await click('发送')
    await shown('受限查询')
    await click('返回工作台')
    await page.locator('.projectTree .thread').filter({hasText:'报价校验'}).first().click()
    await page.locator('[title="整理为知识"]').first().click()
    await click('预览范围')
    await shot('publish')
    await click('关闭')
    await click('旁聊')
    await page.locator('.secondary').waitFor()
    await shot('side-chat')
    const forkTitle=await page.locator('.secondaryHeading h1').innerText()
    await click('关闭分屏')
    const fork=page.locator('.projectTree .thread').filter({hasText:forkTitle})
    await threadAction(page,'在右侧打开',fork)
    await threadAction(page,'删除会话',page.locator('.secondaryHeading .sessionName'))
    await page.locator('dialog .fields').filter({hasText:forkTitle}).waitFor()
    await click('删除')
    await page.locator('.secondary').waitFor({state:'detached'})
    assert.equal(await fork.count(),0)
    assert.equal(await projectName.locator('span').first().innerText(),'报价校验')
    await page.locator('[title="交给其他 Agent"]').first().click()
    await page.locator('dialog textarea').fill('脱敏的交接文字')
    await shot('transfer')
    await click('创建接力草稿')
    await page.locator('.recentThreads .thread.selected').filter({hasText:'接力'}).waitFor()
    assert.equal(await question.inputValue(),'脱敏的交接文字')
    await click('团队 Agent')
    console.log('Queue, review, inline comments, terminal panel, usage, audit, mobile tasks, knowledge, side chat and handoff OK')
    await click('切换外观')
    await shot('dark')
    for(const width of [320,375,430,720,760,913,1240]){
      await page.setViewportSize({width,height:800})
      const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('.shell,.work,.roster,.entry,.profile,.toolbar,.scroll,.mobilebar')).filter(n=>n.scrollWidth-n.clientWidth>2).map(n=>n.className))
      assert.deepEqual(overflow,[],String(width)+'px: '+overflow.join(','))
    }
    assert.deepEqual(errors,[])
    console.log('Browser: directory, local CLI fixture, sharing, customer submission, mobile approval, privacy boundary, dark and narrow layouts OK')
  }catch(e){
    await shot('failure')
    console.error(errors)
    throw e
  }finally{await browser.close();srv.close()}
}
async function windowsApp(exe){
  // Only the isolated test instance exposes a temporary CDP port on loopback.
  const env={...process.env,BULLBEAR_TEST_HIDDEN:'1',BULLBEAR_DATA:root,BULLBEAR_PORT:'0',
    BULLBEAR_PUBLIC_URL:'',BULLBEAR_WEBVIEW2:'1',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0'}
  if(process.argv.includes('--normal-exe'))delete env.BULLBEAR_WEBVIEW2
  const interactive=process.argv.includes('--folder-picker')
  if(interactive)delete env.BULLBEAR_TEST_HIDDEN
  const options={cwd:path.dirname(exe),windowsHide:!interactive,env}
  const desktop=process.argv.includes('--node-desktop')
  const directNode=process.argv.includes('--node-entry')
  const command=directNode?process.execPath:desktop?(process.env.ComSpec||'cmd.exe'):exe
  const args=directNode?[path.join(path.dirname(exe),'runtime','windows.cjs'),'--desktop']:desktop?['/d','/c','linku-Desktop.cmd']:[]
  const proc=spawn(command,args,options)
  const exited=new Promise((resolve,reject)=>{
    proc.once('exit',resolve)
    proc.once('error',reject)
  })
  proc.stderr.on('data',s=>process.stderr.write(s))
  const portFile=path.join(root,'WebView2','EBWebView','DevToolsActivePort')
  let browser,page
  const close=async()=>{
    const timeout=setTimeout(()=>proc.kill(),6500)
    try{
      if(page)await page.evaluate(()=>window.close()).catch(()=>{})
      if(browser)await browser.close()
      assert.equal(await exited,0,'Desktop process did not close normally')
    }finally{clearTimeout(timeout)}
  }
  try{
    const until=Date.now()+16000
    while(!fs.existsSync(portFile)&&proc.exitCode===null&&Date.now()<until){
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert.ok(fs.existsSync(portFile),'Windows desktop did not initialize WebView2')
    const [port,endpoint]=fs.readFileSync(portFile,'utf8').trim().split(/\r?\n/)
    browser=await chromium.connectOverCDP('ws://127.0.0.1:'+port+endpoint,{timeout:5000})
    const context=browser.contexts()[0]
    page=context.pages()[0]||await context.waitForEvent('page',{timeout:5000})
    await page.getByRole('button',{name:'新建个人会话',exact:true}).first().waitFor({timeout:6000})
    if(!interactive)execFileSync(command,args,{...options,timeout:7000})
    assert.equal(proc.exitCode,null)
    return {pid:proc.pid,firstWindow:async()=>page,close,activate:()=>execFileSync(command,args,{...options,timeout:7000})}
  }catch(e){await close().catch(()=>{});throw e}
}
// Measure the real Windows dialog, which is outside WebView2. Use only the test process.
async function testFolderLayout(exe){
  const probe=path.join(root,'PickerBounds.exe')
  execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/codepage:65001','/target:exe','/platform:x64','/out:'+probe,'/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
    path.resolve('tests/PickerBounds.cs')],{windowsHide:true,stdio:'inherit'})
  const app=await windowsApp(exe)
  try{
    const page=await app.firstWindow()
    page.setDefaultTimeout(7000)
    const {click,button}=ui(page)
    const check=async(label,api,...options)=>{
      const response=page.waitForResponse(r=>r.url().endsWith('/api/'+api))
      await click(label)
      execFileSync(probe,[String(app.pid),...options],{windowsHide:true,stdio:'inherit',timeout:9000})
      assert.equal((await (await response).json()).cancelled,true)
    }
    await check('打开文件夹','add-project','offset')
    await check('打开文件夹','add-project')
    await click('最大化')
    await button('向下还原').waitFor()
    await check('打开文件夹','add-project')
    await click('向下还原')
    await button('最大化').waitFor()
    await click('设置')
    await click('引擎与账号')
    await page.getByLabel('配置名称').fill('目录测试')
    await check('关联目录','add-account')
    console.log('Windows native project and account pickers centered, cancellation OK')
  }finally{await app.close()}
}
// Opt-in, interactive smoke test. The Windows shell dialog runs outside WebView2.
async function testFolderPicker(exe){
  const project=path.join(root,'本地项目 示例')
  fs.mkdirSync(project)
  const app=await windowsApp(exe)
  try{
    const page=await app.firstWindow()
    const {click}=ui(page)
    const pick=async(label,api)=>{
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.url().endsWith('/api/'+api),{timeout:360000}),
        click(label)
      ])
      assert.equal(response.status(),200)
      return response.json()
    }
    console.log('请选择测试目录',project)
    const chosen=await pick('打开文件夹','add-project')
    assert.ok(chosen.id,'Expected folder selection, received '+JSON.stringify(chosen))
    await page.locator('.folderFoot').getByText(path.basename(project),{exact:true}).waitFor()
    console.log('请取消项目目录选择')
    assert.equal((await pick('打开文件夹','add-project')).cancelled,true)
    await click('设置')
    await click('引擎与账号')
    await page.getByLabel('配置名称').fill('目录测试')
    console.log('请取消账号目录选择')
    assert.equal((await pick('关联目录','add-account')).cancelled,true)
    const state=JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8'))
    assert.deepEqual(state.projects.map(p=>p.dir),[fs.realpathSync.native(project)])
    assert.deepEqual(state.accounts,[])
    console.log('Windows folder picker: Unicode path, project and account cancellation OK')
  }finally{await app.close()}
}
// Use a fresh, independent Codex process to verify native history in the fixture account.
async function verifyCodexHistory(home,project){
  const data=JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8'))
  const chat=data.threads.find(t=>!t.projectId), repo=data.threads.find(t=>t.projectId==='fixture')
  assert.equal(chat.title,'改名后继续')
  assert.equal(repo.title,'查看项目')
  const first=chat.codexSession,second=repo.codexSession
  assert.ok(first?.id&&second?.id&&first.id!==second.id)
  assert.equal(first.storage,second.storage)
  assert.equal(first.scope,second.scope)
  assert.match(first.scope,/^[a-f0-9]{64}$/)
  const dir=first.storage==='native'?home:path.join(root,'store','codex-sessions',first.scope)
  assert.equal(fs.existsSync(path.join(dir,'auth.json')),false)
  const cli=require('../build/host/agents.js').detect().Codex.exe
  const proc=spawn(cli,['app-server','--disable','plugins','--disable','apps'],{
    cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore'],
    env:{...process.env,CODEX_HOME:dir,CODEX_SQLITE_HOME:dir}
  })
  const closed=new Promise(resolve=>proc.once('close',resolve))
  const lines=require('node:readline').createInterface({input:proc.stdout})[Symbol.asyncIterator]()
  const write=msg=>proc.stdin.write(JSON.stringify(msg)+'\n')
  const call=async(id,method,params)=>{
    write({id,method,params})
    while(true){
      const {value,done}=await lines.next()
      assert.ok(!done,'Codex closed before '+method)
      const msg=JSON.parse(value)
      if(msg.id!==id)continue
      assert.ok(!msg.error,method+': '+msg.error?.message)
      return msg.result
    }
  }
  const timer=setTimeout(()=>proc.kill(),16000)
  try{
    await call(1,'initialize',{clientInfo:{name:'bullbear_check',version:'1.0.0'},capabilities:{experimentalApi:true}})
    write({method:'initialized',params:{}})
    const {data:list}=await call(2,'thread/list',{})
    const {thread:a}=await call(3,'thread/read',{threadId:first.id,includeTurns:true})
    const {thread:b}=await call(4,'thread/read',{threadId:second.id,includeTurns:true})
    console.log('Codex history:',first.storage,'source',a.source,'list',list.map(t=>t.name),'turns',a.turns.length,b.turns.length,'tokens',chat.pairs.map(p=>p.usage?.total))
    assert.deepEqual(list.map(t=>t.id).sort(),[first.id,second.id].sort())
    if(second.storage==='native'){
      assert.ok(second.projectId)
      const {data:projects}=await call(5,'project/list',{})
      const entry=projects.find(p=>p.id===second.projectId)
      assert.ok(entry?.roots.some(r=>fs.realpathSync.native(r.path)===fs.realpathSync.native(project)))
      const {data:group}=await call(6,'thread/list',{projectId:second.projectId})
      assert.deepEqual(group.map(t=>t.id),[second.id])
      console.log('Independent Codex project/list and thread/list returned the expected project and session')
    }
    assert.equal(a.name,'你是谁')
    assert.equal(b.name,'查看项目')
    assert.equal(a.ephemeral,false)
    assert.equal(b.ephemeral,false)
    assert.equal(fs.realpathSync.native(b.cwd),fs.realpathSync.native(project))
    assert.ok(fs.existsSync(a.cwd))
    const questions=t=>t.turns.map(x=>x.items.find(i=>i.type==='userMessage')?.content[0].text)
    assert.deepEqual(questions(a),['你是谁','再说两句'])
    assert.deepEqual(questions(b),['查看项目','读取测试文件'])
    assert.deepEqual(chat.pairs.slice(0,2).map(p=>p.usage.total),[7,7])
    if(process.argv.includes('--node-entry')||process.argv.includes('--installed'))assert.equal(first.storage,'native')
  }finally{
    proc.stdin.end()
    await closed
    clearTimeout(timer)
  }
}
async function checkStoredLink(exe,engine){
  const read=()=>JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8')).threads.find(t=>t.engine===engine&&t.projectId&&t[engine==='Codex'?'codexSession':'dshSession'])
  const key=engine==='Codex'?'codexSession':'dshSession'
  const old=read()
  if(old[key].storage!=='local')return
  fs.rmSync(path.join(root,'WebView2','EBWebView','DevToolsActivePort'),{force:true})
  process.argv.push('--node-entry')
  const app=await windowsApp(exe)
  try{
    const page=await app.firstWindow()
    page.setDefaultTimeout(11000)
    const {click,shot}=ui(page)
    await page.locator('.sidebar .thread').filter({hasText:old.title}).first().click()
    await threadAction(page,'会话详情')
    await click('关联到本机 '+engine)
    await shot('windows-link-'+engine.toLowerCase())
    await click('确认关联')
    await page.locator('.detailRows').getByText('已关联 '+engine).waitFor()
    assert.equal(read()[key].id,old[key].id)
    assert.equal(read()[key].storage,'native')
    if(engine==='Codex')assert.ok(read()[key].projectId)
    if(engine==='DSH'&&process.argv.includes('--attachments')){
      await click('关闭详情')
      await click('只读')
      await page.getByLabel('输入问题').fill('验证图片关联后的原会话')
      await click('发送')
      const answer=page.locator('.exchange').nth(old.pairs.length).locator('.prose,.failedTurn')
      await answer.waitFor({timeout:22000})
      assert.match(await answer.innerText(),/Local DSH reply lab-base/)
      assert.equal(read()[key].id,old[key].id)
    }
    console.log('Packaged '+engine+' project migration retained the native session ID')
  }catch(e){
    await ui(await app.firstWindow()).shot('windows-link-error')
    throw e
  }finally{await app.close();process.argv.pop()}
}
// Hold a real Codex writer open like the desktop viewer. Never use the signed-in profile.
async function checkWriter(page,home,observed,legacy){
  const workspace=path.join(root,'store','workspace.json')
  const state=()=>JSON.parse(fs.readFileSync(workspace,'utf8'))
  const original=state().threads.find(t=>!t.projectId)
  const parent=()=>state().threads.find(t=>t.id===original.id)
  const {id:threadId,scope,storage}=original.codexSession
  const dir=storage==='native'?home:path.join(root,'store','codex-sessions',scope)
  const cli=process.env.TEST_CODEX_EXE||require('../build/host/agents.js').detect().Codex.exe
  const proc=spawn(cli,['app-server','--disable','plugins','--disable','apps'],{
    cwd:root,windowsHide:true,stdio:['pipe','pipe','ignore'],
    env:{...process.env,CODEX_HOME:dir,CODEX_SQLITE_HOME:dir}
  })
  const closed=new Promise(resolve=>proc.once('close',resolve))
  const lines=require('node:readline').createInterface({input:proc.stdout})[Symbol.asyncIterator]()
  const write=msg=>proc.stdin.write(JSON.stringify(msg)+'\n')
  const call=async(id,method,params,allowBusy=false)=>{
    write({id,method,params})
    while(true){
      const {value,done}=await lines.next()
      assert.ok(!done,'fixture stopped before '+method)
      const msg=JSON.parse(value)
      if(msg.id!==id)continue
      if(allowBusy&&msg.error?.code===-32600&&msg.error.message==='thread '+threadId+' already has an active writer')return null
      assert.ok(!msg.error,method+': '+msg.error?.message)
      return msg.result
    }
  }
  const timer=setTimeout(()=>proc.kill(),115000)
  const {click,shot}=ui(page)
  const input=page.getByLabel('输入问题')
  const blocked='这是尚未发出的消息'
  try{
    await call(1,'initialize',{clientInfo:{name:'fixture_viewer',version:'1.0.0'},capabilities:{experimentalApi:true}})
    write({method:'initialized',params:{}})
    assert.equal((await call(2,'thread/read',{threadId,includeTurns:true})).thread.turns.length,1)
    let resume,rid=3
    if(storage==='native'){
      const held=page.locator('[data-writer=held]')
      await held.waitFor({timeout:10000})
      assert.equal(await call(rid++,'thread/resume',{threadId,excludeTurns:true},true),null)
      assert.equal(observed.length,1)
      await shot('codex-writer-held')
      await click('开始新会话')
      await held.waitFor({state:'detached'})
      const left=Date.now()
      while(!resume && Date.now()-left<5000){
        await page.waitForTimeout(100)
        resume=await call(rid++,'thread/resume',{threadId,excludeTurns:true},true)
      }
      assert.ok(resume,'linku did not release its idle writer')
      console.log('Second app-server read history, detected native writer and acquired it',Date.now()-left,'ms after switching out')
      await page.locator('.recentThreads .thread').filter({hasText:original.title}).first().click()
      await page.locator('[data-writer=occupied]').waitFor({timeout:10000})
      assert.equal(observed.length,1)
    }else resume=await call(rid++,'thread/resume',{threadId,excludeTurns:true})
    assert.equal(resume.thread.status.type,'idle')
    await input.fill(blocked)
    await click('发送')
    await page.locator('.liveStatus').filter({hasText:'释放会话'}).waitFor()
    if(process.argv.includes('--short-lock')){
      proc.stdin.end()
      await closed
      await page.locator('.exchange').nth(1).locator('.prose').waitFor({timeout:12000})
      assert.equal(parent().codexSession.id,threadId)
      assert.equal(state().threads.filter(t=>t.codexSession).length,1)
      assert.equal(observed.length,2)
      assert.ok(observed[1].previous)
      console.log('Temporary Codex writer released, resumed the original thread and sent exactly once')
      return
    }
    await ui(page).button('等待原会话').waitFor({timeout:11000})
    assert.ok(parent().pairs.at(-1).resumeBlocked)
    assert.equal(observed.length,1)
    await shot('codex-writer')
    await click('等待原会话')
    await page.locator('.liveStatus .timer').filter({hasText:/剩余 7\d 秒/}).waitFor()
    await click('停止等待')
    await page.locator('.failedTurn').filter({hasText:'已停止等待'}).waitFor()
    assert.equal(observed.length,1)
    await input.fill('保留原会话草稿')
    await click('分支续聊')
    await page.locator('.recentThreads .thread.selected').filter({hasText:'分支 · '}).waitFor({timeout:15000})
    await page.waitForFunction(text=>document.querySelector('textarea[aria-label="输入问题"]')?.value===text,blocked)
    assert.equal(observed.length,1)
    const fork=state().threads.find(t=>t.parentId===original.id)
    assert.ok(fork.codexSession?.id && fork.codexSession.id!==threadId)
    assert.equal(parent().codexSession.id,threadId)
    await click('发送')
    await page.locator('.exchange').nth(1).locator('.prose').waitFor({timeout:12000})
    assert.equal(observed.length,2)
    assert.ok(observed[1].previous)
    await page.locator('.recentThreads .thread').filter({hasText:original.title}).filter({hasNotText:'分支'}).first().click()
    await ui(page).button('等待原会话').waitFor()
    assert.equal(await input.inputValue(),'保留原会话草稿')
    await click('等待原会话')
    await page.locator('.liveStatus').filter({hasText:'释放会话'}).waitFor()
    const start=Date.now()
    if(process.argv.includes('--viewer-switch')){
      await call(rid++,'thread/unsubscribe',{threadId})
      await page.waitForTimeout(5200)
      await shot('codex-writer-wait')
      assert.equal(observed.length,2)
    }else{
      proc.stdin.end()
      await closed
    }
    await page.locator('.exchange').nth(1).locator('.prose').waitFor({timeout:80000})
    if(storage==='native')await page.locator('[data-writer=held]').waitFor()
    console.log('Original session resumed after',Date.now()-start,'ms')
    assert.equal(observed.length,3)
    assert.ok(observed[2].previous && !observed[2].branch)
    assert.equal(parent().codexSession.id,threadId)
    assert.equal(parent().pairs.length,2)
    assert.equal(await input.inputValue(),'保留原会话草稿')
    console.log('Idle Codex writer, no accidental send, '+(legacy?'legacy ':'')+'native fork with draft, independent context and same-ID recovery OK')
  }catch(e){await shot('codex-writer-error');throw e}
  finally{
    if(!proc.stdin.writableEnded)proc.stdin.end()
    await closed
    clearTimeout(timer)
  }
}
async function recentFiles(page,engine){
  const {click,shot}=ui(page)
  const location=page.locator('.recentAccess .folderFoot')
  const menu=page.locator('.recentAccess .scopePicker')
  const desktop=path.join(root,'test-desktop')
  const dest=path.join(desktop,'linku')
  const state=()=>JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8')).threads.find(t=>t.engine===engine&&!t.projectId)
  let turns=0,native
  async function select(name,label){
    await location.click()
    await menu.getByRole('button',{name,exact:true}).click()
    await location.filter({hasText:label}).waitFor()
  }
  async function send(question){
    await page.getByLabel('输入问题').fill(question)
    await click('发送')
    const done=page.locator('.responseTools').nth(turns++)
    await done.or(page.locator('.approvalCard')).or(page.locator('.failedTurn')).first().waitFor({timeout:25000})
    if(await page.locator('.approvalCard').count()){
      const detail=await page.locator('.approvalCard pre').innerText()
      assert.equal(engine,'Codex')
      assert.equal(question,'保存到测试目录')
      assert.equal(detail.trim(),path.join(dest,'sample.txt')+'\nfixture')
      await click('仅允许这一次')
    }
    await done.waitFor({timeout:15000})
    const thread=state(),session=(thread.codexSession||thread.dshSession).id
    assert.ok(session)
    if(native)assert.equal(native,session)
    native=session
    assert.equal(thread.pairs.length,turns)
    assert.equal(thread.pairs.at(-1).q,question)
    assert.equal(thread.pairs.at(-1).write,question!=='只读检查')
    assert.equal(await page.locator('.recentThreads .thread.selected').count(),1)
  }
  try{
    page.setDefaultTimeout(8000)
    if(engine==='DSH'){
      await click('选择引擎')
      await page.locator('.agentMenu button').filter({hasText:'DSH'}).click()
      await page.locator('.modelToggle span').filter({hasText:'lab-base'}).waitFor({timeout:14000})
    }
    await location.filter({hasText:'可编辑 · linku'}).waitFor()
    await location.click()
    await menu.waitFor()
    await shot('recent-files-'+engine)
    await page.keyboard.press('Escape')
    if(engine==='Codex'){
      await select('只读','只读')
      await send('只读检查')
      await select('linku','可编辑 · linku')
    }
    await send('保存到测试目录')
    const file=path.join(dest,engine==='DSH'?'sample.py':'sample.txt')
    assert.equal(fs.readFileSync(file,'utf8').trim(),engine==='DSH'?'print("fixture")':'fixture')
    if(engine==='DSH'){
      await addDshImage(page)
      await send('更新测试文件')
      assert.equal(fs.readFileSync(file,'utf8').trim(),'print("changed")')
    }
    await select('只读','只读')
    await send('只读检查')
    assert.ok(!fs.existsSync(path.join(dest,'denied.txt')))
    if(engine==='DSH'){
      await select('linku','可编辑 · linku')
      await send('检查目录范围')
      assert.equal(fs.existsSync(path.join(desktop,'outside.txt')),false)
      await select('桌面','可编辑 · 桌面')
      await send('保存到测试桌面')
      assert.equal(fs.readFileSync(path.join(desktop,'second.txt'),'utf8').trim(),'second')
      assert.equal(fs.existsSync(path.join(dest,'second.txt')),false)
      await send('在当前目录执行刚才的 Python 脚本')
    }
    await shot('recent-results-'+engine)
    console.log('Recent files',engine,turns,'turns with the same native ID, file contents and read-only scope OK')
  }catch(e){await shot('recent-files-error-'+engine);throw e}
}
async function codexLoopback(exe){
  const recent=process.argv.includes('--recent-files')
  const model=recent?'gpt-6.3-astra':'fixture'
  // Keep the simulated login outside the workbench data directory, as on a real installation.
  const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bb-test-codex-'))
  let calls=0
  const observed=[]
  const steerTest=process.argv.includes('--queue-steer')
  const instruction='优先检查订单状态'
  const gate=Promise.withResolvers()
  const server=require('node:http').createServer(async(req,res)=>{
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    if(req.url!=='/v1/responses'||req.headers.authorization!=='Bearer test-only'){
      res.writeHead(404);res.end();return
    }
    calls++
    const body=JSON.parse(Buffer.concat(chunks))
    const tools=body.tools?.map(t=>t.name)||[]
    if(process.argv.includes('--writer')){
      const input=JSON.stringify(body.input)
      observed.push({previous:input.includes('原会话测试标记')&&input.includes('linku Codex reply 1'),branch:input.includes('linku Codex reply 2')})
    }else if(process.argv.includes('--attachments')){
      const parts=body.input.flatMap(i=>Array.isArray(i.content)?i.content:[])
      observed.push({long:parts.some(p=>p.text?.includes(attachmentSample)&&p.text.includes('checkOrder')&&p.text.includes('updated')),
        picture:parts.some(p=>p.type==='input_image' && p.image_url?.startsWith('data:image/png;base64,'))})
    }else observed.push({tools,output:body.input?.filter(i=>i.type==='function_call_output').at(-1)?.output,
      guided:steerTest&&JSON.stringify(body.input).includes(instruction)})
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    const send=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n')
    const text='linku Codex reply '+(calls<=3?calls:calls===5?4:5)
    const tool=recent?([2,4].includes(calls)?'apply_patch':null):steerTest?null:calls===4?'list_project_files':calls===6?'read_project_file':null
    if(recent&&calls===2)assert.ok(JSON.stringify(body.input).includes('本轮已允许文件编辑'))
    const item=tool==='apply_patch'?{type:'custom_tool_call',name:tool,id:'ct_'+calls,call_id:'call_'+calls,status:'completed',
      input:'*** Begin Patch\n*** Add File: '+(calls===2?'sample.txt':path.join(root,'test-desktop','linku','denied.txt'))+'\n+fixture\n*** End Patch\n'}
      :tool?{type:'function_call',name:tool,id:'fc_'+calls,call_id:'call_'+calls,
      arguments:JSON.stringify({path:calls===4?'.':'测试 文件.txt'}),status:'completed'}
      :{type:'message',id:'msg_'+calls,role:'assistant',content:[{type:'output_text',text,annotations:[]}],status:'completed'}
    const response={id:'resp_'+calls,model,object:'response',status:'in_progress',output:[],created_at:Math.floor(Date.now()/1000)}
    send('response.created',{response})
    // Codex can replace the in-flight request immediately after turn/steer.
    if(steerTest)await gate.promise
    if(res.destroyed)return
    send('response.output_item.added',{output_index:0,item:{...item,status:'in_progress',content:[]}})
    if(!tool)send('response.output_text.delta',{item_id:item.id,content_index:0,output_index:0,delta:text})
    send('response.output_item.done',{output_index:0,item})
    send('response.completed',{response:{...response,status:'completed',output:[item],usage:{input_tokens:2,output_tokens:5,total_tokens:7}}})
    res.end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try{
    const url='http://127.0.0.1:'+server.address().port+'/v1'
    fs.writeFileSync(path.join(home,'config.toml'),[
      'windows.sandbox="elevated"',
      'model="'+model+'"','model_provider="loopback"','check_for_update_on_startup=false','[analytics]','enabled=false',
      '[model_providers.loopback]','name="loopback"','base_url="'+url+'"','wire_api="responses"','env_key="LOOPBACK_KEY"'
    ].join('\n'))
    Object.assign(process.env,{CODEX_HOME:home,CODEX_SQLITE_HOME:home,LOOPBACK_KEY:'test-only',NO_PROXY:'127.0.0.1,localhost',BULLBEAR_CODEX_PROXY:'off'})
    delete process.env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE
    const project=path.join(root,'中文项目 测试')
    fs.mkdirSync(project)
    fs.writeFileSync(path.join(project,'测试 文件.txt'),'fixture read verified')
    fs.writeFileSync(path.join(project,'.env'),'IGNORED=private-fixture')
    const data=require('../build/host/data.js').seed()
    data.projects.push({id:'fixture',name:'codex-test',dir:project,git:false})
    fs.mkdirSync(path.join(root,'store'))
    fs.writeFileSync(path.join(root,'store/workspace.json'),JSON.stringify(data))
    let app=await windowsApp(exe)
    try{
      let page=await app.firstWindow()
      let {click}=ui(page)
      page.setDefaultTimeout(6000)
      await page.locator('.startChat h1').getByText('codex-test').waitFor()
      await click('开始新会话')
      if(recent){
        await recentFiles(page,'Codex')
        assert.equal(calls,5)
        return
      }
      if(process.argv.includes('--writer')){
        const legacy=process.argv.includes('--legacy')
        await page.getByLabel('输入问题').fill('原会话测试标记')
        await click('发送')
        await page.locator('.responseTools').waitFor({timeout:18000})
        if(legacy){
          await app.close()
          const ws=path.join(root,'store','workspace.json')
          const data=JSON.parse(fs.readFileSync(ws,'utf8'))
          for(const t of data.threads)for(const p of t.pairs)delete p.nativeTurn
          fs.writeFileSync(ws,JSON.stringify(data))
          fs.rmSync(path.join(root,'WebView2','EBWebView','DevToolsActivePort'),{force:true})
          app=await windowsApp(exe)
          page=await app.firstWindow()
          page.setDefaultTimeout(6000)
          await page.locator('.recentThreads .thread').filter({hasText:'原会话测试标记'}).click()
          await page.locator('.responseTools').waitFor()
        }
        await page.waitForTimeout(1400)
        await checkWriter(page,home,observed,legacy)
        return
      }
      if(process.argv.includes('--native-compact')){
        const input=page.getByLabel('输入问题')
        await input.fill('本地续接示例')
        await click('发送')
        await page.locator('.prose').filter({hasText:'linku Codex reply 1'}).waitFor({timeout:20000})
        await click('上下文与能力')
        await click('压缩上下文')
        const response=page.waitForResponse(r=>r.url().endsWith('/api/compact'),{timeout:40000})
        await click('确认压缩')
        const result=await response
        assert.ok(result.ok(),await result.text())
        await page.locator('dialog').waitFor({state:'hidden'})
        await click('上下文与能力')
        await ui(page).shown('已压缩')
        await page.keyboard.press('Escape')
        await input.fill('压缩后继续')
        await click('发送')
        await page.locator('.exchange').nth(1).locator('.prose').waitFor({timeout:24000})
        assert.equal(await page.locator('.exchange').count(),2)
        console.log('Packaged native Codex compact and follow-up OK, original transcript retained')
        if(process.argv.includes('--export-dialog')){
          const probe=path.join(root,'PickerBounds.exe')
          execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
            ['/nologo','/codepage:65001','/target:exe','/platform:x64','/out:'+probe,'/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
            path.resolve('tests/PickerBounds.cs')],{windowsHide:true,stdio:'inherit'})
          for(const kind of ['Markdown','PDF','PNG 长图']){
            await threadAction(page,'导出会话')
            console.log('Testing native Save As for',kind)
            await click(kind)
            execFileSync(probe,[String(app.pid),'export'],{windowsHide:true,stdio:'inherit',timeout:9000})
            await page.locator('dialog').waitFor({state:'hidden'})
            const ext={'Markdown':'md','PDF':'pdf','PNG 长图':'png'}[kind]
            const bytes=fs.readFileSync(path.join(root,'fixture.'+ext))
            if(ext==='md')assert.match(bytes.toString(),/linku Codex reply 1/)
            else assert.ok(ext==='pdf'?bytes.toString('ascii',0,4)==='%PDF':bytes.readUInt32BE()===0x89504e47)
          }
          console.log('Packaged export: native Save As files verified')
        }
        return
      }
      if(process.argv.includes('--attachments')){
        try{
          await checkAttachments(page)
          assert.ok(observed.some(r=>r.long&&r.picture),JSON.stringify(observed))
          console.log('Real Codex input at loopback contains full text, code and native image')
        }catch(e){ await ui(page).shot('attachment-exe-failure');throw e }
        return
      }
      if(steerTest){
        const input=page.getByLabel('输入问题')
        const rows=page.locator('.queueRow')
        const state=()=>JSON.parse(fs.readFileSync(path.join(root,'store/workspace.json'),'utf8')).threads[0]
        try{
          await input.fill('梳理交易流程')
          await click('发送')
          await page.locator('.liveStatus').waitFor()
          for(let i=0;i<120&&!calls;i++)await page.waitForTimeout(100)
          assert.equal(calls,1)
          for(const text of ['旧的排队问题',instruction]){
            await input.fill(text)
            await input.press('Enter')
            await rows.getByText(text,{exact:true}).waitFor()
          }
          await rows.first().getByLabel('编辑排队消息').click()
          await page.waitForFunction(()=>document.activeElement?.value==='旧的排队问题')
          await input.fill('保存新的排队问题')
          await rows.last().getByRole('button',{name:'引导',exact:true}).click()
          await page.locator('.personalQuestion small').filter({hasText:instruction}).waitFor()
          assert.equal(await input.inputValue(),'保存新的排队问题')
          await ui(page).shot('windows-queue-edit')
          gate.resolve()
          await page.locator('.responseTools').waitFor({timeout:18000})
          assert.equal(state().pairs.length,1)
          assert.deepEqual(state().pairs[0].steers,[instruction])
          assert.equal(state().queue[0].text,'旧的排队问题')
          assert.ok(observed.some(turn=>turn.guided),'Codex did not forward the steering instruction')
          await input.press('Enter')
          await page.locator('.responseTools').nth(1).waitFor({timeout:18000})
          assert.deepEqual(state().pairs.map(p=>p.q),['梳理交易流程','保存新的排队问题'])
          assert.equal(state().queue.length,0)
          await ui(page).shot('windows-queue-result')
          console.log('Real Codex turn/steer reached the loopback model. Edited head waited and ran once.')
          return
        }catch(e){
          await ui(page).shot('windows-queue-error')
          console.log('Loopback requests',calls,'guided',observed.map(x=>x.guided))
          throw e
        }finally{gate.resolve()}
      }
      for(const [i,q] of ['你是谁','再说两句','单轮消息','查看项目','读取测试文件'].entries()){
        if(i===1){
          await app.close()
          fs.rmSync(path.join(root,'WebView2','EBWebView','DevToolsActivePort'),{force:true})
          app=await windowsApp(exe)
          page=await app.firstWindow()
          page.setDefaultTimeout(6000)
          click=ui(page).click
          await page.locator('.startChat h1').getByText('codex-test').waitFor()
          await page.locator('.recentThreads .thread').filter({hasText:'改名后继续'}).click()
          await page.locator('.recentThreads .thread.selected').filter({hasText:'改名后继续'}).waitFor()
        }
        if(i===2){
          await click('输入选项')
          await click('保存并续接 Codex 会话')
          await ui(page).button('单轮').waitFor()
        }
        if(i===3){
          await click('在 codex-test 新建会话')
          await click('只读')
        }
        await page.locator('.modelToggle span').filter({hasText:'fixture'}).waitFor()
        await page.getByLabel('输入问题').fill(q)
        await click('发送')
        const turn=page.locator('.exchange').nth(i>=3?i-3:i)
        await turn.locator('.responseTools,.failedTurn').waitFor({timeout:45000})
        assert.equal((await turn.locator('.prose,.failedTurn').innerText()).trim(),'linku Codex reply '+(i+1))
        if(i===0){
          await page.locator('.recentThreads .thread.selected').dblclick()
          await page.locator('.threadRename').fill('改名后继续')
          await page.locator('.threadRename').press('Enter')
          await page.locator('.toolbar .sessionName').filter({hasText:'改名后继续'}).waitFor()
        }
        if(i===1){
          await threadAction(page,'会话详情')
          await ui(page).button('复制 Codex 会话 ID').waitFor()
          await ui(page).shot('codex-session'+(process.argv.includes('--normal-exe')?'':'-node'))
          await click('关闭详情')
        }
      }
      assert.equal(calls,7)
      for(const {tools} of observed){
        for(const name of ['list_project_files','read_project_file'])assert.ok(tools.includes(name))
      }
      const chat=JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8')).threads.find(t=>t.title==='改名后继续')
      assert.equal(chat.projectId,undefined)
      assert.equal(chat.recentFolder.dir,path.join(root,'test-desktop','linku'))
      assert.ok(chat.pairs.every(p=>p.write===true))
      assert.deepEqual(JSON.parse(observed[4].output).entries,['测试 文件.txt'])
      assert.equal(JSON.parse(observed[6].output).text,'fixture read verified')
      for(const summary of await page.locator('.toolSummary').all()){
        if(await summary.getAttribute('aria-expanded')==='false')await summary.click()
      }
      for(const label of ['查看目录','读取文件']){
        const row=page.locator('.toolRow').filter({hasText:label})
        assert.equal(await row.locator('svg.good').count(),1)
      }
      assert.equal(fs.readFileSync(path.join(project,'测试 文件.txt'),'utf8'),'fixture read verified')
      const repo=JSON.parse(fs.readFileSync(path.join(root,'store/workspace.json'),'utf8')).threads.find(t=>t.projectId==='fixture')
      assert.doesNotMatch(JSON.stringify(repo),/fixture read verified|private-fixture/)
      assert.ok(repo.pairs.every(p=>p.write===false))
      await ui(page).shot('codex-project-reader')
      await threadAction(page,'会话详情')
      console.log('Packaged Codex project storage',repo.codexSession?.storage)
      if(repo.codexSession?.storage==='native')await page.locator('.detailRows').getByText('已关联 Codex').waitFor()
      else await ui(page).button('关联到本机 Codex').waitFor()
      await ui(page).shot('windows-codex-project')
      await click('关闭详情')
      console.log('Packaged Codex: chat, restart, isolated turn, project list/read after resume, tools and duplicate activation OK')
    }finally{await app.close()}
    await verifyCodexHistory(home,project)
    await checkStoredLink(exe,'Codex')
    assert.equal(calls,7)
  }finally{
    server.closeAllConnections();server.close()
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:8,retryDelay:150})
  }
}
async function queueFollowUps(page){
  const question=page.getByLabel('输入问题')
  for(const text of ['还有呢','继续']){
    await question.fill(text)
    await question.press('Enter')
    await page.locator('.queue').getByText(text,{exact:true}).waitFor()
  }
  assert.equal(await page.locator('.queue > .inline').count(),2)
  assert.equal(await ui(page).button('继续队列').count(),0)
}
async function checkFollowUps(page){
  const turns=page.locator('.exchange')
  await turns.nth(5).locator('.prose').waitFor({timeout:35000})
  assert.equal(await turns.count(),6)
  assert.match(await turns.nth(4).locator('.questionLine').innerText(),/还有呢/)
  assert.match(await turns.nth(5).locator('.questionLine').innerText(),/继续/)
  assert.equal(await page.locator('.queue').count(),0)
  assert.equal(await page.locator('dialog[open]').count(),0)
}
// Repeat the same desktop-project writes under the portable and installed EXEs.
// Only the test workspace and synthetic loopback messages are shared between launches.
async function dshResumeWrite(exe,actions){
  const os=require('node:os')
  const desktop=fs.realpathSync.native(path.join(os.homedir(),'Desktop'))
  const base=fs.mkdtempSync(path.join(desktop,'bb-write-'))
  const repo=path.join(base,'dsh-chatbot')
  const demo=path.join(repo,'demo')
  const first=path.join(demo,'sample_quick_sort.py')
  const second=path.join(demo,'sample_debounce.js')
  const data=require('../build/host/data.js').seed()
  const fixture='能看到当前项目吗'
  const py='def sample(values):\n    return sorted(values)\n'
  const js='export const sample = () => true\n'
  for(const index of Object.keys(actions))delete actions[index]
  for(const index of [2,5]){
    actions[index]=['write',{file_path:'demo\\sample_quick_sort.py',content:py}]
    actions[index+1]=['write',{file_path:'demo\\sample_debounce.js',content:js}]
  }
  const file=path.join(root,'store','workspace.json')
  let previous
  try{
    fs.mkdirSync(demo,{recursive:true})
    data.projects.push({id:'demo',name:'dsh-chatbot',dir:repo,git:false})
    data.lastProjectId='demo'
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,JSON.stringify(data))
    const portable=portableLauncher(require('../package.json').version)
    assert.ok(fs.readFileSync(portable).equals(fs.readFileSync(exe)),'Expected identical launchers for this comparison')
    for(const [phase,target] of [['portable',portable],['installed',exe]]){
      fs.rmSync(path.join(root,'WebView2','EBWebView','DevToolsActivePort'),{force:true})
      const app=await windowsApp(target)
      const page=await app.firstWindow()
      page.setDefaultTimeout(13000)
      try{
        const {click,button,shot}=ui(page)
        await page.locator('.startChat h1').getByText('dsh-chatbot').waitFor()
        const send=async (text,n,grant=false)=>{
          await page.getByLabel('输入问题').fill(text)
          await click('发送')
          if(grant)await click('允许本会话编辑')
          const row=page.locator('.exchange').nth(n)
          await row.locator('.prose,.failedTurn').waitFor({timeout:25000})
          assert.equal(await row.locator('.failedTurn').count(),0)
          return row
        }
        if(phase==='portable'){
          await click('选择引擎')
          await page.locator('.agentMenu button').filter({hasText:'DSH'}).click()
          await page.locator('.modelToggle span').filter({hasText:'lab-base'}).waitFor()
          await send(fixture,0,true)
        }else{
          await page.locator('.sidebar .thread').filter({hasText:fixture}).first().click()
          await page.locator('.exchange').nth(1).waitFor()
          if(await button('编码').getAttribute('aria-pressed')!=='true')await click('编码')
        }
        const row=await send('写俩代码我看看',phase==='portable'?1:2,phase==='installed')
        const summary=row.locator('.toolSummary')
        await summary.waitFor()
        if(await summary.getAttribute('aria-expanded')==='false')await summary.click()
        const t=JSON.parse(fs.readFileSync(file,'utf8')).threads.find(t=>t.title===fixture)
        const last=t.pairs.at(-1)
        assert.equal(last.write,true)
        const statuses=last.tools.filter(x=>x.label==='更改文件').map(x=>x.status)
        console.log('Desktop project',phase,'session',t.dshSession?.storage,'write flags',statuses,'files',fs.existsSync(first),fs.existsSync(second))
        await shot('desktop-write-'+phase)
        if(phase==='portable'){
          previous=t.dshSession
          if(fs.existsSync(first))fs.unlinkSync(first)
          if(fs.existsSync(second))fs.unlinkSync(second)
        }else{
          assert.equal(t.dshSession.id,previous.id)
          assert.equal(t.pairs.length,3)
          assert.deepEqual(statuses,['done','done'])
          assert.equal(fs.readFileSync(first,'utf8').trim(),py.trim())
          assert.equal(fs.readFileSync(second,'utf8').trim(),js.trim())
          console.log('Old DSH session resumed without changing ID. Both original file names and contents verified.')
        }
      }catch(e){await ui(page).shot('desktop-write-error');throw e}finally{await app.close()}
    }
  }finally{
    if(path.dirname(base)===desktop&&path.basename(base).startsWith('bb-write-')&&fs.realpathSync.native(base)===base){
      for(const name of [first,second])if(fs.existsSync(name))fs.unlinkSync(name)
      for(const dir of [demo,repo,base])if(fs.existsSync(dir)&&!fs.readdirSync(dir).length)fs.rmdirSync(dir)
    }
  }
}
async function dshLoopback(exe){
  const withImages=process.argv.includes('--attachments')
  const imageCounts=[]
  const received=[],shellOffered=[],toolReplies=[]
  let resumedChat=false
  const actions={
    3:['write',{file_path:'check.ts',content:'export const active = true\n'}],
    5:['pwsh',{description:'List the test folder',command:'Get-ChildItem -Force | Select-Object Mode,Length,LastWriteTime,Name | Format-Table -AutoSize'}],
    7:['glob',{pattern:'*.ts'}],
    8:['read',{file_path:'check.ts'}],
    9:['write',{file_path:'verified.ts',content:'export const checked = true\n'}]
  }
  const server=require('node:http').createServer(async(req,res)=>{
    const body=[]
    for await(const data of req)body.push(data)
    if(req.headers.authorization!=='Bearer temporary-dsh-key'||req.url!=='/v1/chat/completions'){
      res.writeHead(401);res.end();return
    }
    const {model,tools,messages}=JSON.parse(Buffer.concat(body).toString())
    if(withImages){
      const parts=messages.flatMap(m=>Array.isArray(m.content)?m.content:[])
      imageCounts.push(parts.filter(p=>p.type==='image_url'&&p.image_url?.url?.startsWith('data:image/png;base64,iVBOR')).length)
    }
    if(received.length===1)resumedChat=messages.some(m=>m.role==='assistant'&&JSON.stringify(m.content).includes('Local DSH reply lab-alt'))
    received.push(model)
    if(received.length===11)await new Promise(resolve=>setTimeout(resolve,3200))
    shellOffered.push(!!tools?.some(t=>t.function.name==='pwsh'))
    if(messages.at(-1)?.role==='tool')toolReplies.push(String(messages.at(-1).content))
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    const chunk={id:'chatcmpl_mock',model,object:'chat.completion.chunk',created:Math.floor(Date.now()/1000)}
    const editing=actions[received.length]
    const delta=editing ? {role:'assistant',content:null,tool_calls:[{
      index:0,id:'call_test_'+received.length,type:'function',function:{name:editing[0],arguments:JSON.stringify(editing[1])}
    }]} : {role:'assistant',content:'Local DSH reply '+model}
    for(const entry of [{delta,finish_reason:null},{delta:{},finish_reason:editing?'tool_calls':'stop'}]){
      res.write('data: '+JSON.stringify({...chunk,choices:[{index:0,...entry}]})+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bb-dsh-profile-'))
  const outside=process.argv.includes('--installed')?fs.realpathSync.native(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bb-external-project-'))):undefined
  try{
    const profile=path.join(home,'profiles','desktop')
    fs.mkdirSync(profile,{recursive:true})
    const provider={api:'openai-completions',apiKeyEnv:'BULLBEAR_TEST_REFERENCE',
      baseURL:'http://127.0.0.1:'+server.address().port+'/v1',displayName:'Desk',
      models:['lab-base','lab-alt'].map(id=>({id,name:id,input:withImages&&id==='lab-base'?['text','image']:undefined}))}
    fs.writeFileSync(path.join(home,'.credentials.yaml'),JSON.stringify({version:1,refs:{BULLBEAR_TEST_REFERENCE:'temporary-dsh-key'}}))
    fs.writeFileSync(path.join(profile,'cordis.patch.yml'),JSON.stringify([
      {id:'agent-default-model',config:{provider:'lab',model:'lab-base'}},
      {id:'llm-pi-ai',config:{providers:{lab:provider}}}
    ]))
    process.env.DSH_HOME=home
    if(process.argv.includes('--recent-files')){
      assert.ok(withImages)
      const desktop=path.join(root,'test-desktop'),file=path.join(desktop,'linku','sample.py')
      for(const key of Object.keys(actions))delete actions[key]
      actions[1]=['write',{file_path:file,content:'print("fixture")\n'}]
      actions[3]=['edit',{file_path:file,old_string:'fixture',new_string:'changed'}]
      actions[5]=['write',{file_path:path.join(desktop,'linku','denied.txt'),content:'denied'}]
      actions[7]=['write',{file_path:path.join(desktop,'outside.txt'),content:'denied'}]
      actions[9]=['write',{file_path:path.join(desktop,'second.txt'),content:'second'}]
      actions[11]=['pwsh',{description:'Run local fixture',command:'python ./linku/sample.py'}]
      const app=await windowsApp(exe)
      try{await recentFiles(await app.firstWindow(),'DSH')}finally{await app.close()}
      assert.equal(received.length,12)
      assert.equal(shellOffered[4],false)
      assert.equal(shellOffered[10],true)
      assert.match(toolReplies[5],/changed/)
      assert.match(toolReplies[3],/denied/)
      assert.equal(imageCounts[2],1)
      assert.match(toolReplies[2],/read-only/)
      return
    }
    if(process.argv.includes('--dsh-resume-write')){
      assert.ok(process.argv.includes('--installed')&&process.argv.includes('--normal-exe'))
      await dshResumeWrite(exe,actions)
      assert.equal(received.length,7)
      return
    }
    // Exercise project edits outside the source tree, independently of the test workspace.
    const repository=path.join(outside||root,'demo-repository')
    await testDesktop(exe,true,repository)
    assert.deepEqual(received,['lab-alt',...Array(12).fill('lab-base')])
    assert.ok(resumedChat,'missing previous native DSH response')
    if(withImages){
      assert.deepEqual(imageCounts.slice(0,7),[0,1,1,1,1,1,2])
      console.log('Packaged DSH: standalone PNG, project image, headless follow-up and second image in the same session OK')
    }
    assert.equal(shellOffered[4],true)
    assert.ok(shellOffered.slice(6).every(v=>!v))
    assert.match(toolReplies[1],/hello\.txt/)
    assert.match(toolReplies[2],/check\.ts/)
    assert.match(toolReplies[3],/export const active = true/)
    assert.equal(fs.existsSync(path.join(home,'profiles','headless')),false)
    const history=require('../build/host/history.js').readHistory('DSH')
    const active=JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8')).threads.find(t=>t.dshSession)
    if(active.dshSession.storage==='native'){
      assert.equal(history.rows.length,1)
      assert.equal(history.rows[0].count,6)
      assert.equal(fs.realpathSync.native(history.rows[0].folder),fs.realpathSync.native(repository))
      console.log('DSH native directory contains one project session with all six turns')
    }else{
      assert.equal(history.rows.length,0)
      assert.equal(fs.existsSync(path.join(root,'store','dsh-sessions',active.dshSession.scope)),true)
      console.log('DSH local storage fallback verified')
      await checkStoredLink(exe,'DSH')
      const linked=require('../build/host/history.js').readHistory('DSH')
      assert.equal(linked.rows.length,1)
      assert.equal(linked.rows[0].count,withImages?7:6)
      assert.equal(received.length,withImages?14:13)
      if(withImages)assert.equal(imageCounts.at(-1),2)
    }
    console.log('Packaged DSH chat: explicit and inherited model replies OK, source profile unchanged')
  }finally{
    server.closeAllConnections();server.close()
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:8,retryDelay:150})
    if(outside&&path.dirname(outside)===fs.realpathSync.native(require('node:os').tmpdir())&&path.basename(outside).startsWith('bb-external-project-')){
      await fs.promises.rm(outside,{recursive:true,force:true,maxRetries:8,retryDelay:150})
    }
  }
}
const treeExample=[
  'OrderService.setEntrust',
  '    ├── 旧逻辑    EntrustEnter',
  '    ├── 普通委托  placeOrder → placeOrderV1',
  '    └── 策略委托  placeDayBasedStgOrder'
].join('\n')
const codeExample='function isValid(value: number) {\n    return value > 0 && value < 100\n}'
const copyExamples={
  7:{engine:'Codex',text:['调用关系如下。','','~~~text',treeExample,'~~~','','下面是参数校验示例。','','~~~ts',codeExample,'~~~'].join('\n')},
  6:{engine:'OpenCode',text:'纯文本回复，包含 **加粗** 和行内代码 \x60a < b\x60。'},
  5:{engine:'DSH',text:[
    '3. 包含代码的列表','','   \x60\x60\x60html demo.html','   <span>中文 & 文字</span>  ','','   \t<!-- 空行 -->','   \x60\x60\x60','',
    '> ~~~','> '+'very-long-line-'.repeat(20),'> ~~~','','| 名称 | 值 |','|:--|--:|','| 项目 | 10 |','',
    '    indented()','','~~~python','print("未闭合代码块")'].join('\n')}
}
async function checkCopy(page){
  // Isolated clipboard sinks. Never overwrite or inspect the desktop clipboard.
  await page.evaluate(()=>{
    window.testCopies=[]
    window.copyMode='async'
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(text){
      if(window.copyMode!=='async')throw Error('Not available')
      window.testCopies.push(text)
    }}})
    document.execCommand=command=>{
      const field=document.activeElement
      if(window.copyMode!=='selection'||command!=='copy'||!field.matches('textarea.copySource'))return false
      window.testCopies.push(field.value.slice(field.selectionStart,field.selectionEnd))
      return true
    }
  })
  const line=page.locator('.answerLine')
  const blocks=line.locator('.answerBlock')
  const replyCopy=line.locator('.responseTools .copyAction')
  const read=()=>page.evaluate(()=>window.testCopies)
  const verify=async(button,expected)=>{
    const old=await read()
    await button.click()
    assert.deepEqual(await read(),[...old,expected])
    assert.equal(await button.getAttribute('data-result'),'done')
  }
  const choose=async index=>{
    await page.locator('.projectTree .thread').filter({hasText:'项目任务 '+index}).click()
    await line.locator('.byline .engine').filter({hasText:copyExamples[index].engine}).waitFor()
    await replyCopy.waitFor()
  }
  try{
    await choose(7)
    assert.deepEqual(await blocks.locator('.blockTools span').allTextContents(),['纯文本','TypeScript'])
    await page.mouse.move(0,0)
    await page.evaluate(()=>document.fonts.ready.then(()=>true))
    const capture=async name=>{
      const box=await line.boundingBox()
      await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled',
        clip:{x:box.x-12,y:box.y-12,width:box.width+24,height:box.height+24}})
    }
    const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme}))
    await capture('copy-reply')
    await page.evaluate(()=>document.documentElement.dataset.theme='dark')
    await capture('copy-dark')
    await page.setViewportSize({width:390,height:866})
    await page.evaluate(()=>document.querySelector('.dialogue').scrollTop=0)
    assert.ok(await line.evaluate(node=>node.scrollWidth<=node.clientWidth))
    await capture('copy-mobile')
    await page.setViewportSize({width:viewport.width,height:viewport.height})
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,viewport.theme)
    assert.deepEqual(await blocks.locator('.copyAction').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['复制文本','复制代码'])
    await verify(blocks.first().locator('.copyAction'),treeExample)
    await verify(blocks.last().locator('.copyAction'),codeExample)
    await verify(replyCopy,copyExamples[7].text)
    await choose(6)
    assert.equal(await blocks.count(),0)
    assert.equal(await line.locator('.prose strong').innerText(),'加粗')
    assert.equal(await line.locator('.prose code').innerText(),'a < b')
    await verify(replyCopy,copyExamples[6].text)
    await choose(5)
    assert.equal(await blocks.count(),4)
    assert.equal(await line.locator('.prose ol').getAttribute('start'),'3')
    assert.equal(await line.locator('.prose td').last().textContent(),'10')
    assert.equal(await blocks.locator('code span').count(),0)
    await verify(blocks.nth(0).locator('.copyAction'),'<span>中文 & 文字</span>  \n\n\t<!-- 空行 -->')
    const wrap=blocks.nth(1).locator('.wrapCode')
    const wide=()=>blocks.nth(1).locator('pre').evaluate(n=>n.scrollWidth>n.clientWidth+1)
    assert.equal(await wide(),true)
    await wrap.click()
    assert.equal(await wide(),false)
    assert.equal(await blocks.nth(0).locator('.wrapCode').getAttribute('aria-pressed'),'false')
    await verify(blocks.nth(1).locator('.copyAction'),'very-long-line-'.repeat(20))
    await page.evaluate(()=>window.copyMode='selection')
    await verify(blocks.nth(2).locator('.copyAction'),'indented()')
    assert.equal(await page.locator('.copySource').count(),0)
    await verify(blocks.nth(3).locator('.copyAction'),'print("未闭合代码块")')
    await page.evaluate(()=>window.copyMode='failed')
    const before=await read()
    await replyCopy.click()
    assert.equal(await replyCopy.getAttribute('data-result'),'failed')
    assert.deepEqual(await read(),before)
    assert.equal(await page.locator('.copySource').count(),0)
    console.log('Copy: three engines, raw Markdown, text trees, multiple and nested blocks, wrapping, fallback and errors OK')
  }finally{
    await page.evaluate(()=>{
      delete navigator.clipboard
      delete document.execCommand
      delete window.testCopies
      delete window.copyMode
    })
  }
}
async function checkUsage(page){
  const panel=page.locator('.usageSummary')
  const summary=ui(page).button('用量统计')
  const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}))
  await summary.click()
  await panel.locator('progress').first().waitFor()
  await page.evaluate(()=>document.fonts.ready.then(()=>true))
  const capture=async name=>{
    await page.mouse.move(0,0)
    const box=await panel.boundingBox()
    await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled',
      clip:{x:box.x-14,y:box.y-6,width:box.width+28,height:box.height+4}})
  }
  for(const width of [viewport.width,430,390,320]){
    if(width!==viewport.width)await page.setViewportSize({width,height:800})
    for(const label of ['模型','项目','账号配置','引擎']){
      await panel.getByRole('button',{name:label,exact:true}).click()
      const rows=await panel.locator('.usageRow').evaluateAll(nodes=>nodes.map(row=>{
        const [name,bar,count]=row.children
        const box=bar.getBoundingClientRect()
        return {left:name.getBoundingClientRect().left,bar:box.x,width:box.width,right:count.getBoundingClientRect().right,
          value:bar.value,max:bar.max,clipped:count.scrollWidth>count.clientWidth,
          fullLabel:name.title===name.textContent,ellipsis:name.scrollWidth>name.clientWidth}
      }))
      assert.deepEqual(rows.map(row=>row.value),[25533,9851])
      for(const r of rows){
        assert.equal(r.max,35384)
        assert.ok(r.fullLabel&&!r.clipped&&r.width>40)
        for(const key of ['left','bar','width','right'])assert.equal(r[key],rows[0][key],label+' '+width+'px '+key)
      }
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth))
      if(label==='账号配置')assert.ok(rows[0].ellipsis)
      if(label==='模型')assert.ok(!rows[0].ellipsis,'Keep the model name visible at '+width+'px')
      if(label==='模型'&&width===viewport.width){
        await capture('usage-aligned')
        await page.evaluate(()=>document.documentElement.dataset.theme='dark')
        await capture('usage-aligned-dark')
        await page.evaluate(()=>document.documentElement.dataset.theme='light')
      }
      if(label==='模型'&&width===320)await capture('usage-aligned-narrow')
    }
  }
  for(const period of ['周','月','日']){
    await panel.getByRole('button',{name:period,exact:true}).click()
    assert.equal(await panel.locator('progress').count(),2)
    await panel.getByRole('button',{name:'上一'+period,exact:true}).click()
    assert.equal(await panel.locator('progress').count(),0)
    await panel.getByRole('button',{name:'下一'+period,exact:true}).click()
    assert.equal(await panel.locator('progress').count(),2)
  }
  await page.setViewportSize(viewport)
  console.log('Usage: date navigation and aligned labels, bars and counts in all four groups at desktop, 430px, 390px and 320px')
}
async function checkPanelWidths(page){
  const {click,shot}=ui(page)
  const left=page.locator('.sidebar > .panelDivider')
  const right=page.locator('.changesRail > .panelDivider')
  const widths=()=>page.evaluate(()=>['.sidebar','.chatColumn','.changesRail'].map(s=>document.querySelector(s)?.offsetWidth||0))
  const drag=async (locator,dx)=>{
    await locator.waitFor()
    const {x,y,width,height}=await locator.boundingBox()
    await page.mouse.move(x+width/2,y+height/2)
    await page.mouse.down()
    await page.mouse.move(x+width/2+dx,y+height/2,{steps:8})
    await page.mouse.up()
  }
  const checkSaved=async (sidebarWidth,panelWidth)=>{
    await page.waitForFunction(([l,r])=>{
      const a=document.querySelector('.sidebar'),b=document.querySelector('.changesRail')
      return a?.offsetWidth===l&&b?.offsetWidth===r
    },[sidebarWidth,panelWidth])
    const file=path.join(root,'store','workspace.json')
    for(let n=0;n<40;n++){
      const saved=JSON.parse(fs.readFileSync(file,'utf8')).preferences
      if(saved?.sidebarWidth===sidebarWidth&&saved?.panelWidth===panelWidth)return
      await page.waitForTimeout(50)
    }
    assert.fail('Panel widths were not saved')
  }
  try{
    await page.setViewportSize({width:1440,height:880})
    await page.locator('.projectFiles').waitFor()
    const [a,,b]=await widths()
    await drag(left,332-a)
    await drag(right,(await widths())[2]-414)
    console.log('Dragged panels',await widths())
    await checkSaved(332,414)
    await click('切换侧栏')
    assert.equal((await widths())[0],0)
    await click('切换侧栏')
    await click('hello.txt')
    await page.locator('.projectFiles.previewing').waitFor()
    await checkSaved(332,414)
    await click('代码变更')
    await page.locator('.changesRail:not(.projectFiles)').waitFor()
    await checkSaved(332,414)
    await click('项目文件')
    await checkSaved(332,414)
    await page.reload()
    await page.locator('.projectTree .thread').first().waitFor()
    if(!await right.isVisible())await click('项目文件')
    await checkSaved(332,414)
    await click('切换外观')
    await left.hover()
    await page.waitForTimeout(200)
    await shot('windows-panel-widths')
    await page.setViewportSize({width:1001,height:820})
    await page.waitForFunction(()=>document.querySelector('.chatColumn').offsetWidth>=450)
    await page.waitForTimeout(100)
    const narrow=await widths()
    console.log('Narrow panels',narrow)
    assert.ok(narrow[1]>=450&&narrow[2]>=232)
    await page.setViewportSize({width:900,height:820})
    await right.waitFor({state:'hidden'})
    await page.setViewportSize({width:390,height:820})
    assert.equal(await left.isVisible(),false)
    await page.setViewportSize({width:1440,height:880})
    await checkSaved(332,414)
    await right.press('ArrowLeft')
    await checkSaved(332,430)
    await drag(left,-260)
    await drag(right,300)
    await checkSaved(200,232)
    await drag(left,500)
    await checkSaved(520,232)
    await left.dblclick()
    await right.dblclick()
    await page.waitForFunction(([a,b])=>document.querySelector('.sidebar').offsetWidth===a&&document.querySelector('.changesRail').offsetWidth===b,[a,b])
    await page.waitForFunction(()=>document.querySelectorAll('aside.panelSized').length===0)
    console.log('Independent drag, collapse, preview, diff, reload, narrow layout, keyboard and double-click OK')
  }catch(e){await shot('windows-panel-error');throw e}
}
async function testDesktop(target,loopback=false,repository=path.join(root,'demo-repository')){
  const live=process.argv.includes('--live-codex')
  if(live){
    // A new profile reproducing the stopped turn from 0.1.0. No production workspace is read.
    const data=require('../build/host/data.js').seed()
    const at=Date.now()-60000
    const modes=process.argv.includes('--fast-medium')?{effort:'medium',serviceTier:'priority'}:{}
    data.threads.push({id:'stopped',engine:'Codex',title:'你是谁',at,pairs:[{q:'你是谁',at,a:'已停止',status:'error',...modes}]})
    fs.mkdirSync(path.join(root,'store'),{recursive:true})
    fs.writeFileSync(path.join(root,'store/workspace.json'),JSON.stringify(data))
  }
  if(!live){
    fs.mkdirSync(repository)
    execFileSync('git',['init','--quiet'],{cwd:repository,windowsHide:true})
    fs.writeFileSync(path.join(repository,'hello.txt'),'Hello linku')
    if(target){
      const data=require('../build/host/data.js').seed()
      data.projects.push({id:'test',name:'demo-repository',dir:repository})
      // Existing histories may share titles and include later turns.
      const at=(h,m)=>new Date(2026,0,10,h,m).getTime()
      const turn=(q,a,time)=>({q,a,at:time,status:'done'})
      for(const [engine,title,minute,projectId] of [
        ['DSH','梳理客服问答流程',15],
        ['Codex','排查行情快照延迟',20,'test'],
        ['OpenCode','整理接口变更',18,'test'],
        ['Codex','确认交易日历',30],
      ]){
        const time=at(16,minute)
        const pair=turn(title,'已保存的历史回复',time)
        if(engine==='DSH')Object.assign(pair,{at:Date.now(),actualModel:'DeepSeek-V4.1-Flash-1214',
          configLabel:'long-profile-name-that-would-otherwise-move-the-progress-bar',
          usage:{input:23000,output:2533,cached:12500,total:25533}})
        if(minute===20)Object.assign(pair,{at:Date.now(),actualModel:'gpt-6.3-astra',
          usage:{input:8000,output:1851,cached:0,total:9851}})
        data.threads.push({id:'archived-'+minute,archived:true,engine,title,at:time,projectId,pairs:[pair]})
      }
      for(let i=0;i<9;i++){
        const title=i===0?'更早的项目问题':'项目任务 '+i
        const time=at(12,i)
        const pair=i===8?{q:title,a:'已停止',at:time,status:'error'}:turn(title,'历史记录',time)
        const example=copyExamples[i]
        if(example)pair.a=example.text
        data.threads.push({id:'task-'+i,projectId:'test',engine:example?.engine||'Codex',title,at:time,pairs:[pair]})
      }
      data.threads.push(
        {id:'first',engine:'Codex',title:'你是谁',at:at(17,54),pairs:[
          turn('你是谁','第一轮',at(13,37)),
          turn('你是谁','要找的那一轮',at(14,36)),
          ...Array.from({length:6},(_,i)=>turn('追问 '+i,'后续回答 '+i,at(17,49+i)))
        ]},
        {id:'second',engine:'Codex',title:'你是谁',at:at(18,49),pairs:[turn('你是谁','另一条会话',at(18,49))]}
      )
      fs.mkdirSync(path.join(root,'store'))
      fs.writeFileSync(path.join(root,'store/workspace.json'),JSON.stringify(data))
    }
  }
  const app=target?await windowsApp(target):await _electron.launch({executablePath:require('electron'),args:['.'],env:{...process.env,BULLBEAR_DATA:root,BULLBEAR_TEST_HIDDEN:'1'},timeout:12000})
  try{
    const page=await app.firstWindow({timeout:7000})
    page.setDefaultTimeout(6000)
    const {click,shown}=ui(page)
    const capture=async name=>{
      await page.evaluate(()=>document.fonts.ready.then(()=>true))
      await page.waitForTimeout(240)
      if(target)return ui(page).shot(name)
      const screen=await app.evaluate(async({BrowserWindow})=>{
        const win=BrowserWindow.getAllWindows()[0]
        return (await win.webContents.capturePage()).toPNG().toString('base64')
      })
      if(screen)fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(screen,'base64'))
    }
    if(live){
      await page.locator('.recentThreads .thread').filter({hasText:'你是谁'}).click()
      await shown('已停止生成')
      await capture('stopped')
      const since=Date.now()
      await click('重试')
      await page.locator('.liveStatus').waitFor()
      await page.waitForTimeout(2850)
      console.log('Live status:',await page.locator('.liveStatus').allTextContents())
      await capture('connecting')
      await page.locator('.responseTools,.failedTurn').waitFor({timeout:155000})
      await capture('live-codex')
      if(await page.locator('.failedTurn').count())throw Error(await page.locator('.failedTurn').innerText())
      const answer=await page.locator('.prose').innerText()
      const saved=JSON.parse(fs.readFileSync(path.join(root,'store','workspace.json'),'utf8')).threads.find(t=>t.id==='stopped').pairs
      assert.equal(saved.length,1)
      assert.equal(saved[0].status,'done')
      assert.ok(saved[0].a.length>1 && !await page.locator('.liveStatus').count())
      assert.equal(await page.locator('.exchange').count(),1)
      assert.ok(answer.trim().length>1)
      console.log('Packaged Codex reply',Date.now()-since,'ms,',answer.length,'characters')
      await threadAction(page,'会话详情')
      await shown('连接方式')
      await capture('live-details')
      await click('关闭详情')
      // Let the native CLI finish cleaning up after turn.completed.
      await page.waitForTimeout(4600)
    }else{
      await page.locator('.startChat h1').getByText(target?'demo-repository':'聊点什么').waitFor()
      await capture('windows')
      if(target){
        const panel=await page.locator('.newChatHome .inputPanel').boundingBox()
        assert.ok(panel.width<=720&&panel.height<=100,JSON.stringify(panel))
        console.log('Windows project composer',panel.width,panel.height)
        if(process.argv.includes('--frame'))await verifyCaption(app,page)
        const tasks=page.locator('.projectTree .thread')
        assert.equal(await tasks.count(),8)
        await checkThreadRows(tasks)
        const row=tasks.first()
        if(await page.evaluate(()=>matchMedia('(hover: hover)').matches)){
          await row.hover()
          await row.locator('time').waitFor()
          assert.ok(await row.evaluate(b=>b.querySelector('time').getBoundingClientRect().right<=
            b.parentElement.querySelector('.rowActions').getBoundingClientRect().left))
          await page.mouse.move(0,0)
          await row.locator('time').waitFor({state:'hidden'})
          await row.locator('.stopped').waitFor()
        }
        assert.equal(await page.locator('.recentThreads .thread').count(),2)
        await click('demo-repository')
        await page.locator('.projectFiles .fileEntry').getByText('hello.txt').waitFor()
        if(process.argv.includes('--panel-widths'))return await checkPanelWidths(page)
        await click('关闭项目文件')
        if(!loopback)await checkCopy(page)
        await page.keyboard.press('Control+k')
        await page.getByLabel('搜索关键词').fill('更早的项目问题')
        await page.getByLabel('搜索关键词').press('Enter')
        await page.locator('.projectTree .thread.selected').filter({hasText:'更早的项目问题'}).waitFor()
        assert.equal(await tasks.count(),9)
        await click('收起')
        assert.equal(await tasks.count(),8)
        console.log('Project home overrides interrupted chats and expands matching older history OK')
        const duplicates=page.locator('.recentThreads .thread').filter({hasText:'你是谁'})
        assert.equal(await duplicates.count(),2)
        await page.keyboard.press('Control+k')
        await page.getByLabel('搜索关键词').fill('14:36')
        await page.locator('.searchPanel .chosen').filter({hasText:'14:36'}).waitFor()
        await page.getByLabel('搜索关键词').press('Enter')
        await shown('要找的那一轮')
        assert.equal(await duplicates.nth(1).getAttribute('aria-current'),'page')
        const targetTurn=page.locator('.exchange').nth(1)
        assert.equal(await targetTurn.locator('.questionLine time').innerText(),'14:36')
        await page.waitForFunction(()=>{
          const list=document.querySelector('.dialogue')
          const turn=list.querySelectorAll('.exchange')[1]
          return Math.abs(turn.getBoundingClientRect().top-list.getBoundingClientRect().top)<45
        })
        console.log('Duplicate titles and search for a previous 14:36 turn OK')
        const titleInput=page.locator('input.threadRename')
        await duplicates.first().dblclick()
        await titleInput.fill('身份与能力介绍')
        await capture('windows-rename')
        await titleInput.press('Enter')
        await page.locator('.recentThreads .thread').filter({hasText:'身份与能力介绍'}).waitFor()
        assert.equal(await duplicates.count(),1)
        assert.equal(await duplicates.getAttribute('aria-current'),'page')
        await page.locator('.toolbar .sessionName').dblclick()
        await titleInput.fill('首次交流')
        await titleInput.press('Enter')
        await page.locator('.recentThreads .thread.selected').filter({hasText:'首次交流'}).waitFor()
        assert.equal(await targetTurn.locator('.questionLine time').innerText(),'14:36')
        const main=page.locator('.recentThreads .thread').filter({hasText:'身份与能力介绍'})
        await main.click()
        await shown('另一条会话')
        await checkSplit(page,main,page.locator('.recentThreads .thread').filter({hasText:'首次交流'}),capture)
      }
      await click('新建个人会话')
      await capture('windows-start')
      await click('选择引擎')
      await checkEngineMenu(page)
      await capture('windows-agents')
      await page.keyboard.press('Escape')
      await click('选择配置和模型')
      await page.locator('.modelOptions button').first().waitFor()
      await capture('windows-models')
      if(process.argv.includes('--account')){
        await click('查看套餐与额度')
        await page.locator('.limitInfo').waitFor({timeout:22000})
        console.log('Packaged Codex model options',await page.locator('.modelOptions button').count(),'quota windows',await page.locator('.limitInfo progress').count())
      }
      await page.keyboard.press('Escape')
      if(loopback||process.argv.includes('--dsh-desktop')){
        const settings=require('../build/host/dsh.js').desktopSettings()
        const {provider,model}=settings?.selected||{}
        const candidates=settings?.providers.get(provider)?.models
        assert.ok(candidates?.length && model,'A configured DSH desktop provider is required')
        const ids=[...new Set(candidates.map(m=>m.id))]
        await click('选择引擎')
        await page.locator('.agentMenu button').filter({hasText:'DSH'}).click()
        await page.locator('.modelToggle span').filter({hasText:model}).waitFor({timeout:12000})
        await click('选择配置和模型')
        assert.equal(await page.locator('.profileStrip [aria-pressed=true]').getAttribute('title'),'DSH · '+provider)
        const models=page.locator('.modelOptions button[title]')
        assert.deepEqual(await models.evaluateAll(items=>items.map(item=>item.title)),ids)
        await click('重新读取本机配置')
        await page.locator('.pickerHeader button:enabled').waitFor({timeout:12000})
        await page.locator('.modelPopup').screenshot({path:path.join(out,loopback?'windows-dsh-fixture.png':'windows-dsh-models.png')})
        const choice=ids.find(id=>id!==model)
        if(choice){
          await page.getByLabel('搜索模型或输入模型 ID').fill(choice)
          await page.locator('.modelOptions').getByTitle(choice,{exact:true}).click()
          assert.equal(await page.locator('.modelToggle span').innerText(),choice)
        }else await page.keyboard.press('Escape')
        if(loopback){
          for(const [i,model] of ['lab-alt','lab-base'].entries()){
            if(i){
              await click('选择配置和模型')
              await page.locator('.modelOptions button').filter({hasText:'跟随配置'}).click()
            }
            assert.equal(await page.locator('.modelToggle span').innerText(),model)
            if(i&&process.argv.includes('--attachments'))await addDshImage(page)
            await page.getByLabel('输入问题').fill('Local fixture '+i)
            await click('发送')
            const answer=page.locator('.exchange').nth(i).locator('.prose,.failedTurn')
            await answer.waitFor({timeout:22000})
            assert.match(await answer.innerText(),new RegExp('Local DSH reply '+model))
            if(i&&process.argv.includes('--attachments'))await capture('windows-dsh-image')
            const active=page.locator('.recentThreads .thread.selected span')
            assert.equal(await active.innerText(),'Local fixture 0')
            assert.equal(await page.locator('.recentThreads .thread').filter({hasText:'Local fixture'}).count(),1)
          }
        }
        console.log('DSH desktop in packaged app: default, refresh, model selection OK. Models:',ids.length)
      }
      if(target){
        assert.equal(await ui(page).button('打开文件夹').count(),1)
        await click('在 demo-repository 新建会话')
      }else{
        await app.evaluate(({dialog},dir)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]})},repository)
        await click('打开文件夹')
      }
      await shown('实现功能')
      await page.locator('.projectFiles .fileEntry').getByText('hello.txt').click()
      await shown('Hello linku')
      await click('引用')
      assert.equal(await page.getByLabel('输入问题').inputValue(),'@hello.txt ')
      await click('代码变更')
      await shown('hello.txt')
      await shown('Hello linku')
      await click('关闭代码变更')
      if(loopback){
        assert.equal(await page.locator('.enginePick').innerText(),'DSH')
        if(process.argv.includes('--attachments'))await addDshImage(page)
        await page.getByLabel('输入问题').fill('新建 check.ts，导出一个值为 true 的常量 active')
        await click('发送')
        await shown('允许 DSH 编辑此项目？')
        assert.equal(fs.existsSync(path.join(repository,'check.ts')),false)
        await capture('windows-edit-permission')
        await click('允许本会话编辑')
        await page.locator('.exchange .prose').waitFor({timeout:22000})
        assert.equal(fs.readFileSync(path.join(repository,'check.ts'),'utf8').trim(),'export const active = true')
        await page.locator('.toolSummary').click()
        await shown('更改文件')
        await click('项目文件')
        await page.locator('.sourcePreview').getByText('Hello linku').waitFor()
        await click('上一级')
        await page.locator('.projectFiles .fileEntry').getByText('check.ts').click()
        await page.locator('.sourcePreview').getByText('export const active = true').waitFor()
        await click('代码变更')
        await page.locator('.changesRail .inserted').filter({hasText:'export const active = true'}).waitFor()
        await capture('windows-code-verified')
        await click('关闭代码变更')
        await page.getByLabel('输入问题').fill('列出项目文件')
        await click('发送')
        await page.locator('.exchange').nth(1).locator('.prose').waitFor({timeout:22000})
        await click('输入选项')
        await checkInputOptions(page)
        await click('使用 PowerShell')
        await ui(page).button('恢复 PowerShell').waitFor()
        if(process.argv.includes('--attachments'))await addDshImage(page)
        await page.getByLabel('输入问题').fill('用文件工具查找、读取和新建文件')
        await click('发送')
        const last=page.locator('.exchange').nth(2)
        await last.locator('.prose').waitFor({timeout:22000})
        await last.locator('.toolSummary').click()
        assert.equal(await last.locator('.toolRow .good').count(),3)
        assert.match(fs.readFileSync(path.join(repository,'verified.ts'),'utf8'),/checked = true/)
        if(process.argv.includes('--installed')) {
          assert.ok(!path.resolve(repository).toLowerCase().startsWith(path.resolve(root).toLowerCase()+path.sep))
          console.log('Installed EXE verified writes to two files in an external project')
        }
        await capture('windows-dsh-files')
        await click('只读')
        await click('编码')
        await page.getByLabel('输入问题').fill('排队验证')
        await click('发送')
        await click('允许本轮编辑')
        await page.locator('.exchange').nth(3).waitFor()
        await queueFollowUps(page)
        await page.locator('.queueActions').getByRole('button',{name:'允许本会话编辑'}).click()
        await page.locator('.queueActions').waitFor({state:'detached'})
        await page.locator('.taskMode .scopeLabel').filter({hasText:'本会话可编辑'}).waitFor()
        await capture('windows-queue-auto')
        await checkFollowUps(page)
        await capture('windows-queue-done')
        await threadAction(page,'会话详情')
        await ui(page).button('复制 DSH 会话 ID').waitFor()
        const dshNative=await page.locator('.detailRows').getByText('已关联 DSH').isVisible()
        console.log('Packaged DSH external home',dshNative?'native':'local')
        if(process.argv.includes('--node-entry')||process.argv.includes('--installed'))assert.ok(dshNative)
        await capture('windows-dsh-project')
        await click('关闭详情')
        console.log('Packaged DSH: grant during run and two FIFO follow-ups completed automatically')
        await click('恢复 PowerShell')
        await click('只读')
        // The coding button now stays visible. Wait for revocation to finish on the host.
        await page.getByRole('button',{name:'只读',exact:true,pressed:true}).waitFor()
        assert.equal(await ui(page).button('编码').getAttribute('aria-pressed'),'false')
        assert.equal(await page.locator('.taskMode .scopeLabel').count(),0)
        console.log('Packaged DSH: session grant, command, built-in file tools, actual edits and revocation OK')
      }
    }
    await click('设置')
    await shown('个人偏好')
    await capture('windows-settings')
    await click('引擎与账号')
    await shown('本机引擎')
    if(target&&!live){
      assert.doesNotMatch(await page.locator('.sidebar').innerText(),/已归档|确认交易日历/)
      if(!loopback)await checkUsage(page)
      await click('已归档会话')
      assert.equal(await page.locator('.settingsRail .archiveCount').innerText(),'4')
      const groups=page.locator('.archiveGroup')
      assert.deepEqual(await groups.locator('.engine').allTextContents(),['Codex','OpenCode','DSH'])
      assert.deepEqual(await groups.first().locator('.archiveTitle span').allTextContents(),['确认交易日历','排查行情快照延迟'])
      await capture('archive-settings')
      await groups.first().locator('.archiveTitle').last().dblclick()
      await page.locator('.archiveSettings .threadRename').fill('行情快照延迟排查')
      await page.locator('.archiveSettings .threadRename').press('Escape')
      await groups.first().locator('.archiveTitle').filter({hasText:'排查行情快照延迟'}).waitFor()
      await groups.first().locator('.archiveTitle').last().dblclick()
      await page.locator('.archiveSettings .threadRename').fill('行情快照延迟排查')
      await page.locator('.archiveSettings .threadRename').press('Enter')
      await groups.first().locator('.archiveTitle').filter({hasText:'行情快照延迟排查'}).waitFor()
      assert.equal(await page.locator('.settingsRail .archiveCount').innerText(),'4')
      assert.equal(await page.locator('.sidebar .thread').filter({hasText:'行情快照延迟排查'}).count(),0)
      await groups.first().locator('summary').click()
      assert.equal(await groups.first().locator('.archiveRow').first().isVisible(),false)
      const personal=page.locator('.archiveRow').filter({hasText:'梳理客服问答流程'})
      await personal.getByRole('button',{name:'恢复会话'}).click()
      await personal.waitFor({state:'detached'})
      assert.deepEqual(await groups.locator('.engine').allTextContents(),['Codex','OpenCode'])
      assert.equal(await groups.first().locator('.archiveRow').first().isVisible(),false)
      await groups.first().locator('summary').click()
      await groups.first().locator('.archiveTitle').filter({hasText:'确认交易日历'}).click()
      await shown('已保存的历史回复')
      await page.locator('.recentThreads .thread').filter({hasText:'梳理客服问答流程'}).waitFor()
      assert.equal(await page.locator('.recentThreads .thread').filter({hasText:'确认交易日历'}).count(),0)
      await click('恢复会话')
      await page.locator('.recentThreads .thread.selected').filter({hasText:'确认交易日历'}).waitFor()
      await click('设置')
      await shown('个人偏好')
      assert.equal(await page.locator('.settingsRail .archiveCount').innerText(),'2')
      console.log('Settings: grouped archives, collapsed groups, open and restore OK')
    }
    await click('引擎与账号')
    const detectedCount=await page.locator('.ok').count()
    if(target&&process.argv.includes('--frame')){
      const closed=page.waitForEvent('close',{timeout:5500})
      await click('关闭窗口').catch(e=>{if(!page.isClosed())throw e})
      await closed
    }
    console.log(process.argv.includes('--node-desktop')?'Node desktop launch and duplicate activation OK. Detected engines:':target?'Windows EXE launch and duplicate activation OK. Detected engines:':'Electron launch OK. Detected engines:',detectedCount)
  }finally{await app.close()}
}
async function verifyCaption(app,page){
  const {click,button}=ui(page)
  await page.locator('html.native.webview').waitFor()
  const geometry=()=>page.evaluate(()=>{
    const bar=document.querySelector('.toolbar'),brand=document.querySelector('.brand')
    const controls=document.querySelector('#root > .windowControls')
    return {width:innerWidth,height:innerHeight,alignment:bar.clientHeight+1===brand.offsetHeight,
      drag:getComputedStyle(bar).getPropertyValue('app-region'),
      interactive:[...bar.querySelectorAll('button')].filter(b=>b.offsetWidth>0).every(b=>
        getComputedStyle(b).getPropertyValue('app-region')==='no-drag'&&b.getBoundingClientRect().right<=controls.getBoundingClientRect().left),
      controls:controls.querySelectorAll('button').length}
  })
  const base=await geometry()
  assert.equal(base.drag,'drag')
  assert.ok(base.alignment&&base.interactive)
  assert.equal(base.controls,3)
  for(let n=0;n<2;n++){
    await click('最大化')
    await button('向下还原').waitFor()
    await page.waitForFunction(()=>Math.abs(innerWidth-screen.availWidth)<=1&&Math.abs(innerHeight-screen.availHeight)<=1)
    const full=await geometry()
    assert.ok(full.alignment&&full.interactive)
    await click('向下还原')
    await button('最大化').waitFor()
    await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[base.width,base.height])
    assert.deepEqual(await geometry(),base)
  }
  await click('最小化')
  await page.waitForTimeout(300)
  app.activate()
  await page.waitForFunction(()=>document.visibilityState==='visible')
  assert.deepEqual(await geometry(),base)
  await click('设置')
  await page.locator('dialog .windowControls').waitFor()
  assert.ok(await page.evaluate(()=>{
    const header=document.querySelector('.settingsHeader')
    const exit=header.querySelector('.settingsExit')
    return getComputedStyle(header).getPropertyValue('app-region')==='drag'&&
      getComputedStyle(exit).getPropertyValue('app-region')==='no-drag'&&
      exit.getBoundingClientRect().right<=document.querySelector('dialog .windowControls').getBoundingClientRect().left
  }))
  assert.equal(await page.locator('.windowControls:visible').count(),1)
  await click('关闭')
  console.log('Integrated window: draggable header, controls, maximize/restore twice, minimize/reactivate and modal layout OK')
}
async function testPortable(exe){
  const proc=spawn(process.env.ComSpec||'cmd.exe',['/d','/c','linku-Web.cmd'],{
    cwd:path.dirname(exe),windowsHide:true,env:{...process.env,BULLBEAR_TEST_HIDDEN:'1',
      BULLBEAR_DATA:root,BULLBEAR_PORT:'0',BULLBEAR_PUBLIC_URL:''}
  })
  const exited=new Promise(resolve=>proc.once('exit',resolve))
  let browser
  try{
    const url=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('Portable Web startup timed out')),10000)
      let output=''
      proc.stdout.on('data',chunk=>{
        output+=chunk.toString()
        const match=output.match(/http:\/\/127\.0\.0\.1:\d+\/#key=[A-Za-z0-9_-]{43}/)
        if(match){clearTimeout(timeout);resolve(match[0])}
      })
      proc.stderr.on('data',chunk=>{
        if(chunk.toString().includes('启动失败')){clearTimeout(timeout);reject(Error('Portable server startup failed'))}
      })
      proc.once('error',error=>{clearTimeout(timeout);reject(error)})
      exited.then(()=>{clearTimeout(timeout);reject(Error('Portable Web exited during startup'))})
    })
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
    const page=await browser.newPage({viewport:{width:1190,height:775}})
    page.setDefaultTimeout(5000)
    const {click,shot,shown}=ui(page)
    await page.goto(url)
    assert.equal(await page.locator('.windowControls, html.native').count(),0)
    await page.locator('.startChat h1').getByText('聊点什么').waitFor()
    await click('新建个人会话')
    await click('选择引擎')
    await checkEngineMenu(page)
    await shot('portable-agents')
    await page.keyboard.press('Escape')
    await click('选择配置和模型')
    await page.locator('.modelOptions button').first().waitFor()
    await page.locator('.modelPopup').screenshot({path:path.join(out,'portable-model-menu.png'),animations:'disabled'})
    await page.keyboard.press('Escape')
    if(await page.locator('.effort').count()){
      await click('推理强度')
      const levels=page.locator('.levelMenu')
      assert.doesNotMatch(await levels.innerText(),/快速/)
      await levels.screenshot({path:path.join(out,'portable-effort-menu.png'),animations:'disabled'})
    }
    assert.ok(fs.existsSync(path.join(root,'workspace.json')))
    console.log('Portable Web: packaged app, engine layout and model picker OK')
  }finally{
    await browser?.close()
    if(proc.exitCode===null)proc.stdin.end('\r\n')
    const timer=setTimeout(()=>proc.kill(),4500)
    const code=await exited
    clearTimeout(timer)
    assert.equal(code,0,'Portable launcher shutdown')
  }
}
function portableLauncher(version){
  const suffix=process.env.BULLBEAR_VERSIONED==='1'?version+'-':''
  return path.resolve('release/linku-'+suffix+'win-x64/linku.exe')
}
async function addDshImage(page){
  await page.locator('.inputPanel input[type=file]').setInputFiles('build/host/web/icon-180.png')
  await page.locator('.draftList .fileThumb img').waitFor()
}
async function deskUI(){
  const project=path.join(root,'demo')
  fs.mkdirSync(project)
  const target=path.join(project,'sample.ts')
  const initial=Array.from({length:32},(_,i)=>'export const n'+i+' = '+i).join('\r\n')+'\r\n'
  fs.writeFileSync(target,initial)
  const sent=[]
  let finish
  const wait=new Promise(r=>finish=r)
  const srv=await start({dir:path.join(root,'desk'),environment:{},installed:{Codex:true,OpenCode:true,DSH:true},chooseDirectory:async()=>project,
    runner:async(_,engine,input,signal,opt)=>{
      sent.push(input)
      opt.progress({window:{occupied:100,context:1000}})
      if(opt.write){
        fs.writeFileSync(target,fs.readFileSync(target,'utf8').replace(' = 1\r',' = 120\r').replace(' = 31\r',' = 3120\r'))
        opt.progress({tool:{id:'1',label:'写入示例',detail:'sample.ts',status:'done'}})
        await wait
      }
      return '检索样例 '+sent.length+'\n\n检索样例 '+sent.length+' 的正文。\n\n\x60\x60\x60ts\nconst markerValue = 21\n\x60\x60\x60'
    }})
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  const page=await browser.newPage({viewport:{width:1320,height:810}})
  page.setDefaultTimeout(5800)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const {click,shot,shown}=ui(page)
  const question=page.getByLabel('输入问题')
  const esc=()=>page.keyboard.press('Escape')
  async function menu(item){await click('输入选项');await click(item)}
  try{
    await page.goto(srv.url)
    await menu('常用提示词')
    await page.getByPlaceholder('指令名').fill('示例')
    await page.getByPlaceholder('提示词内容').fill('阅读所选文档')
    await click('保存提示词')
    await page.locator('.noteList strong').waitFor()
    await esc()
    await question.fill('/示')
    await question.press('Enter')
    assert.equal(await question.inputValue(),'阅读所选文档')
    const {zipSync,strToU8}=require('fflate')
    const office=(name,obj)=>({name,mimeType:'application/zip',buffer:Buffer.from(zipSync(Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,strToU8(v)]))))})
    const word=office('intro.docx',{'word/document.xml':'<document><p><t>WORD_FIXTURE</t></p></document>'})
    const table=office('prices.xlsx',{'xl/workbook.xml':'<workbook xmlns:r="test"><sheet name="测试" r:id="r1"/></workbook>',
      'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml':'<worksheet><row r="7"><c r="A7"><v>123456</v></c></row><row hidden="1"><c><v>888888</v></c></row></worksheet>'})
    const stream='BT /F1 12 Tf 30 90 Td (PDF_FIXTURE) Tj ET'
    let pdf='%PDF-1.4\n'
    const offsets=[]
    for(const object of ['/Type /Catalog /Pages 2 0 R','/Type /Pages /Count 1 /Kids [3 0 R]',
      '/Type /Page /Parent 2 0 R /MediaBox [0 0 150 150] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >>',
      '/Length '+stream.length+' >>\nstream\n'+stream+'\nendstream','/Type /Font /Subtype /Type1 /BaseFont /Helvetica']){
      offsets.push(pdf.length)
      pdf+=offsets.length+' 0 obj\n<< '+object+(offsets.length===4?'':' >>')+'\nendobj\n'
    }
    const startXref=pdf.length
    pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+startXref+'\n%%EOF\n'
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),menu('添加文件或图片')])
    await picker.setFiles([word,table,{name:'note.pdf',buffer:Buffer.from(pdf),mimeType:'application/pdf'}])
    await page.locator('.partRow').nth(2).waitFor()
    await page.locator('.partRow summary').last().click()
    await shown('PDF_FIXTURE')
    await shot('desk-document')
    await click('添加所选')
    await click('发送')
    await shown('检索样例 1')
    assert.match(sent[0],/WORD_FIXTURE/)
    assert.match(sent[0],/A7 123456/)
    assert.match(sent[0],/PDF_FIXTURE/)
    assert.doesNotMatch(sent[0],/888888/)
    await page.keyboard.press('Control+f')
    const find=page.getByLabel('在会话中查找')
    await find.fill('检索样例')
    await shown('1/2')
    await find.press('Enter')
    await shown('2/2')
    await shot('desk-search')
    await esc()
    await page.locator('.prose p').first().evaluate(p=>{
      const r=new Range()
      r.selectNodeContents(p)
      const s=getSelection()
      s.removeAllRanges()
      s.addRange(r)
      p.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}))
    })
    await click('引用')
    assert.match(await question.inputValue(),/> 检索样例 1/)
    await question.fill('')
    await click('编辑提问')
    await page.locator('.composeEdit').fill('修改问题')
    await click('发送新版本')
    await shown('检索样例 2')
    assert.match(sent[1],/PDF_FIXTURE/)
    assert.doesNotMatch(sent[1],/检索样例 1/)
    await click('上个版本')
    await shown('检索样例 1')
    await click('下个版本')
    await shown('检索样例 2')
    await page.keyboard.press('Control+k')
    const search=page.getByLabel('搜索关键词')
    await search.fill('markerValue')
    await page.locator('.matchExcerpt').first().waitFor()
    await search.fill('intro.docx')
    await page.locator('.matchExcerpt').first().filter({hasText:'intro.docx'}).waitFor()
    await search.press('Enter')
    await page.locator('.findTurns small').filter({hasText:'1/1'}).waitFor()
    await click('关闭查找')
    for(const format of ['Markdown','PDF','PNG 长图']){
      await threadAction(page,'导出会话')
      const [download]=await Promise.all([page.waitForEvent('download'),click(format)])
      const bytes=fs.readFileSync(await download.path())
      if(format==='Markdown')assert.match(bytes.toString(),/检索样例 2/)
      else assert.ok(format==='PDF'?bytes.toString('ascii',0,4)==='%PDF':bytes.readUInt32BE()===0x89504e47)
    }
    await click('上下文与能力')
    await shot('desk-context')
    await esc()
    await threadAction(page,'转为项目会话')
    await page.locator('dialog').getByRole('button',{name:'选择文件夹'}).click()
    await click('提取摘要')
    await click('创建会话草稿')
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="输入问题"]')?.value.includes('会话摘要'))
    assert.match(await question.inputValue(),/会话摘要/)
    assert.equal(sent.length,2)
    await question.fill('')
    if(!await page.locator('.projectFiles').count())await click('项目文件')
    await page.locator('.fileEntry').getByText('sample.ts').click()
    await page.locator('.sourcePreview .hljs-keyword').first().waitFor()
    await page.getByLabel('第 1 行',{exact:true}).click()
    await page.getByLabel('第 3 行',{exact:true}).click({modifiers:['Shift']})
    await shot('desk-code')
    await click('引用 L1–3')
    assert.match(await question.inputValue(),/@sample.ts#L1-L3[\s\S]+n2 = 2/)
    await click('编辑文件')
    await page.getByLabel('编辑代码').fill(initial.replace('n0 = 0','n0 = 42'))
    await shot('desk-editor')
    await page.getByLabel('编辑代码').press('Control+s')
    await page.locator('.fileEdit').waitFor({state:'hidden'})
    assert.equal(fs.readFileSync(target,'utf8'),initial.replace('n0 = 0','n0 = 42'))
    await menu('项目记忆')
    await page.locator('.composeEdit').fill('项目约定：保留 CRLF')
    await click('保存并启用')
    await page.locator('dialog .noteList .entryText').filter({hasText:'保留 CRLF'}).waitFor()
    await esc()
    await question.fill('测试变更')
    await click('编码')
    await click('发送')
    await click('允许本轮编辑')
    await menu('任务执行')
    await page.locator('.taskInspect .patch').waitFor()
    assert.match(sent[2],/保留 CRLF/)
    await shot('desk-live')
    finish()
    await click('审阅本轮变更')
    await page.locator('dialog .patch:not([open]) summary').first().click({timeout:600}).catch(()=>{})
    await page.locator('.blockButtons').nth(1).waitFor()
    await shot('desk-review')
    await click('接受')
    await shown('已接受')
    await click('拒绝')
    await click('确认拒绝')
    await shown('已拒绝')
    assert.equal(fs.readFileSync(target,'utf8'),initial.replace('n0 = 0','n0 = 42').replace(' = 1\r',' = 120\r'))
    assert.deepEqual(errors,[])
    console.log('Desk: document selection, templates, search, quote, attachments, revisions, export, handoff, memory, editor, live changes and hunk decisions OK')
  }catch(e){
    await shot('desk-failure')
    console.error(errors)
    throw e
  }finally{finish();await browser.close();srv.close()}
}
async function permissionUI(){
  let project=path.join(root,'demo')
  fs.mkdirSync(project)
  const sent=[]
  let finish
  const hold=new Promise(r=>finish=r)
  const srv=await start({dir:path.join(root,'permissions'),environment:{},installed:{Codex:true,OpenCode:true,DSH:true},chooseDirectory:async()=>project,
    runner:async(_,engine,input,signal,options)=>{
      sent.push({engine,write:options.write})
      if(input.includes('等待队列测试')){
        options.registerSteer(async()=>{})
        await hold
      }
      return '权限测试完成 '+sent.length
    }})
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  const page=await browser.newPage({viewport:{width:1220,height:760}})
  page.setDefaultTimeout(5500)
  const {click,shot,shown,button}=ui(page)
  const question=page.getByLabel('输入问题')
  const scope=page.getByRole('group',{name:'编辑权限',exact:true})
  const label=text=>page.locator('.taskMode .scopeLabel').filter({hasText:text}).waitFor()
  async function grant(){
    const count=sent.length, draft=await question.inputValue()
    await click('编码')
    await scope.getByRole('button',{name:/本会话可编辑/}).click()
    await click('允许本会话编辑')
    await label('本会话可编辑')
    assert.equal(sent.length,count)
    assert.equal(await question.inputValue(),draft)
  }
  async function send(text,write,ask=false){
    const next=sent.length+1
    await question.fill(text)
    await click('发送')
    if(ask)await click('允许本轮编辑')
    await shown('权限测试完成 '+next)
    assert.equal(sent.length,next)
    assert.equal(sent.at(-1).write,write)
  }
  try{
    await page.goto(srv.url)
    await click('打开文件夹')
    await shown('实现功能')
    if(await page.locator('.projectFiles').count())await click('关闭项目文件')
    await label('每次询问')
    await checkStartLayout(page)
    await question.fill('保留这个草稿')
    await click('发送')
    await click('取消')
    assert.equal(sent.length,0)
    await grant()
    for(const width of [1220,320]){
      await page.setViewportSize({width,height:760})
      await click('编码')
      await scope.waitFor()
      const bounds=await scope.boundingBox()
      const box=await page.locator('.taskMode').boundingBox()
      await shot('edit-permission-'+width)
      assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width&&box.x>=0&&box.x+box.width<=width,JSON.stringify({bounds,box}))
      await page.keyboard.press('Escape')
      await scope.waitFor({state:'hidden'})
    }
    await page.setViewportSize({width:1220,height:760})
    for(const name of ['DSH','Codex']){
      await click('选择引擎')
      await page.locator('.agentMenu button').filter({hasText:name}).click()
      await label('每次询问')
    }
    await grant()
    project=path.join(root,'other-project')
    fs.mkdirSync(project)
    await click('打开文件夹')
    await page.locator('.folderFoot').filter({hasText:'other-project'}).waitFor()
    await label('每次询问')
    if(await page.locator('.projectFiles').count())await click('关闭项目文件')
    await grant()
    await send('首次授权',true)
    await label('本会话可编辑')
    await send('继续修改',true)
    await click('编码')
    await scope.getByRole('button',{name:/每次询问/}).click()
    await label('每次询问')
    await send('单轮一',true,true)
    await send('单轮二',true,true)
    await grant()
    await click('只读')
    await send('仅查看',false)
    await click('编码')
    await label('每次询问')
    await grant()
    await click('计划')
    await send('先设计',false)
    await click('编码')
    await label('每次询问')
    assert.equal(await button('编码').getAttribute('aria-pressed'),'true')
    await grant()
    const count=sent.length
    await question.fill('等待队列测试')
    await click('发送')
    await question.fill('下一条只读')
    await button('引导').waitFor()
    await click('只读')
    await button('引导').waitFor({state:'hidden'})
    await click('排队')
    await page.locator('.queueMode').filter({hasText:'只读'}).waitFor()
    await click('编码')
    await label('每次询问')
    await question.fill('再下一条编辑')
    await click('排队')
    await page.locator('.queueMode').filter({hasText:'待授权'}).waitFor()
    finish()
    await page.locator('.queueActions').filter({hasText:'仅允许下一条'}).waitFor()
    assert.deepEqual(sent.slice(count).map(s=>s.write),[true,false])
    await click('仅允许下一条')
    await shown('权限测试完成 '+(count+3))
    assert.equal(sent.at(-1).write,true)
    await label('每次询问')
    console.log('Permission menu: no draft submission, per-turn prompts, read, plan, project and engine isolation, compact layout, live revocation and queued modes OK')
  }catch(e){await shot('permission-failure');throw e}
  finally{finish();await browser.close();srv.close()}
}
async function navigationUI(exe){
  const dir=exe?path.join(root,'store'):path.join(root,'navigation')
  fs.mkdirSync(dir)
  const data=require('../build/host/data.js').seed()
  const sizes=[2,3,100,5,24,120]
  const answer=['## 变更说明','','完成了 **一处修改**，已验证测试数据。','','- 源数据和目标列','- [x] 检查运行状态','','~~~ts','const next = values.map(v => v + 1)','~~~','','|对象|数量|','|---|---:|','|测试项|8|',''].join('\n')
  for(let j=0;j<14;j++){
    const id='perf'+j,n=sizes[j]||3,at=Date.now()-10000*j
    const pairs=Array.from({length:n},(_,i)=>({
      q:'问题 '+id+' 轮 '+i,a:answer+'\n第'+i+'轮结果 '+id+'-'+i+'。',status:'done',at:at-1000*(n-i)
    }))
    data.threads.push({id,engine:'Codex',title:'会话 '+id,at,pairs})
  }
  fs.writeFileSync(path.join(dir,'workspace.json'),JSON.stringify(data))
  const srv=exe?null:await start({dir,environment:{},installed:{Codex:true,OpenCode:true,DSH:true},runner:async()=>{throw Error('Unexpected send')}})
  const app=exe?await windowsApp(exe):await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  try{
    const page=exe?await app.firstWindow():await app.newPage({viewport:{width:1440,height:880}})
    page.setDefaultTimeout(6500)
    const {click}=ui(page)
    const rows=page.locator('.recentThreads .thread')
    let catalogs=0
    const errors=[]
    page.on('request',r=>{if(r.url().endsWith('/api/catalog'))catalogs++})
    page.on('pageerror',e=>errors.push(e.message))
    if(srv)await page.goto(srv.url)
    await rows.first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    const stats=[]
    for(const j of [0,1,2,3,4,5,0,1,2,0,4,5,1]){
      const id='perf'+j
      await page.evaluate(({id,n})=>{
        window.switchSample=null
        document.addEventListener('click',()=>{
          const start=performance.now()
          let selected=false
          requestAnimationFrame(()=>{selected=document.querySelector('.recentThreads .thread.selected span')?.textContent==='会话 '+id})
          const observer=new MutationObserver(()=>{
            const last=document.querySelector('.exchange:last-child .prose')
            if(!last?.textContent.includes(id+'-'+(n-1)+'。'))return
            const dom=performance.now()-start
            observer.disconnect()
            requestAnimationFrame(()=>requestAnimationFrame(()=>{
              window.switchSample={n,selected,dom:Math.round(dom),frame:Math.round(performance.now()-start),mounted:document.querySelectorAll('.exchange').length}
            }))
          })
          observer.observe(document.querySelector('.shell'),{subtree:true,childList:true,characterData:true})
        },{capture:true,once:true})
      },{id,n:sizes[j]})
      await rows.nth(j).click()
      await page.waitForFunction(()=>window.switchSample)
      stats.push(await page.evaluate(()=>window.switchSample))
    }
    const med=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)]
    const summary=group=>({dom:med(group.map(s=>s.dom)),frame:med(group.map(s=>s.frame))})
    console.log('Navigation medians (ms), short',summary(stats.filter(s=>s.n<10)),'100+ turns',summary(stats.filter(s=>s.n>=100)),'catalog requests',catalogs)
    assert.ok(stats.every(s=>s.selected&&s.mounted<=10),JSON.stringify(stats))
    if(!exe)assert.equal(catalogs,1)
    const input=page.getByLabel('输入问题')
    await input.fill('未发送的草稿')
    for(const j of [0,5,2])await rows.nth(j).click()
    const view=page.locator('.dialogue')
    await view.getByText('问题 perf2 轮 99',{exact:false}).waitFor()
    const y=await view.evaluate(el=>{
      el.scrollTop=160
      return el.querySelector('[data-turn="90"]').getBoundingClientRect().top
    })
    await view.locator('[data-turn="80"]').waitFor({state:'attached'})
    const after=await view.locator('[data-turn="90"]').evaluate(el=>el.getBoundingClientRect().top)
    assert.ok(Math.abs(y-after)<2,'History prepend moved the reading position')
    await click('消息大纲')
    await page.locator('.outlineNav .pickList button').first().click()
    await page.waitForFunction(()=>document.querySelector('[data-turn="0"]')?.getBoundingClientRect().top<160)
    await rows.nth(1).click()
    assert.equal(await input.inputValue(),'未发送的草稿')
    await rows.nth(5).click()
    await input.press('Control+f')
    await page.getByLabel('在会话中查找').fill('perf5-0。')
    await page.locator('.findTurns small').getByText('1/1').waitFor()
    await click('关闭查找')
    await page.keyboard.press('Control+k')
    const search=page.getByLabel('搜索关键词')
    await search.fill('perf2-6。')
    await search.press('Enter')
    await page.waitForFunction(()=>{
      const turn=document.querySelector('[data-turn="6"] .prose')
      return turn?.textContent.includes('perf2-6。')&&turn.getBoundingClientRect().top<innerHeight&&turn.getBoundingClientRect().bottom>0
    })
    assert.deepEqual(errors,[])
    console.log('First-frame selection, bounded history, scroll anchoring, rapid switching, drafts, outline and full search OK')
  }finally{await app.close();srv?.close()}
}

async function operationsUI(){
  const folder=path.join(root,'profile-test'),skill=path.join(folder,'.agents','skills','work-sample')
  fs.mkdirSync(skill,{recursive:true})
  fs.writeFileSync(path.join(skill,'SKILL.md'),'test')
  const calls=[],err=[]
  const srv=await start({
    dir:path.join(root,'desk-ops'),environment:{},chooseDirectory:async()=>folder,
    installed:{Codex:{exe:'codex'},OpenCode:{exe:'opencode'},DSH:{exe:'dsh'}},
    makeCatalog:()=>({
      list:async name=>[{id:'default',label:name+' 账号',base:'test',models:[{id:'test'}]}],
      select:async(name,id='default',model='')=>({id,model,base:'test',label:name+' 账号'}),
    }),
    runner:async(_,name,text,signal,o)=>{
      calls.push({name,text,write:o.write})
      if(calls.length===1){
        o.progress({steps:[{step:'读取项目',status:'completed'},{step:'确认目标',status:'inProgress'}]})
        const answer=await o.askUser([{id:'scope',question:'需要增加测试吗？',header:'测试范围',options:[{label:'补充测试',description:'覆盖边界条件'},{label:'暂时跳过',description:''}]}],signal)
        assert.equal(answer[0],'补充测试')
        o.progress({steps:[{step:'读取项目',status:'completed'},{step:'确认目标',status:'completed'}]})
        return '计划已确认'
      }
      if(name==='OpenCode')return '建议检查空值'
      if(o.write)for(const file of ['a.txt','b.txt'])fs.writeFileSync(path.join(folder,file),file+'\n')
      return '项目完成'
    }})
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,chromiumSandbox:true})
  const page=await browser.newPage({viewport:{width:1280,height:850}})
  const api=async(name,body={})=>{
    const r=await fetch(srv.origin+'/api/'+name,{method:'POST',headers:{Authorization:'Bearer '+srv.url.split('#key=')[1],'Content-Type':'application/json'},body:JSON.stringify(body)})
    assert.ok(r.ok);return r.json()
  }
  const {click,shot,shown}=ui(page)
  page.setDefaultTimeout(5500)
  page.on('pageerror',e=>err.push(e.message))
  try{
    const {id:projectId}=await api('add-project')
    const {id}=await api('private',{engine:'Codex',projectId,question:'核对目标',plan:true})
    await page.goto(srv.url)
    await page.locator('.sidebar .thread').first().waitFor()
    await page.keyboard.press('Control+j')
    const desk=page.getByRole('dialog',{name:'任务中心'})
    await desk.getByText('需要增加测试吗？').waitFor()
    await shot('ops-questions')
    await desk.getByRole('button',{name:/补充测试/}).click()
    await desk.getByText('回答并继续').click()
    await desk.getByText('标为已处理').waitFor()
    await desk.locator('.taskTitle').click()
    await shown('计划已确认')
    const box=page.getByLabel('输入问题')
    await box.fill('$work-s')
    await page.locator('.cmdList button').first().click()
    assert.equal(await box.inputValue(),'$work-sample ')
    await box.fill('@OpenCode 帮我检查')
    await box.press('Enter')
    const dialog=page.getByRole('dialog',{name:'交给其他 Agent'})
    assert.equal(await dialog.getByRole('checkbox',{name:/只读审阅/}).isChecked(),true)
    await dialog.getByText('创建接力草稿').click()
    await page.waitForFunction(()=>document.querySelector('[aria-label="输入问题"]')?.value.includes('请只读审阅'))
    assert.equal(calls.length,1)
    await box.press('Enter')
    await click('反馈给 Codex')
    await click('返回原会话')
    await page.waitForFunction(()=>document.querySelector('[aria-label="输入问题"]')?.value.startsWith('来自 OpenCode'))
    assert.equal(calls.length,2)
    assert.equal(calls[1].write,false)
    await box.fill('')
    await api('private',{engine:'Codex',projectId,id,question:'实现变更',write:true,confirmWrite:projectId})
    await click('本轮变更 2')
    await click('整个会话')
    await page.locator('.patch').first().waitFor()
    await click('左右对比')
    await page.locator('.twoDiff').first().waitFor()
    await shot('ops-diff')
    await click('统一视图')
    await page.getByText('收集多条批注').click()
    for(const item of await page.locator('.patch').all()){
      await item.locator('.inserted').first().click()
      await item.getByLabel('行内批注').fill('请完善')
      await item.getByText('收集批注',{exact:true}).click()
    }
    await click('带入输入框 · 2')
    assert.match(await box.inputValue(),/@a.txt/)
    assert.match(await box.inputValue(),/@b.txt/)
    await click('设置')
    await click('模型与工具')
    await page.getByLabel('应用范围').selectOption(projectId)
    await shown('work-sample')
    await shot('ops-profiles')
    await click('保存配置')
    await shown('已保存，新会话使用此配置')
    assert.deepEqual(err,[])
    console.log('Task desk, interactive plan, skills, read-only @review, feedback, multi-file batch, split diff and profiles OK')
  }catch(e){
    await shot('ops-error')
    console.log(err)
    throw e
  }finally{await browser.close();srv.close()}
}

async function main(){
  try{
    const version=require('../package.json').version
    const exe=process.argv.includes('--installed')?
      path.join(process.env.LOCALAPPDATA,'Programs','linku',version,'linku.exe'):
      portableLauncher(version)
    if(process.argv.includes('--navigation'))await navigationUI(process.argv.includes('--exe')?exe:null)
    else if(process.argv.includes('--web-exe'))await testPortable(exe)
    else if(process.argv.includes('--folder-picker'))await testFolderPicker(exe)
    else if(process.argv.includes('--folder-layout'))await testFolderLayout(exe)
    else if(process.argv.includes('--codex-loopback'))await codexLoopback(exe)
    else if(process.argv.includes('--dsh-loopback')){
      assert.ok(!process.argv.includes('--live-codex')&&!process.argv.includes('--account'))
      await dshLoopback(exe)
    }
    else if(process.argv.includes('--exe'))await testDesktop(exe)
    else if(process.argv.includes('--electron'))await testDesktop()
    else if(process.argv.includes('--permissions'))await permissionUI()
    else if(process.argv.includes('--operations'))await operationsUI()
    else if(process.argv.includes('--desk'))await deskUI()
    else if(process.argv.includes('--attachments'))await attachmentUI()
    else {await attachmentUI();await permissionUI();await navigationUI();await testUI()}
  }finally{
    // Allow the WebView2 browser process to release its profile handles after Form.Close.
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:150})
  }
}
main().catch(e=>{console.error(e);process.exitCode=1})
