const net=require('node:net'),path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),crypto=require('node:crypto')
const cfg=require('./config.cjs')
fs.mkdirSync(cfg.local,{recursive:true})
const keyFile=path.join(cfg.local,'link.key')
if(!fs.existsSync(keyFile)){
  try{fs.writeFileSync(keyFile,crypto.randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
}
const key=fs.readFileSync(keyFile,'utf8')
if(!/^[a-f0-9]{64}$/.test(key))throw Error('本地连接信息不完整')
const pipe='\\\\.\\pipe\\nchat-'+crypto.createHash('sha256').update(cfg.root+key).digest('hex').slice(0,32)
const limited=(socket,handler)=>{
  let text=''
  socket.setEncoding('utf8');socket.on('data',part=>{
    text+=part
    if(text.length>250000)return socket.destroy()
    if(!text.endsWith('\n'))return
    let payload
    try{payload=JSON.parse(text)}catch{return socket.destroy()}
    text='';handler(payload)
  })
}
function request(op,...args){
  return new Promise((resolve,reject)=>{
    const socket=net.createConnection(pipe)
    socket.on('error',reject);socket.setTimeout(op==='act'?150000:16000,()=>socket.destroy(Error('服务管理器响应超时')))
    socket.on('close',()=>reject(Error('本机管理连接已关闭')))
    socket.once('connect',()=>socket.write(JSON.stringify({op,args,key})+'\n'))
    limited(socket,reply=>{socket.end();if(reply.error)reject(Error(reply.error));else resolve(reply.value)})
  })
}
async function connect(){
  try{return await request('ping')}catch{}
  const p=spawn(cfg.node,[__filename],{detached:true,windowsHide:true,stdio:'ignore',cwd:__dirname,env:{...process.env,DSH_HOME:cfg.home}})
  p.on('error',()=>{});p.unref()
  for(let i=0;i<40;i++){await new Promise(r=>setTimeout(r,175));try{return await request('ping')}catch{}}
  throw Error('连接服务管理器失败，请重新打开 n-chat')
}
if(require.main===module){
  const {Manager}=require('./manager.cjs')
  let mgr,last=Date.now()
  const server=net.createServer(socket=>{
    socket.on('error',()=>{});socket.setTimeout(155000,()=>socket.destroy())
    limited(socket,async q=>{
      if(q?.key!==key||!Array.isArray(q.args))return socket.destroy()
      last=Date.now()
      try{
        const [a,b]=q.args
        let value
        switch(q.op){
          case 'ping':value=true;break
          case 'snapshot':value=await mgr.snapshot(a===true);break
          case 'act':await mgr.act(a,b);value=true;break
          case 'option':mgr.configure(a,b);value=true;break
          default:throw Error('不支持此操作')
        }
        socket.end(JSON.stringify({value})+'\n')
      }catch(e){socket.end(JSON.stringify({error:q.op==='act'?e.message:'无法保存设置或连接管理器'})+'\n')}
    })
  })
  server.on('error',()=>process.exit(2))
  server.listen(pipe,()=>{
    mgr=new Manager(cfg)
    setInterval(()=>{
      if(!mgr.owned.size&&!mgr.jobs.size&&Date.now()-last>120000)server.close(()=>process.exit(0))
      else if(mgr.owned.size&&Date.now()-last>12000)mgr.scan().catch(()=>{})
    },15000).unref()
  })
}
module.exports={request,connect}

