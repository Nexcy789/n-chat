'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {execFile, spawn}=require('node:child_process')
const {promisify}=require('node:util')
const run=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms))
const ids=['core','voice','paint']
const norm=f=>path.resolve(f||'').toLowerCase()
function atomic(f,data){
  const tmp=f+'.'+process.pid+'.new'
  fs.writeFileSync(tmp,JSON.stringify(data,null,2))
  fs.renameSync(tmp,f)
}
async function inspect(c){
  const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const {stdout}=await run(shell,['-NoLogo','-NonInteractive','-NoProfile','-File',path.join(__dirname,'inspect.ps1'),c.core.port,c.core.admin,c.voice.port,c.paint.port,c.bin].map(String),{windowsHide:true,timeout:9000})
  return JSON.parse(stdout)
}
async function probe(c,id){
  const prt=c[id].port,route={core:'/api/health',voice:'/health',paint:'/json/version'}[id]
  try{
    const r=await fetch('http://127.0.0.1:'+prt+route,{signal:AbortSignal.timeout(1900),redirect:'error'})
    if(!r.ok)return false
    const o=await r.json()
    return id==='core'?o.ok===true&&Number.isFinite(o.at):id==='voice'?o.status==='ok'&&o.sample_rate>0:typeof o.Browser==='string'&&/^Edg\//.test(o.Browser)
  }catch{return false}
}
function match(c,id,net){
  const s=c[id],ports=id==='core'?[s.port,s.admin]:[s.port]
  const found=ports.filter(p=>net.ports.includes(p))
  const procs=net.items.filter(p=>p.kind===id && norm(p.exe)===norm(id==='core'?c.node:s.exe))
  const proc=procs.find(x=>found.length && found.every(p=>net.owners[p]===x.pid))||procs[0]
  if(found.some(port=>!net.owners[port]||!proc||net.owners[port]!==proc.pid)||procs.length>1)return {status:'conflict'}
  if(!proc)return {status:'off'}
  return {status:found.length===ports.length?'probe':'partial',pid:proc.pid,since:proc.since,ram:proc.ram,ticks:proc.ticks}
}
function startProcess(c,id){
  const spec=c[id], opts={cwd:c.root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,DSH_HOME:c.home}}
  delete opts.env.NODE_OPTIONS
  delete opts.env.ELECTRON_RUN_AS_NODE
  if(id==='core'){
    opts.stdio.push('ipc')
    return spawn(c.node,['--require',path.join(__dirname,'shutdown-hook.cjs'),c.bin,'group','--port',String(spec.admin),'--no-open'],opts)
  }
  if(id==='voice'){
    for(const f of [spec.exe,spec.voices,spec.model])if(!fs.existsSync(f))throw Error('语音程序、模型或音色目录缺失')
    return spawn(spec.exe,[spec.model,'--host','127.0.0.1','--port',String(spec.port),'--voices-dir',spec.voices],opts)
  }
  // Use the plugin's own launcher and capture the spawned browser PID without
  // claiming processes discovered later by their port.
  opts.cwd=spec.dir;opts.stdio.push('ipc')
  return spawn(c.node,[path.join(__dirname,'paint-start.cjs'),String(spec.port)],opts)
}
class Manager{
  constructor(c,io={}){
    this.c=c;this.inspect=io.inspect||inspect;this.probe=io.probe||probe;this.spawn=io.spawn||startProcess
    this.jobs=new Map();this.owned=new Map();this.cache=null;this.scanning=null;this.usage={}
    this.evt=path.join(c.local,'events.jsonl');this.prefs=path.join(c.local,'settings.json')
    this.events=[];this.options={core:true,voice:true,paint:true,tray:true}
    fs.mkdirSync(c.local,{recursive:true})
    try{const p=JSON.parse(fs.readFileSync(this.prefs));for(const id of Object.keys(this.options))if(typeof p[id]==='boolean')this.options[id]=p[id]}catch{}
    try{this.events=fs.readFileSync(this.evt,'utf8').trim().split(/\r?\n/).filter(Boolean).slice(-300).map(s=>JSON.parse(s))}catch{}
    this.log('app','info','桌面服务管理器就绪')
  }
  log(id,level,message){
    const event={id,level,time:Date.now(),message}
    this.events.push(event);if(this.events.length>360)this.events.splice(0,60)
    try{
      if(fs.existsSync(this.evt)&&fs.statSync(this.evt).size>500000)fs.writeFileSync(this.evt,this.events.map(e=>JSON.stringify(e)).join('\n')+'\n')
      else fs.appendFileSync(this.evt,JSON.stringify(event)+'\n')
    }catch{}
  }
  configure(key,value){
    if(!Object.hasOwn(this.options,key)||typeof value!=='boolean')throw Error('无效设置')
    const next={...this.options,[key]:value};atomic(this.prefs,next);this.options=next
    this.log('app','info',(key==='tray'?'关窗收至托盘':this.c[key].name+'自动启动')+(value?'已开启':'已关闭'))
  }
  async scan(force=false){
    if(this.scanning)return this.scanning
    if(!force&&this.cache&&Date.now()-this.cache.at<4500)return this.cache
    this.scanning=this.read().finally(()=>{this.scanning=null})
    return this.scanning
  }
  async read(){
    const c=this.c,net=await this.inspect(c),now=Date.now()
    const rows=await Promise.all(ids.map(async id=>{
      const m=match(c,id,net),proc=this.owned.get(id)
      if(m.status==='probe')m.status=await this.probe(c,id)?'up':'partial'
      if(proc&&m.pid===proc.pid&&!proc.since)proc.since=m.since
      const own=!!(proc&&proc.pid===m.pid&&proc.since===m.since&&m.pid&&proc.child.exitCode===null)
      const last=this.usage[id];let cpu=null
      if(m.pid&&m.since===last?.since&&now>last.at)cpu=Math.max(0,Math.min(100,(m.ticks-last.ticks)*100/((now-last.at)*os.cpus().length))).toFixed(1)
      if(m.pid)this.usage[id]={since:m.since,ticks:m.ticks,at:now}
      const old=this.lastRows?.find(x=>x.id===id)
      if(!old||old.status!==m.status||old.pid!==m.pid){
        const note={up:own?'探测通过，已就绪':'已连接现有实例',partial:'进程存在，等待服务响应',off:'当前未运行',conflict:'端口或进程身份冲突，已阻止重复启动'}[m.status]
        this.log(id,m.status==='conflict'?'error':m.status==='partial'?'warn':'info',note)
      }
      return {...m,id,owned:own,port:c[id].port,cpu,name:c[id].name}
    }))
    this.lastRows=rows
    return this.cache={at:Date.now(),rows}
  }
  async snapshot(force){
    let state,failed=false
    try{state=await this.scan(force)}catch{
      failed=true;state={at:Date.now(),rows:ids.map(id=>({id,name:this.c[id].name,port:this.c[id].port,status:'unknown'}))}
      if(!this.scanFailed)this.log('app','error','系统进程检查失败。已暂停自动启动，请检查本机 PowerShell 权限。')
    }
    this.scanFailed=failed
    return {...state,rows:state.rows.map(x=>({...x,job:this.jobs.get(x.id)||null})),options:{...this.options},events:this.events.slice(-300),version:this.c.version}
  }
  act(id,op){
    if(!ids.includes(id)||!['start','stop','restart'].includes(op))throw Error('操作不受支持')
    if(this.jobs.has(id))throw Error('正在处理，请稍候')
    this.jobs.set(id,op)
    this.log(id,'info',{start:'正在启动',stop:'准备停止',restart:'准备重启'}[op])
    return this.perform(id,op).catch(e=>{
      const message=e.userMessage||'服务操作失败，请检查程序路径或运行权限'
      this.log(id,'error',message);throw Error(message)
    }).finally(()=>{this.jobs.delete(id);this.cache=null})
  }
  fail(message){throw Object.assign(Error(message),{userMessage:message})}
  async perform(id,op){
    let row=(await this.scan(true)).rows.find(x=>x.id===id)
    if(row.status==='conflict')this.fail('端口被其他程序占用，已取消操作')
    if(op!=='start'){
      if(!row.owned)this.fail('当前实例由外部启动，不执行停止')
      const proc=this.owned.get(id)
      if(id==='core'){
        const busy=()=>{
          const s=JSON.parse(fs.readFileSync(path.join(this.c.home,'webchat/state.json')))
          const st=fs.statSync(path.join(this.c.home,'webchat/chat.jsonl'))
          return Object.keys(s.lock||{}).length||Date.now()-st.mtimeMs<8000
        }
        if(busy())this.fail('聊天仍在处理，稍后再试')
        if(!proc.child.connected)this.fail('无法确认核心退出通道，已保留进程')
        proc.child.send('stop')
      }else if(id==='paint'){
        if(!proc.child.connected)this.fail('无法确认浏览器归属，已保留进程')
        proc.child.send('close')
      }else{
        // Breeze has no shutdown RPC. Only the retained child handle may be stopped.
        if(!proc.child.kill())this.fail('语音引擎未能停止')
      }
      for(let i=0;i<26&&this.owned.has(id);i++)await sleep(500)
      if(this.owned.has(id))this.fail('退出超时，未强制结束')
      row=(await this.scan(true)).rows.find(x=>x.id===id)
      if(row.status!=='off')this.fail('端口仍在使用，已取消后续操作')
      if(op==='stop')return
    }
    if(row.status==='up')return
    if(row.status!=='off'||this.owned.has(id))this.fail('检测到已有进程，已阻止重复启动')
    const child=this.spawn(this.c,id), record={child,pid:id==='paint'?0:child.pid}
    this.owned.set(id,record)
    child.on('message',msg=>{if(id==='paint'&&Number.isInteger(msg?.pid)&&msg.pid>0)record.pid=msg.pid})
    const finished=code=>{
      if(this.owned.get(id)!==record)return
      this.owned.delete(id);this.cache=null
      const expected=['stop','restart'].includes(this.jobs.get(id))
      this.log(id,expected?'info':'warn',expected?'服务已停止':'进程已退出（'+(Number.isInteger(code)?code:'启动失败')+'）')
    }
    child.once('exit',finished);child.on('error',()=>finished(null))
    // Do not forward user chat, paths, authenticated URLs, prompts or secrets.
    let last=0
    const summarize=buffer=>{
      if(Date.now()-last<2000)return
      const s=buffer.toString()
      const item=[[/EADDRINUSE/,'监听端口冲突'],[/ENOENT/,'找不到程序或文件'],[/ECONNREFUSED/,'依赖服务无法连接'],[/out of memory|allocation failed/i,'内存分配失败'],[/[Tt]imeoutError|ETIMEDOUT/,'下游请求超时'],[/HTTP 429/,'请求频率受限'],[/HTTP 401/,'下游服务认证失败']].find(([re])=>re.test(s))
      if(item){last=Date.now();this.log(id,'warn',item[1])}
    }
    child.stdout?.on('data',summarize);child.stderr?.on('data',summarize)
    const deadline=Date.now()+(id==='voice'?105000:55000)
    while(Date.now()<deadline){
      await sleep(1000)
      if(this.owned.get(id)!==record)this.fail('进程提前退出，请查看事件记录')
      const x=(await this.scan(true)).rows.find(x=>x.id===id)
      if(x.status==='up'&&x.owned)return
      if(x.status==='conflict'||(x.status==='up'&&!x.owned))this.fail('另一个实例已占用端口')
    }
    this.fail('服务迟迟没有就绪，保留进程供检查')
  }
}
module.exports={Manager,ids,match,inspect,probe}

