'use strict'
const {WebSocketServer}=require('ws')
const {fork}=require('node:child_process')
const path=require('node:path'),fs=require('node:fs')
const {split,boundary}=require('./coordinator.cjs')
const endpoint='http://127.0.0.1:8137'
const roles=new Set(['role1','role3','role2'])
function local(ip){
 ip=(ip||'').replace(/^::ffff:/,'')
 return ip==='127.0.0.1'||ip==='::1'
}
function trusted(ip){
 return local(ip)||/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip.replace(/^::ffff:/,''))
}
module.exports=function createHub({submit,avatars,uploadDir,finishCall}){
 const notes=new Map()
 const wss=new WebSocketServer({noServer:true,maxPayload:16384,perMessageDeflate:false})
 let current=null,sequence=0
 function attach(server){
   server.on('upgrade',(req,socket,head)=>{
     const from=req.socket.remoteAddress||'',origin=req.headers.origin
     if(req.url!=='/api/voice-call'||!trusted(from)||
        !(origin==='http://nchat-call.local'||(local(from)&&origin==='file://')))return socket.destroy()
     wss.handleUpgrade(req,socket,head,ws=>connect(ws))
   })
 }
 function connect(ws){
   let alive=true,closed=false,role='',conv='',job=null,child=null,ready=false,mic=false,session=0
   let callId='',callStart=0
   let utterance=0,waiting=false,allowTalk=false,volumeAt=Date.now(),received=0,turnTimer=null
   const send=o=>{if(ws.readyState===1)ws.send(Buffer.isBuffer(o)?o:JSON.stringify(o))}
   const info=text=>send({type:'status',text})
   const problem=text=>send({type:'error',text})
   const startup=setTimeout(()=>ws.close(4001,'open timeout'),12000)
   function close(){
     if(closed)return
     closed=true;clearTimeout(startup);clearInterval(heartbeat);clearTimeout(turnTimer)
     if(current===ws)current=null
     if(callId)finishCall?.(callId,Date.now())
     cancel(true)
     if(child){child.kill();child=null}
   }
   const heartbeat=setInterval(()=>{if(!alive){ws.terminate();return}alive=false;ws.ping()},15000)
   ws.on('pong',()=>{alive=true})
   ws.on('close',close);ws.on('error',()=>{close();ws.terminate()})
   function note(a){
     const b=boundary(a.parts,a.count,a.mid)
     if(!b.resume)return
     const point=b.mid?'第'+(a.count+1)+'句中途':'第'+a.count+'句后'
     notes.set(conv,{at:Date.now(),text:'[上轮在'+point+'打断，后文未播。'+(b.mid?'当时在说「'+b.mid.slice(0,42)+'」':'')+']'})
   }
   function cancel(remember=true){
     const a=job
     if(!a)return
     job=null;a.ctrl.abort();clearTimeout(a.expiry)
     if(remember)note(a)
     send({type:'stop',id:a.id})
   }
   function interrupt(){
     if(!job&&!waiting)return
     if(waiting){utterance++;waiting=false;clearTimeout(turnTimer)}
     cancel();info('已打断')
   }
   async function say(text){
     cancel()
     const parts=split(text.replace(/[\[【]语音[\]】]/gu,'').replace(/[*_#\x60]/g,'').slice(0,1800))
     if(!parts.length){info('等待说话');return}
     const a=job={id:++sequence,parts,count:0,mid:false,ctrl:new AbortController()}
     a.expiry=setTimeout(()=>{if(job===a){cancel();problem('播放超时，请重新说一句。')}},240000)
     send({type:'begin',id:a.id,parts:parts.length,rate:24000,buffer:180,texts:parts})
     try{
       for(let i=0;i<parts.length;i++){
         if(a!==job||closed)return
         const f=new FormData()
         f.set('voice_id',role);f.set('text',parts[i]);f.set('cfg_scale','1')
         const r=await fetch(endpoint+'/v1/audio/speech',{method:'POST',body:f,signal:AbortSignal.any([a.ctrl.signal,AbortSignal.timeout(45000)])})
         if(!r.ok||!r.headers.get('content-type')?.startsWith('audio/pcm')||+(r.headers.get('x-sample-rate')||24000)!==24000)throw Error('voice unavailable')
         let extra=null,n=0
         for await(let chunk of r.body){
           if(a!==job||closed)return
           let bytes=Buffer.from(chunk)
           if(extra)bytes=Buffer.concat([extra,bytes])
           extra=bytes.length%2?bytes.subarray(-1):null
           if(extra)bytes=bytes.subarray(0,-1)
           if(!bytes.length)continue
           if(ws.bufferedAmount>3000000)throw Error('slow link')
           const out=Buffer.allocUnsafe(bytes.length+8)
           out.writeUInt32LE(a.id,0);out.writeUInt32LE(i,4);bytes.copy(out,8)
           send(out);n+=bytes.length
         }
         if(!n||extra)throw Error('empty audio')
         if(job===a)send({type:'endPart',id:a.id,i})
       }
     }catch{
       if(job===a){cancel();problem('语音暂时不可用，回复已显示。请检查电脑上的语音合成服务。')}
     }
   }
   async function input(text,source,id){
     if(!text||text.length>1200)return problem('请发送 1 到 1200 字。')
     cancel()
     const n=++utterance
     waiting=true;clearTimeout(turnTimer)
     const ticket={callId,callStart,
       active:()=>!closed&&n===utterance,
       finish:()=>{
         if(ticket.active()&&waiting){waiting=false;clearTimeout(turnTimer);info('等待说话')}
       },
       reply:answer=>{
         if(!ticket.active()){
           if(!closed&&n+1===utterance&&!notes.has(conv))notes.set(conv,{at:Date.now(),text:'【通话提醒】上一次生成的回复在播出前被打断，对方没有听到。'})
           return
         }
         waiting=false;clearTimeout(turnTimer)
         send({type:'reply',text:answer})
         void say(answer)
       },
       fail:()=>{if(ticket.active()){ticket.finish();problem('消息已保存，角色暂时没有回应。')}}
     }
     try{
       const result=await submit(conv,text,ticket)
       if(!result?.ok)throw Error()
       send({type:'accepted',id,source,text,seq:result.message?.seq})
       if(ticket.active()&&waiting){
         info('正在想怎么回答')
         turnTimer=setTimeout(ticket.fail,190000)
       }
     }catch{ticket.finish();send({type:'rejected',id,text})}
   }
   function resetVad(){
     session++
     if(child?.connected)child.send({reset:true,session})
   }
   function micOn(){
     if(mic)return
     mic=true;resetVad()
     if(ready)return send({type:'micReady'})
     if(child)return
     const proc=child=fork(path.join(__dirname,'listen.cjs'),[],{windowsHide:true,execArgv:[],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc']})
     const failed=()=>{
       if(child!==proc)return
       child=null;mic=false;ready=false
       if(!closed)send({type:'micError',text:'电脑端语音识别不可用，仍可打字。'})
     }
     proc.on('error',failed);proc.on('exit',failed)
     proc.on('message',m=>{
       if(child!==proc||closed)return
       if(m.type==='ready'){
         ready=true;resetVad()
         if(mic)send({type:'micReady'})
         return
       }
       if(!mic||m.session!==session)return
       if(m.type==='beginSpeech'){
         if(job&&!allowTalk)return
         if(job)interrupt()
         send({type:'hearing'})
       }
       if(m.type==='recognizing')send({type:'decoding'})
       if(m.type==='result'){
         if(!m.text){send({type:'unclear'});return}
         if(job&&!allowTalk)return
         void input(m.text,'voice',0)
       }
       if(m.type==='failed'){failed();proc.kill()}
     })
   }
   ws.on('message',(raw,binary)=>{
    try{
     const now=Date.now()
     if(now-volumeAt>=1000){volumeAt=now;received=0}
     received+=raw.length
     if(received>150000)return ws.close(4008,'audio rate')
     if(binary){
       if(!role||!mic||!ready||!child?.connected||raw.length%2||(job&&!allowTalk))return
       child.send({pcm:raw,session});return
     }
     const m=JSON.parse(raw.toString())
     if(m.op==='open'&&!role){
       clearTimeout(startup)
       if(!roles.has(m.role))return ws.close(4001,'invalid role')
       if(current&&current!==ws&&current.readyState<2){problem('已有通话，请先挂断另一端。');return ws.close(4009,'busy')}
       current=ws;role=m.role;conv='dm:'+role;callId=require('node:crypto').randomUUID();callStart=Date.now()
       send({type:'connected'})
       try{
         const file=avatars()[role]
         const match=/^img-[\w-]+\.(jpg|jpeg|png|webp|gif)$/i.exec(file)
         if(match){
           const buf=fs.readFileSync(path.join(uploadDir,file))
           if(buf.length<6300000)send({type:'avatar',src:'data:image/'+(match[1]==='jpg'?'jpeg':match[1])+';base64,'+buf.toString('base64')})
         }
       }catch{}
       return
     }
     if(!role||current!==ws)return
     if(m.op==='hangup'){close();return ws.close(1000)}
     if(m.op==='mic'){allowTalk=!!m.overlap;if(m.on)micOn();else{mic=false;resetVad()};return}
     if(m.op==='user'){if(typeof m.text==='string')void input(m.text.trim(),'text',Number(m.id));return}
     if(m.op==='interrupt'&&!job){interrupt();return}
     if(!job||job.id!==m.id)return
     if(Number.isInteger(m.count)&&m.count>=job.count&&m.count<=job.parts.length){
       job.count=m.count;job.mid=!!m.mid&&m.count<job.parts.length
     }
     if(m.op==='done'&&job.count===job.parts.length){clearTimeout(job.expiry);job=null;info('等待说话')}
     else if(m.op==='stopped'||m.op==='interrupt'||m.op==='audioError')interrupt()
    }catch{problem('通话发生错误，仍可返回私聊。')}
   })
 }
 return {
  attach,
  hint(conv){
    const x=notes.get(conv)
    if(x&&Date.now()-x.at<30*60*1000)return x.text
    return ''
  },
  consumed(conv){notes.delete(conv)},
  close(){for(const ws of wss.clients)ws.terminate();wss.close()}
 }
}
