'use strict'
const {app,BrowserWindow,WebContentsView,ipcMain,Tray,Menu,dialog,nativeImage,session,shell}=require('electron')
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url')
const c=require('./config.cjs')
const check=process.argv.includes('--nchat-check')
const testDir=path.join(c.local,'checks')
const file=f=>path.join(__dirname,f)
const origin='http://127.0.0.1:'+c.core.port
const home=pathToFileURL(file('index.html')).href
const {connect,request}=require('./bridge.cjs')
app.setName('n-chat')
app.setAppUserModelId('Nexcy.nchat.Desktop')
app.setPath('userData',path.join(c.local,check?'test-ui':'ui'))
const ids=['core','voice','paint']
const pages=['chat','services','plugins','events','prefs','phone']
const {Companion}=require('./companion.cjs')
let companion
let win,view,tray,current='chat',loaded=false,busy=false,exiting=false,snapshot,loadingPromise
const snooze=ms=>new Promise(r=>setTimeout(r,ms))
const emit=(event,...args)=>{if(win&&!win.isDestroyed())win.webContents.send(event,...args)}
const isSafe=event=>event.sender===win?.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===home
function handle(name,callback){
 ipcMain.handle('n:'+name,(event,...data)=>{
   if(!isSafe(event))throw Error('无权访问')
   return callback(...data)
 })
}
function layout(){
 if(!win||!view||win.isDestroyed())return
 const [width,height]=win.getContentSize()
 view.setBounds({x:78,y:40,width:Math.max(1,width-78),height:Math.max(1,height-40)})
 view.setVisible(current==='chat'&&loaded)
}
function openWindow(){
 if(!win||win.isDestroyed())return
 if(win.isMinimized())win.restore()
 win.show();win.focus()
}
function page(which){
 if(!pages.includes(which))return
 current=which;layout()
 if(which==='chat'&&loaded)view.webContents.focus()
 else win.webContents.focus()
 emit('page',current)
}
let appearance
async function sendAppearance(){
 if(!appearance||!loaded||!view||view.webContents.isDestroyed())return
 if(new URL(view.webContents.getURL()).origin!==origin)return
 await view.webContents.executeJavaScript('window.nchatUseAppearance?.('+JSON.stringify(appearance)+')').catch(()=>{})
}
function setAppearance(input){
 if(!input||!['auto','dark','light'].includes(input.mode)||!['night','clay','plum','celadon'].includes(input.palette)||
    typeof input.frames!=='boolean'||!/^#[a-fA-F0-9]{6}$/.test(input.bar)||!/^#[a-fA-F0-9]{6}$/.test(input.fg))throw Error('invalid appearance')
 appearance={mode:input.mode,palette:input.palette,frames:input.frames}
 win.setTitleBarOverlay({color:input.bar,symbolColor:input.fg,height:39})
 win.setBackgroundColor(input.bar)
 view.setBackgroundColor(input.bar)
 return sendAppearance()
}
// Managed groups started before the call upgrade lack the voice endpoint.
// Only change over at app startup with the usual ownership and idle checks.
async function resumeUpdatedCore(state){
 const core=state?.rows.find(s=>s.id==='core')
 if(check||!core?.owned||core.status!=='up'||core.job)return
 try{
   const result=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(2500),redirect:'error'})
   const health=await result.json()
   if(!health.ok||health.callHistory===true)return
   const previous=path.join(c.local,'chat-2.3-migration')
   if(fs.existsSync(previous))return
   const base=path.join(c.home,'webchat')
   if(Object.keys(JSON.parse(fs.readFileSync(path.join(base,'state.json'),'utf8')).lock||{}).length||
       Date.now()-fs.statSync(path.join(base,'chat.jsonl')).mtimeMs<30000)return
   const result2=await operate('core','restart')
   if(result2.ok)fs.writeFileSync(previous,'ok')
 }catch{}
}
async function loadChat(){
 if(loadingPromise||loaded||!view)return
 loadingPromise=view.webContents.loadURL(origin+'/?shell=desktop').then(async()=>{
   loaded=true;await sendAppearance();layout();emit('chat',true)
 }).catch(()=>{loaded=false;layout();emit('chat',false)}).finally(()=>{loadingPromise=null})
 return loadingPromise
}
async function refresh(force=false){
 if(busy)return snapshot
 busy=true
 try{
   try{snapshot=await request('snapshot',force)}catch{await connect();snapshot=await request('snapshot',true)}
   emit('state',snapshot)
   const core=snapshot.rows.find(s=>s.id==='core')
   if(core.status==='up'&&!loaded)void loadChat()
   if(core.status==='conflict'&&loaded){loaded=false;layout()}
   if(tray)tray.setToolTip('n-chat · '+(core.status==='up'?'聊天在线':'检查聊天服务'))
   return snapshot
 }catch(e){emit('notice','管理器连接暂时中断，正在重试');return null}
 finally{busy=false}
}
async function operate(id,op){
 if(!ids.includes(id)||!['start','stop','restart'].includes(op))return
 const job=request('act',id,op)
 const t=setTimeout(()=>refresh(),150)
 try{await job;return {ok:true}}
 catch(e){return {ok:false,error:e.message}}
 finally{clearTimeout(t);await refresh(true)}
}
function inventory(){
 const p=path.join(c.home,'profiles/group')
 const meta=JSON.parse(fs.readFileSync(path.join(p,'package.json'),'utf8'))
 return meta.dsh.profile.bundles.filter(id=>!id.startsWith('@')&&/^[a-z0-9-]+$/.test(id)).map(id=>{
   try{
    const dir=fs.realpathSync(path.join(c.modules,id))
    const v=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')).version
    return {id,version:v,where:dir.startsWith(path.resolve(c.modules))?'随配置安装':dir.startsWith(path.resolve(c.root)+path.sep)?'本机插件':'共享插件'}
   }catch{return {id,version:'未找到',where:'待检查'}}
 })
}
function restrict(ses){
 ses.setPermissionRequestHandler((_,__,cb)=>cb(false))
 ses.setPermissionCheckHandler(()=>false)
 ses.on('will-download',e=>e.preventDefault())
}
function quit(){exiting=true;app.quit()}
async function init(){
 Menu.setApplicationMenu(null)
 const icon=file('N-chat.ico')
 restrict(session.defaultSession)
 win=new BrowserWindow({width:1340,height:858,minWidth:980,minHeight:650,backgroundColor:'#10131f',title:'n-chat',show:false,
   titleBarStyle:'hidden',titleBarOverlay:{color:'#10131f',symbolColor:'#aeb5d1',height:39},icon,
   webPreferences:{preload:file('preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false,backgroundThrottling:!check}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.on('resize',layout)
 win.on('close',e=>{if(!exiting&&tray&&(check||snapshot?.options.tray!==false)){e.preventDefault();win.hide()}})
 const chatSession=session.fromPartition(check?'check':'persist:nchat')
 restrict(chatSession)
 chatSession.webRequest.onBeforeRequest((info,cb)=>{
   const u=new URL(info.url)
   cb({cancel:!(u.origin===origin||u.protocol==='data:'||u.protocol==='blob:')})
 })
 view=new WebContentsView({webPreferences:{session:chatSession,sandbox:true,nodeIntegration:false,contextIsolation:true,devTools:false,backgroundThrottling:!check}})
 view.setBackgroundColor('#10131f')
 view.webContents.setWindowOpenHandler(({url})=>{
   try{
     const u=new URL(url)
     if(!check&&u.origin===origin&&u.pathname==='/voice-start'&&new URL(view.webContents.getURL()).origin===origin&&current==='chat'&&win.isFocused()){
       const role=u.searchParams.get('role')
       if(['role1','role2','role3'].includes(role)){
         const voice=snapshot?.rows.find(r=>r.id==='voice')
         if(voice?.status==='off'&&!voice.job)void operate('voice','start')
         require('./call-window.cjs')(origin,role,u.searchParams.get('scheme')==='light'?'light':'dark',icon)
       }
     }
   }catch{emit('notice','通话窗口未能打开')}
   return {action:'deny'}
 })
 view.webContents.on('will-navigate',(ev,url)=>{if(new URL(url).origin!==origin)ev.preventDefault()})
 view.webContents.on('render-process-gone',()=>{loaded=false;layout();emit('chat',false)})
 view.webContents.on('before-input-event',(e,key)=>{
    if(key.control&&key.type==='keyDown'&&/^[1-6]$/.test(key.key)){e.preventDefault();page(pages[Number(key.key)-1])}
 })
 win.contentView.addChildView(view);layout()
 companion=new Companion({
   dir:check?testDir:c.local,storage:require('electron').safeStorage,manager:request,
   ...(check?{port:0,interfaces:()=>[{address:'127.0.0.1',name:'本机测试'}]}:{}),
   onChange:()=>{if(!exiting&&current==='phone')emit('phone',companion.status())}
 })
 handle('phone',async(action,val)=>{
   if(action==='read')return {ok:true,state:companion.status()}
   if(check||current!=='phone'||!win.isVisible())return {ok:false,error:'请先打开手机连接页面'}
   return companion.change(action,val)
 })
 handle('page',page)
 handle('appearance',setAppearance)
 handle('backup',async()=>{
   if(check||current!=='prefs'||!win.isVisible()||snapshot?.rows.find(r=>r.id==='core')?.status!=='up')return false
   const r=await fetch(origin+'/api/backup',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'content-type':'application/json'},body:'{}'})
   return r.ok&&(await r.json()).ok===true
 })
 handle('myFace',async()=>{
  if(!loaded||check||!win.isVisible()||current!=='prefs'||new URL(view.webContents.getURL()).origin!==origin)throw Error('聊天尚未连接')
  page('chat')
  return view.webContents.executeJavaScript('pickMyAvatar()',true)
 })
 handle('status',()=>refresh(true))
 handle('inventory',inventory)
 handle('option',async(key,val)=>{if(!check){await request('option',key,val);await refresh()}})
 handle('operate',async(id,op)=>check?{ok:false,error:'仅供检查'}:operate(id,op))
 handle('folder',()=>shell.openPath(c.root))
 handle('exit',quit)
 handle('export',async()=>{
   if(!snapshot||check)return false
   const res=await dialog.showSaveDialog(win,{title:'保存脱敏事件',defaultPath:'n-chat-运行记录.txt',filters:[{name:'文本',extensions:['txt']}]})
   if(res.canceled||!res.filePath)return false
   if(path.extname(res.filePath).toLowerCase()!=='.txt')throw Error('仅支持文本文件')
   await fs.promises.writeFile(res.filePath,'\uFEFF'+snapshot.events.map(e=>[new Date(e.time).toLocaleString(),e.level,e.id,e.message].join('  ')).join('\r\n'))
   return true
 })
 await win.loadURL(home)
 {
   tray=new Tray(nativeImage.createFromPath(file('tray.png')).resize({height:20}))
   tray.setToolTip('n-chat')
   tray.on('click',openWindow)
   tray.setContextMenu(Menu.buildFromTemplate([
    {label:'打开 n-chat',click:openWindow},{label:'服务管理',click:()=>{openWindow();page('services')}},
    {label:'手机连接',click:()=>{openWindow();page('phone')}},
    {type:'separator'},{label:'退出桌面端，保留服务',click:quit}]))
   if(!check)openWindow()
 }
 await connect()
 if(!check)void companion.resume()
 const s=await refresh(true)
 if(!check&&s){
   await resumeUpdatedCore(s)
   for(const r of s.rows)if(s.options[r.id]&&r.status==='off'&&!r.job)void operate(r.id,'start')
 }
 setInterval(()=>{if(!exiting)refresh()},4800).unref()
 if(check)await verify()
}
async function verify(){
 // Process only aggregate UI counts. Never capture the user's chat.
 fs.mkdirSync(testDir,{recursive:true})
 const report={processes:snapshot?.rows.map(({status,id,owned})=>({status,id,owned}))}
 for(let i=0;i<70&&!loaded;i++)await snooze(120)
 if(loaded){
   for(let i=0;i<50;i++){
     if(await view.webContents.executeJavaScript("!document.documentElement.classList.contains('boot') && !!document.querySelector('#msgs .row')"))break
     await snooze(200)
   }
   report.chat=await view.webContents.executeJavaScript("({rooms:document.querySelectorAll('#convs .conv').length,rows:document.querySelectorAll('#msgs .row').length,bridge:!!window.nchat,loaded:!document.documentElement.classList.contains('boot'),earlier:!!document.querySelector('#earlier'),draft:!!document.querySelector('#input'),offline:document.querySelector('#healthDot')?.classList.contains('bad')})")
 }
 for(const name of ['services','plugins','events','prefs','phone']){
   page(name)
   const selector={services:'.service',plugins:'.plugin',events:'#history .event',prefs:'.toggle',phone:'#phonePower'}[name]
   for(let n=0;n<30;n++){
     await snooze(90)
     if(await win.webContents.executeJavaScript("document.querySelectorAll('main:not([hidden]) "+selector+"').length>0"))break
   }
   await snooze(500)
   report[name+'Count']=await win.webContents.executeJavaScript("document.querySelectorAll('main:not([hidden]) "+selector+"').length")
   report[name]=await win.webContents.executeJavaScript("({title:document.querySelector('main:not([hidden]) h1')?.textContent,overflow:document.documentElement.scrollWidth>innerWidth})")
   const shot=await win.webContents.capturePage()
   fs.writeFileSync(path.join(testDir,name+'.png'),shot.toPNG())
 }
 page('prefs');await snooze(240)
 report.themes=[]
 for(const mode of ['light','dark'])for(const palette of ['night','clay','plum','celadon']){
  await win.webContents.executeJavaScript("document.querySelector('[data-mode-choice="+mode+"]').click();document.querySelector('[data-color-choice="+palette+"]').click()")
  await snooze(220)
  const inspect="(()=>{const root=document.documentElement;return [root.dataset.scheme,root.dataset.palette,getComputedStyle(root).getPropertyValue('--nc-bg').trim()]})()"
  const shellMode=await win.webContents.executeJavaScript(inspect)
  const chatMode=loaded?await view.webContents.executeJavaScript(inspect):[]
  report.themes.push({mode,palette,match:shellMode.join()===chatMode.join()&&shellMode[0]===mode&&shellMode[1]===palette})
  if(palette==='celadon'&&mode==='light'){
   await snooze(380)
   fs.writeFileSync(path.join(testDir,'appearance-light.png'),(await win.webContents.capturePage()).toPNG())
  }
 }
 await win.webContents.executeJavaScript("document.querySelector('[data-mode-choice=auto]').click();document.querySelector('[data-color-choice=night]').click()")
 page('phone')
 const enabled=await companion.change('on','127.0.0.1')
 report.phoneEnabled=enabled.ok
 if(enabled.ok){
   const invite=await companion.change('invite')
   report.qrSize=invite.state?.qr?.length||0
   await snooze(650)
   const shot=await win.webContents.capturePage()
   fs.writeFileSync(path.join(testDir,'pair-preview.png'),shot.toPNG())
   await companion.change('off')
 }else report.phoneError=enabled.error
 await win.webContents.executeJavaScript("document.querySelector('#to-events').click()")
 await snooze(170)
 report.navIPC=current==='events'
 report.tray=!!tray&&!tray.isDestroyed()
 win.close();await snooze(150)
 report.keptAlive=!win.isDestroyed()&&!win.isVisible()
 fs.writeFileSync(path.join(testDir,'smoke.json'),JSON.stringify(report,null,2))
 quit()
}
if(!app.requestSingleInstanceLock()){app.quit()}
else{
 app.on('second-instance',openWindow)
 app.on('before-quit',()=>{exiting=true;companion?.close();if(view&&!view.webContents.isDestroyed())view.webContents.close()})
 app.on('window-all-closed',()=>app.quit())
 app.whenReady().then(init).catch(e=>{
   if(check){fs.mkdirSync(testDir,{recursive:true});fs.writeFileSync(path.join(testDir,'check-error.txt'),String(e.stack))}
   else dialog.showErrorBox('n-chat 启动失败',String(e.message))
   quit()
 })
}

