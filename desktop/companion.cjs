'use strict'
// The console is separate from chat. The only process operations it may dispatch
// are the named auxiliary-service actions checked again by the local manager.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),https=require('node:https')
const {execFile}=require('node:child_process'),{promisify}=require('node:util')
const {randomInt,randomBytes,createHash,X509Certificate}=require('node:crypto')
const QR=require('./vendor/qr/QRCode')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const guid=()=>randomBytes(12).toString('hex')
const validId=x=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x)
const actions=['start','stop','restart']
const permitted=['voice','paint']
const names={core:'聊天核心',voice:'语音合成',paint:'绘图浏览器'}
const knownState=['up','partial','off','unknown','conflict']
const reasons=[
  [/外部启动/,'服务由其他程序启动，无法在这里停止'],
  [/稍候|正在处理/,'正在执行其他操作'],
  [/端口/,'服务端口被占用'],
  [/超时|迟迟/,'等待服务响应超时'],
  [/退出|停止/,'未能确认服务停止'],
  [/程序|文件/,'请在电脑检查程序与配置']
]
const explain=msg=>reasons.find(([test])=>test.test(msg))?.[1]||'请在电脑查看运行记录'
const normalizeName=s=>String(s||'Android').replace(/[^\p{Letter}\p{Number} _().-]/gu,'').trim().slice(0,32)||'Android'
const privateV4=s=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(s)
function networks(){
 return Object.entries(os.networkInterfaces()).flatMap(([iface,rows])=>rows.filter(x=>x.family==='IPv4'&&!x.internal&&privateV4(x.address)).map(x=>({address:x.address,name:iface,mesh:x.address.startsWith('100.')}))).sort((a,b)=>Number(b.mesh)-Number(a.mesh))
}
async function createIdentity(){
 const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
 const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'console-cert.ps1')],{windowsHide:true,timeout:24000})
 const [pfx,cert]=stdout.trim().split('.')
 const certDER=Buffer.from(cert,'base64')
 const x=new X509Certificate(certDER)
 if(!x.checkHost('nchat-console.local')||!x.verify(x.publicKey))throw Error('证书创建失败')
 return {pfx,pin:hash(certDER)}
}
function qrRows(text){
 const qr=new QR(-1,0)
 qr.addData(text);qr.make()
 return qr.modules.map(row=>row.map(n=>n?'1':'0').join(''))
}
function summary(state,device){
 if(!Array.isArray(state?.rows))throw Error('无法获取状态')
 const rows=state.rows.filter(r=>Object.hasOwn(names,r.id)).map(r=>{
  const ops=[]
  if(device.control&&permitted.includes(r.id)&&!r.job){
   if(r.status==='off')ops.push('start')
   if(r.owned&&['up','partial'].includes(r.status))ops.push('restart','stop')
  }
  return {id:r.id,name:names[r.id],status:knownState.includes(r.status)?r.status:'unknown',
    job:actions.includes(r.job)?r.job:null,external:!!r.pid&&!r.owned,
    uptime:r.since?Math.max(0,Math.floor((Date.now()-r.since)/1000)):0,ops}
 })
 // Never relay unstructured messages, even if the original event looks safe.
 const events=(state.events||[]).filter(e=>Object.hasOwn(names,e.id)&&['warn','error'].includes(e.level)).slice(-3).reverse()
 .map(e=>({at:e.time,name:names[e.id],reason:explain(e.message)}))
 return {sampled:state.at,control:!!device.control,rows,events}
}
class Companion{
 constructor({dir,storage,manager,interfaces=networks,port=4243,onChange=()=>{}}){
  this.dir=dir;this.storage=storage;this.manager=manager;this.interfaces=interfaces;this.port=port;this.onChange=onChange
  this.file=path.join(dir,'companion.v1');this.auditFile=path.join(dir,'companion-events.jsonl')
  this.ops=new Map();this.limits=new Map();this.clients=new Map()
  this.deadline=0;this.server=null;this.pending=null;this.notice='';this.busy=false;this.actual=''
  this.db={enabled:false,ip:'',devices:[],identity:null}
  if(fs.existsSync(this.file)){
    try{const data=JSON.parse(storage.decryptString(fs.readFileSync(this.file)));if(!Array.isArray(data.devices))throw Error();this.db=data}
    catch{this.blocked=true;this.notice='无法解锁本机配对资料，已停用手机连接。请使用原来的 Windows 账户。'}
  }
 }
 save(patch){
  const next={...this.db,...patch}
  if(this.blocked||!this.storage.isEncryptionAvailable())throw Error('无法保护配对资料')
  const temp=this.file+'.'+guid()
  fs.mkdirSync(this.dir,{recursive:true})
  fs.writeFileSync(temp,this.storage.encryptString(JSON.stringify(next)),{flag:'wx',mode:0o600})
  fs.renameSync(temp,this.file)
  this.db=next
 }
 log(event,device='',target='',result=''){
  const record={at:Date.now(),event,device,target,result}
  try{
   if(fs.existsSync(this.auditFile)&&fs.statSync(this.auditFile).size>262144)fs.renameSync(this.auditFile,this.auditFile+'.previous')
   fs.appendFileSync(this.auditFile,JSON.stringify(record)+'\n',{mode:0o600})
  }catch{this.notice='操作记录无法保存，已暂停远程控制';this.noAudit=true}
 }
 recent(){
  try{return fs.readFileSync(this.auditFile,'utf8').trim().split('\n').slice(-6).map(s=>JSON.parse(s)).reverse()}catch{return []}
 }
 expire(){
  if(this.deadline&&Date.now()>=this.deadline){this.cancel();this.onChange()}
  const now=Date.now()
  for(const [k,t] of this.ops)if(t.end&&now-t.end>15*60000)this.ops.delete(k)
  for(const [k,t] of this.limits)if(t.until<now)this.limits.delete(k)
 }
 cancel(){this.deadline=0;this.pending=null;this.qr=null}
 status(){
  this.expire()
  const available=this.interfaces()
  const {enabled,ip,identity}=this.db
  const addr=this.actual||ip
  return {enabled,running:!!this.server?.listening,available,addr,port:this.port,blocked:!!this.blocked,
   notice:this.notice,deadline:this.deadline,qr:this.qr,code:this.deadline?identity.pin.slice(0,16).toUpperCase():'',
   pending:this.pending?{name:this.pending.name,id:this.pending.id,number:this.pending.number}:null,
   devices:this.db.devices.map(({id,name,control,added})=>({id,name,control,added,last:this.clients.get(id)||0})),recent:this.recent()}
 }
 close(){
  this.cancel()
  const s=this.server;this.server=null;this.actual=''
  if(s){s.close();s.closeAllConnections()}
 }
 async resume(){if(this.db.enabled&&this.db.ip&&!this.blocked)await this.change('on',this.db.ip)}
 async listen(address){
  if(!this.interfaces().some(x=>x.address===address))throw Error('网卡不可用')
  if(this.actual===address&&this.server?.listening)return
  this.close()
  if(!this.db.identity)this.save({identity:await createIdentity()})
  const server=https.createServer({pfx:Buffer.from(this.db.identity.pfx,'base64'),passphrase:'',minVersion:'TLSv1.2',
    requestTimeout:10000,headersTimeout:7000,keepAliveTimeout:2500,maxHeaderSize:4096},(req,res)=>{
      this.route(req,res,server).catch(()=>{if(!res.writableEnded)res.writeHead(503).end()})
    })
  server.maxConnections=24;server.maxRequestsPerSocket=20;server.setTimeout(12000,s=>s.destroy())
  server.on('clientError',(_,s)=>s.destroy())
  await new Promise((ok,bad)=>{
    server.once('error',bad)
    server.listen({host:address,port:this.port,exclusive:true},()=>{server.off('error',bad);ok()})
  })
  this.server=server;this.actual=address;this.port=server.address().port
  server.on('error',()=>{if(this.server===server){this.close();this.notice='连接已断开，请重新开启。';this.onChange()}})
  if(!this.db.enabled||this.db.ip!==address)this.save({enabled:true,ip:address})
  this.notice='';this.log('开启手机连接')
 }
 async change(action,value){
  if(this.busy)return {ok:false,error:'请稍候'}
  this.busy=true
  try{
   this.expire()
   const device=this.db.devices.find(d=>d.id===value)
   switch(action){
    case 'on':await this.listen(value);break
    case 'off':this.close();this.save({enabled:false});this.log('关闭手机连接');this.notice='';break
    case 'invite':
     if(!this.server?.listening||this.db.devices.length>=8)throw Error('未开启或配对已满')
     this.cancel();this.deadline=Date.now()+120000
     this.qr=qrRows('NCHAT2|'+this.actual+':'+this.port+'|'+this.db.identity.pin)
     this.log('开放两分钟配对');break
    case 'cancel':this.cancel();break
    case 'approve':
     if(!this.pending||this.pending.id!==value||!this.deadline)throw Error('已过期')
     { const {id,name,digest}=this.pending
       this.save({devices:[...this.db.devices,{id,name,digest,added:Date.now(),control:false}]})
       this.cancel();this.log('配对成功',id) }
     break
    case 'deny':
     if(this.pending?.id===value){this.log('拒绝配对',value);this.cancel()}break
    case 'revoke':case 'grant':case 'readonly':
     if(!device||!validId(value))throw Error('设备已移除')
     this.save({devices:action==='revoke'?this.db.devices.filter(d=>d!==device):this.db.devices.map(d=>d===device?{...d,control:action==='grant'}:d)})
     this.log(({grant:'允许语音与绘图控制',readonly:'改为只读',revoke:'解除配对'})[action],value)
     if(action==='revoke')this.clients.delete(value)
     break
    default:throw Error('操作无效')
   }
   return {ok:true,state:this.status()}
  }catch(e){
   if(action==='on'){
    this.close()
    this.notice=e.code==='EADDRINUSE'?'控制台端口被占用，请检查是否有其他实例。':!this.interfaces().some(x=>x.address===value)?'上次连接的网络不可用，请重新选择。':'无法开启安全连接，请检查 Windows 证书及本机权限。'
   }
   return {ok:false,error:this.notice||'操作未完成，请刷新后重试。',state:this.status()}
  }finally{this.busy=false;this.onChange()}
 }
 accept(key,limit,ms){
  let row=this.limits.get(key)
  if(!row||row.until<=Date.now()){row={hits:0,until:Date.now()+ms};this.limits.set(key,row)}
  return ++row.hits<=limit
 }
 async route(req,res,server){
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options','nosniff')
  const reply=(status,payload={})=>{if(!res.writableEnded)res.writeHead(status).end(JSON.stringify(payload))}
  const address=req.socket.remoteAddress
  this.expire()
  if(this.server!==server||req.method!=='POST'||req.headers.origin||req.headers['transfer-encoding']||
    req.headers['content-type']!=='application/json'||!/^\/v1\/(pair|status|action|result|forget)$/.test(req.url))return reply(404)
  if(!this.accept('total',180,10000)||!this.accept('ip:'+address,50,10000))return reply(429)
  if(!(Number(req.headers['content-length'])<=2048))return reply(413)
  const bearer=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')
  if(!bearer)return reply(401)
  let text=''
  for await(const chunk of req){text+=chunk;if(text.length>2048)return reply(413)}
  if(this.server!==server)return reply(403)
  let b
  try{b=JSON.parse(text);if(!b||Array.isArray(b)||typeof b!=='object')throw Error()}catch{return reply(400)}
  const digest=hash(bearer[1]),find=()=>this.db.devices.find(d=>d.digest===digest)
  const dev=find()
  if(!dev){
   if(this.pending?.digest===digest&&this.deadline)return reply(202,{number:this.pending.number,expires:Math.max(0,this.deadline-Date.now())})
   if(req.url!=='/v1/pair'||!this.deadline)return reply(403)
   if(this.pending)return reply(409)
   if(!this.accept('join:'+address,5,120000))return reply(429)
   this.pending={id:guid(),digest,name:normalizeName(b.name),number:String(randomInt(100000,1000000))}
   this.onChange()
   return reply(202,{number:this.pending.number,expires:this.deadline-Date.now()})
  }
  this.clients.set(dev.id,Date.now())
  const checkLive=()=>this.server===server&&find()===dev
  if(req.url==='/v1/forget'){
    this.save({devices:this.db.devices.filter(d=>d!==dev)})
    this.log('手机主动解绑',dev.id);this.clients.delete(dev.id);this.onChange();return reply(200,{removed:true})
  }
  if(req.url==='/v1/status'||req.url==='/v1/pair'){
    const s=await this.manager('snapshot')
    if(!checkLive())return reply(403)
    return reply(200,summary(s,dev))
  }
  if(!dev.control||this.noAudit)return reply(403)
  if(!validId(b.ticket))return reply(400)
  const key=dev.id+':'+b.ticket
  let t=this.ops.get(key)
  if(req.url==='/v1/result')return t?reply(200,t):reply(404)
  if(!permitted.includes(b.id)||!actions.includes(b.op)||Object.keys(b).some(k=>!['ticket','id','op'].includes(k)))return reply(403)
  if(t)return t.id===b.id&&t.op===b.op?reply(200,t):reply(409)
  if(!this.accept('op:'+dev.id,6,60000))return reply(429)
  if([...this.ops.values()].some(job=>!job.end&&job.id===b.id))return reply(409)
  t={ticket:b.ticket,id:b.id,op:b.op,progress:'pending'}
  this.ops.set(key,t)
  this.log('手机操作',dev.id,b.id,b.op)
  if(this.noAudit){this.ops.delete(key);return reply(503)}
  const done=async()=>{
    try{
      const state=await this.manager('snapshot',true)
      if(!checkLive()||!dev.control)throw Error('权限变化')
      const row=summary(state,dev).rows.find(x=>x.id===t.id)
      if(!row?.ops.includes(t.op))throw Error('状态已变化或外部启动')
      await this.manager('act',t.id,t.op)
      const after=await this.manager('snapshot',true)
      const actual=after.rows.find(x=>x.id===t.id)
      if(actual?.status!==(t.op==='stop'?'off':'up'))throw Error('状态尚未确认')
      t.progress='ok'
    }catch(error){t.progress='failed';t.reason=explain(error.message)}
    t.end=Date.now()
    this.log(t.progress==='ok'?'手机操作完成':'手机操作未完成',dev.id,t.id,t.op)
    this.onChange()
  }
  void done()
  reply(202,t)
 }
}
module.exports={Companion,networks,summary,createIdentity}

