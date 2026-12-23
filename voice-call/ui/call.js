'use strict'
const $=id=>document.getElementById(id), query=new URLSearchParams(location.search)
const native=window.VoiceNative,desktop=window.VoicePanel
const names={role1:'角色一',role2:'角色二',role3:'角色三'}
const role=query.get('role'),scheme=query.get('scheme')
const base=native?native.server():query.get('base')
document.documentElement.classList.toggle('light',scheme==='light')
document.documentElement.dataset.role=role
document.body.classList.toggle('android',!!native)
$('name').textContent=names[role]||'私聊'
$('fallback').textContent=$('name').textContent.slice(-1)
document.title='与'+$('name').textContent+'通话'
const now=()=>performance.timeOrigin+performance.now()
let ws,connected=false,ended=false,started=0,muted=false,pending=false,asked=false,sending=0
let micOn=false,micReady=false,micBusy=false,overlap=false,stream,processor,micCtx,micSerial=0
let playing=false,volume=0,quietUntil=0,clip=null,tipTimer,gateTimer
const pendingText=new Map()
const status=text=>{$('status').textContent=text}
function hint(text,duration=4300){
 clearTimeout(tipTimer);$('hint').textContent=text;$('hint').hidden=!text
 if(text&&duration)tipTimer=setTimeout(()=>hint(''),duration)
}
function tx(o){
 if(ws?.readyState!==1)return false
 ws.send(o instanceof ArrayBuffer?o:JSON.stringify(o));return true
}
function line(text,cls=''){
 $('welcome')?.remove()
 const box=$('history'),node=document.createElement('div')
 node.textContent=text;node.className=cls;box.append(node)
 if(box.childElementCount>45)box.firstElementChild.remove()
 box.scrollTop=box.scrollHeight;return node
}
function standby(){
 if(!connected)return
 if(playing)status('正在说话')
 else if(pending)status('正在想怎么回答')
 else if(micOn)status('正在听你说')
 else status('已静音 · 可以打字')
 $('cut').disabled=!(pending||playing)
}
function playbackEnded(cut=false){
 if(cut&&clip)clip.classList.add('clipped')
 clip=null;playing=false;document.body.classList.remove('talking')
 quietUntil=performance.now()+230
 standby()
}
const speaker=new Speaker(o=>{
 if(o.op==='ready')return
 if(o.op==='playing'){
   status('正在说话');document.body.classList.add('talking')
 }
 if(o.op==='done'||o.op==='stopped'||o.op==='audioError'){
   playbackEnded(o.op!=='done')
   if(o.op==='audioError')hint('声音被暂停，点声音按钮恢复。')
 }
 tx(o)
},now)
async function enable(){
 await speaker.unlock()
 speaker.meter.disconnect()
 if(!muted)speaker.meter.connect(speaker.ctx.destination)
}
function allowFrame(){return connected&&micReady&&micOn&&(overlap||(!playing&&performance.now()>=quietUntil))}
function micFrame(pcm){
 if(!allowFrame()||!pcm.byteLength||ws.bufferedAmount>64000)return
 let peak=0;const a=new Int16Array(pcm)
 for(let i=0;i<a.length;i+=4)peak=Math.max(peak,Math.abs(a[i]))
 volume=Math.min(1,peak/7500)
 tx(pcm)
}
function setMic(on){
 micOn=on;micBusy=false
 $('mic').classList.toggle('open',on)
 $('mic').querySelector('b').textContent=on?'静音':'开麦'
 $('mic').disabled=!connected
 standby()
}
function stopMic(){
 ++micSerial;micReady=false
 if(native)native.stopMic()
 if(processor){processor.onaudioprocess=null;processor.disconnect();processor=null}
 if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}
 if(micCtx){micCtx.close().catch(()=>{});micCtx=null}
 if(connected)tx({op:'mic',on:false})
 setMic(false)
}
function micFail(text){stopMic();hint(text||'无法使用麦克风，仍可以打字。')}
window.voiceNativeState=(ok,reason)=>{
 if((!micBusy&&!micOn)||!connected){if(ok)native?.stopMic();return}
 if(!ok)return micFail(reason)
 setMic(true)
}
window.voiceNativePcm=b64=>{
 if(!allowFrame())return
 const s=atob(b64),buf=new Uint8Array(s.length)
 for(let i=0;i<s.length;i++)buf[i]=s.charCodeAt(i)
 micFrame(buf.buffer)
}
window.voicePaused=()=>{
 if(micOn||micBusy){stopMic();hint('已在后台关闭麦克风，回来后可重新开麦。')}
 if(playing)cut()
}
async function getMic(){
 if(!connected||!micBusy)return
 const version=micSerial
 micReady=true
 if(native){native.startMic();return}
 try{
   const source=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
   if(version!==micSerial||!connected){source.getTracks().forEach(t=>t.stop());return}
   stream=source
   stream.getAudioTracks()[0].onended=()=>{if(micOn)micFail('麦克风已断开')}
   const ctx=micCtx=new AudioContext({sampleRate:16000})
   await ctx.resume()
   if(version!==micSerial)return
   const input=ctx.createMediaStreamSource(stream),node=processor=ctx.createScriptProcessor(1024,1,1)
   node.onaudioprocess=e=>{
     if(!allowFrame())return
     const data=e.inputBuffer.getChannelData(0),ratio=ctx.sampleRate/16000,out=new Int16Array(Math.floor(data.length/ratio))
     for(let j=0;j<out.length;j++)out[j]=Math.max(-32768,Math.min(32767,Math.round(data[Math.floor(j*ratio)]*32767)))
     micFrame(out.buffer)
   }
   input.connect(node);node.connect(ctx.destination)
   setMic(true)
 }catch{if(version===micSerial)micFail('请检查系统麦克风权限和输入设备，仍可打字。')}
}
function toggleMic(){
 if(micOn||micBusy){stopMic();return}
 if(!connected)return
 micBusy=true;status('正在准备麦克风…')
 $('mic').querySelector('b').textContent='取消'
 tx({op:'mic',on:true,overlap})
}
function cut(){
 if(speaker.job)speaker.stop()
 else tx({op:'interrupt'})
 pending=false;playbackEnded(true)
}
function disconnect(close=false){
 connected=false;started=0
 clearTimeout(gateTimer)
 speaker.stop(false);stopMic();playing=false;pending=false;clip=null
 document.body.classList.remove('online','talking')
 $('text').disabled=$('send').disabled=$('cut').disabled=true
 $('elapsed').textContent='已断开'
 if(!ended){status('连接中断');$('retry').hidden=false}
 if(close&&ws){tx({op:'hangup'});ws.close(1000)}
 for(const text of pendingText.values()){
   if(!$('text').value)$('text').value=text
   line('待核对是否已发送 · '+text,'system')
 }
 pendingText.clear()
}
function hangup(){
 if(ended)return
 ended=true;disconnect(true);speaker.ctx?.close().catch(()=>{})
 if(native)native.hangup()
 else if(desktop)desktop.hangup()
 else window.close()
}
function handle(m){
 if(m.type==='connected'){
   clearTimeout(gateTimer)
   connected=true;started=performance.now()
   $('elapsed').textContent='00:00';$('retry').hidden=true
   document.body.classList.add('online')
   $('mic').disabled=$('text').disabled=$('send').disabled=false
   standby()
   enable().catch(()=>hint('点一次声音按钮以启用声音'))
 }else if(m.type==='avatar'){
   $('photo').onload=()=>{$('photo').hidden=false;$('fallback').hidden=true}
   $('photo').src=m.src
 }else if(m.type==='micReady'){if(!micOn)void getMic()}
 else if(m.type==='micError')micFail(m.text)
 else if(m.type==='hearing'){if(micOn)status('听到你了…')}
 else if(m.type==='decoding'){if(micOn)status('正在识别…')}
 else if(m.type==='unclear'){standby();hint('没听清，再说一次试试。')}
 else if(m.type==='accepted'){
   pendingText.delete(m.id);line(m.text,'self')
   pending=true;standby()
 }else if(m.type==='rejected'){
   pendingText.delete(m.id);if(!$('text').value)$('text').value=m.text
   line('发送失败 · '+m.text,'system');pending=false;standby()
 }else if(m.type==='reply'){
   clip=line(m.text);pending=false;status('准备声音…')
 }else if(m.type==='begin'){
   playing=true;$('cut').disabled=false
   speaker.begin(m)
 }else if(m.type==='endPart')speaker.endPart(m)
 else if(m.type==='stop'&&m.id===speaker.job?.id){speaker.stop(false);playbackEnded(true)}
 else if(m.type==='status'){
   if(m.text==='正在想怎么回答')pending=true
   else pending=false
   standby()
 }else if(m.type==='error'){hint(m.text,8500);pending=false;standby()}
}
function connect(){
 if(ended||ws?.readyState===0||connected)return
 try{
   const u=new URL(base)
   if(!['http:','https:'].includes(u.protocol)||!Object.hasOwn(names,role))throw Error()
   const socket=ws=new WebSocket((u.protocol==='https:'?'wss://':'ws://')+u.host+'/api/voice-call')
   socket.binaryType='arraybuffer'
   $('elapsed').textContent='连接中';status('正在连接…')
   socket.onopen=()=>tx({op:'open',role})
   socket.onmessage=e=>{
     if(ws!==socket||ended)return
     if(e.data instanceof ArrayBuffer)speaker.pcm(e.data)
     else handle(JSON.parse(e.data))
   }
   socket.onclose=e=>{
     if(socket!==ws||ended)return
     disconnect()
     hint(e.code===4009?'已有通话，请先挂断另一端。':'请检查聊天核心是否已更新，点右上角重新连接。',0)
   }
   gateTimer=setTimeout(()=>{if(!connected&&socket===ws)socket.close()},9500)
 }catch{disconnect();hint('未连接到聊天核心，请先打开私聊。',0)}
}
$('form').onsubmit=e=>{
 e.preventDefault()
 const text=$('text').value.trim()
 if(!text||!connected)return
 if(playing)cut()
 const id=++sending
 if(tx({op:'user',text,id})){pendingText.set(id,text);$('text').value='';pending=true;standby()}
}
$('mic').onclick=toggleMic;$('cut').onclick=cut;$('hang').onclick=hangup
$('send').onmousedown=e=>e.preventDefault()
$('speaker').onclick=async()=>{
 if(speaker.ctx?.state!=='running')muted=false
 else muted=!muted
 try{await enable()}catch{hint('打开声音失败，请检查播放设备。');return}
 $('speaker').classList.toggle('muted',muted)
 $('speaker').title=muted?'打开声音':'关闭声音'
 $('speaker').setAttribute('aria-label',$('speaker').title);hint(muted?'已关闭对方声音':'已打开对方声音',1500)
}
$('prefs').onclick=()=>{$('options').hidden=!$('options').hidden}
$('close').onclick=()=>{$('options').hidden=true}
$('retry').onclick=()=>{$('options').hidden=true;hint('');connect()}
$('overlap').onchange=()=>{overlap=$('overlap').checked;if(micOn)tx({op:'mic',on:true,overlap})}
$('min').onclick=()=>{const small=document.body.classList.toggle('small');$('options').hidden=true;$('min').title=small?'展开通话':'收起通话';desktop?.compact(small)}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){if(!$('options').hidden)$('options').hidden=true;else if(pending||playing)cut()}
})
window.addEventListener('pagehide',()=>{ended=true;disconnect(true)})
let followTail=true
$('history').onscroll=()=>{const el=$('history');followTail=el.scrollHeight-el.clientHeight-el.scrollTop<42}
new ResizeObserver(()=>{const el=$('history');if(followTail)el.scrollTop=el.scrollHeight}).observe($('history'))
const bars=Array.from({length:19},()=>{const b=document.createElement('i');$('wave').append(b);return b})
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches
setInterval(()=>{
 if(started){
  const elapsed=Math.floor((performance.now()-started)/1000)
  $('elapsed').textContent=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0')
 }
 const level=reduce?0:(playing?speaker.getLevel():micOn?volume:0)
 volume*=.6
 bars.forEach((b,i)=>b.style.transform='scaleY('+(.17+level*(.25+.54*Math.abs(Math.sin(i*1.2+now()/230)))).toFixed(2)+')')
},85)
connect()
