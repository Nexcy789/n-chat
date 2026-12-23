'use strict'
const $=id=>document.getElementById(id),api=window.nchat
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const symbols={
 phone:'<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18.4h4M10 5h4"/>',
 chat:'<path d="M21 11a9 8 0 0 1-9 8H8l-5 3 1-7a9 8 0 1 1 17-4Z"/><path d="M8 11h.2m3.8 0h.2m3.8 0h.2"/>',
 services:'<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.5M7 17.5h.5m4.5 0h5"/>',
 events:'<path d="M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 8h8m-8 4h8m-8 4h4"/>',
 plugins:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/><path d="M17.5 3v7M14 6.5h7"/>',
 prefs:'<circle cx="12" cy="12" r="3.4"/><path d="M10 2h4l.7 2.5 2.2 1.3 2.5-.6 2 3.5-1.8 2v2.6l1.8 2-2 3.5-2.5-.6-2.2 1.3L14 22h-4l-.7-2.5-2.2-1.3-2.5.6-2-3.5 1.8-2v-2.6l-1.8-2 2-3.5 2.5.6 2.2-1.3Z"/>',
 voice:'<path d="M3 10v4m5-9v14m4-16v18m4-14v10m5-7v4"/>',
 paint:'<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="15.5" cy="8.5" r="1.5"/><path d="m4 17 5-6 5 6 3-3 4 4"/>',
 heart:'<path d="M12 21C-6 10 6-2 12 6c6-8 18 4 0 15Z"/>'
}
const icon=name=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'+(symbols[name]||symbols.chat)+'</svg>'
const names={chat:'聊天',services:'服务',plugins:'扩展',events:'记录',prefs:'设置',phone:'手机'}
const status={up:'运行中',off:'未启动',partial:'未就绪',conflict:'有冲突',unknown:'检测失败'}
const labels={core:'聊天核心',voice:'语音合成',paint:'绘图浏览器',app:'管理器'},description={core:'DSH · WebChat',voice:'BreezeTTS',paint:'豆包 · Edge'}
const progress={start:'正在启动',restart:'正在重启',stop:'正在停止'},verbs={start:'启动',stop:'停止',restart:'重启'}
let data,paused=false,toastTimer,acting=new Set(),current='chat'
$('rail').innerHTML=Object.entries(names).map(([key,name],i)=>'<button id="to-'+key+'" title="'+name+'　Ctrl+'+(i+1)+'" data-jump="'+key+'">'+icon(key)+name+'</button>').join('')
$('rail').appendChild($('to-prefs'))
function page(id){
 current=id
 if(id==='phone')void readPhone()
 document.querySelectorAll('main').forEach(el=>el.hidden=el.id!==id)
 document.querySelectorAll('nav button').forEach(el=>el.classList.toggle('active',el.dataset.jump===id))
 $('title').textContent=id==='chat'?'':' /　'+names[id]
 if(id==='plugins')loadInventory().catch(()=>{$('pluginSub').textContent='读取扩展清单失败，请检查 group 配置文件。'})
 if(data)draw()
}
function notice(text){
 clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false
 toastTimer=setTimeout(()=>$('toast').hidden=true,3700)
}
function ask(q,why){
 const d=document.querySelector('dialog');$('question').textContent=q;$('explain').textContent=why
 return new Promise(resolve=>{d.onclose=()=>resolve(d.returnValue==='yes');d.returnValue='';$('cancel').onclick=()=>d.close();$('confirm').onclick=()=>d.close('yes');d.showModal()})
}
const stamp=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
const dateLabel=t=>[new Date(t).getMonth()+1,new Date(t).getDate()].map(n=>String(n).padStart(2,'0')).join('-')
const elapsed=t=>{const min=Math.floor((Date.now()-t)/60000);return min>=60?Math.floor(min/60)+' 小时 '+min%60+' 分钟':min>0?min+' 分钟':'不足 1 分钟'}
const empty=text=>'<div class="empty">'+text+'</div>'
function eventsHtml(rows){
 return rows.map(e=>'<div class="event"><time>'+dateLabel(e.time)+'　'+stamp(e.time)+'</time><span>'+esc(labels[e.id])+'</span><em class="'+esc(e.level)+'">'+({info:'信息',warn:'提醒',error:'错误'}[e.level]||'事件')+'</em><div>'+esc(e.message)+'</div></div>').join('')||empty('没有符合条件的事件')
}
function events(){
 if(!data)return
 const text=$('search').value.trim().toLowerCase(),source=$('source').value,level=$('level').value
 const rows=(frozen||data.events).filter(e=>(!source||e.id===source)&&(!level||e.level===level)&&[e.message,labels[e.id]].join(' ').toLowerCase().includes(text)).reverse()
 const html=eventsHtml(rows)
 if($('history').innerHTML!==html)$('history').innerHTML=html
}
function serviceRow(r){
 const pending=progress[r.job]||acting.has(r.id)&&'处理中'
 const tag=pending||status[r.status]
 const action=op=>'<button data-id="'+r.id+'" data-op="'+op+'" class="'+(op==='start'?'primary':'')+'">'+verbs[op]+'</button>'
 const controls=pending?'<button disabled>请稍候</button>':r.owned?action('restart')+action('stop'):r.status==='off'?action('start'):'<small>'+(r.pid?'外部启动 · 仅连接':'已暂停操作')+'</small>'
 const two=(one,two)=>'<div class="metric">'+one+'<p>'+two+'</p></div>'
 return '<div class="service"><div class="tile '+r.id+'">'+icon(r.id)+'</div><div class="info"><strong>'+esc(r.name)+'</strong><span class="status '+(pending?'wait':r.status)+'">'+tag+'</span><p>'+description[r.id]+'　·　'+r.port+'</p></div>'+
 two(r.pid?'PID '+r.pid:'—',r.pid?elapsed(r.since):'运行时长')+
 two(r.ram?r.ram+' MB':'—',r.cpu!=null?'CPU '+r.cpu+'%':'资源占用')+'<div class="actions">'+controls+'</div></div>'
}
function setting(key,label,detail){
 return '<div class="setting"><div class="grow"><strong>'+esc(label)+'</strong><p>'+esc(detail)+'</p></div><button class="toggle" data-key="'+key+'" role="switch" aria-label="'+esc(label)+'" aria-checked="'+data.options[key]+'"></button></div>'
}
function draw(){
 const core=data.rows.find(r=>r.id==='core')
 const live=data.rows.filter(r=>r.status==='up').length
 $('to-services').classList.toggle('alert',core.status!=='up'||data.rows.some(r=>r.status==='conflict'))
 $('waitTitle').textContent=core.job?'正在启动聊天核心':core.status==='up'?'正在载入会话':'暂时连不上聊天'
 $('waitText').textContent=core.status==='conflict'?'端口被占用，已阻止重复启动。':core.status==='off'?'可以在服务管理中启动聊天核心。':'连接成功后会自动进入聊天。'
 if(current==='services'){
   $('subtitle').textContent=live+' / 3 项服务已就绪　·　'+(core.status==='up'?'聊天在线，网页与手机共用同一份记录':'请先检查聊天核心')
   $('serviceRows').innerHTML=data.rows.map(serviceRow).join('')
   $('last').textContent=stamp(data.at)+' 更新'
   $('startAll').disabled=!data.rows.some(r=>r.status==='off'&&!r.job&&!acting.has(r.id))
   $('recent').innerHTML=eventsHtml(data.events.slice(-3).reverse())
 }else if(current==='events')events()
 else if(current==='prefs'){
   const entries=data.rows.map(r=>setting(r.id,r.name,description[r.id]+'　·　'+r.port)).join('')
   if($('auto').innerHTML!==entries)$('auto').innerHTML=entries
   $('window').innerHTML=setting('tray','关闭窗口时收至托盘','关闭此项后，点 × 退出桌面端，保留后台服务。')
   $('localURL').textContent='http://127.0.0.1:'+core.port+'/'
   $('localStatus').className='status '+core.status
   $('localStatus').textContent=status[core.status]
   $('ver').textContent='2.3　·　DSH '+data.version+'　·　Windows'
   const own=data.rows.filter(r=>r.owned)
   $('stopExit').disabled=!own.length||data.rows.some(r=>r.job)||acting.size>0
   $('stopHint').textContent=own.length?'本次将停止 '+own.map(r=>r.name).join('、')+'。外部实例会保留。':'当前没有桌面端托管的服务。'
 }
}
const extensions={'dsh-webchat':['聊天与会话','chat'],'ebbinghaus-memory':['角色记忆','heart'],'dsh-voice':['语音生成','voice'],'dsh-cover':['角色翻唱','voice'],'dsh-doubao-painter':['豆包绘图','paint'],'dsh-plugin-save-token':['上下文压缩','events'],'dsh-qq-bili':['哔哩哔哩视频','paint'],'dsh-memewiki':['网络梗百科','chat'],'dsh-skin-deepglass':['DSH 界面主题','paint'],'dsh-yubagu':['语料与表达','events']}
async function loadInventory(){
 const list=await api.inventory();$('pluginSub').textContent='group　·　已登记 '+list.length+' 个扩展　·　只读清单'
 $('extensions').innerHTML=list.map(p=>{const [name,symbol]=extensions[p.id]||[p.id,'plugins'];return '<div class="plugin"><div class="tile '+symbol+'">'+icon(symbol)+'</div><div class="grow"><strong>'+esc(name)+'</strong><p>'+esc(p.id)+'</p></div><span class="version">'+esc(p.version)+'</span><small>'+esc(p.where)+'</small></div>'}).join('')
}
async function run(id,op){
 if(acting.has(id))return
 if(op!=='start'){
   const why={core:'这会中断电脑和手机的聊天连接。请确认角色已回复完毕。',voice:'正在合成的语音会中断，文字聊天不受影响。',paint:'正在生成的图片可能丢失，请先确认绘图已结束。'}
   if(!await ask('确定'+verbs[op]+labels[id]+'？',why[id]))return
 }
 acting.add(id);draw()
 try{const result=await api.operate(id,op);notice(result.ok?labels[id]+'已'+verbs[op]:result.error)}catch{notice('操作结果未确认，请刷新服务状态')}
 finally{acting.delete(id);draw();await api.status()}
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return
 const {jump,key,id,op}=b.dataset
 if(jump)api.page(jump)
 if(id&&op)run(id,op)
 if(key){try{await api.option(key,!data.options[key])}catch{notice('未能保存设置')}}
})
$('refresh').onclick=async()=>{$('refresh').disabled=true;try{await api.status()}finally{$('refresh').disabled=false}}
$('startAll').onclick=()=>{for(const s of data.rows)if(s.status==='off'&&!s.job)run(s.id,'start')}
let frozen=null
$('pause').onclick=()=>{paused=!paused;frozen=paused?data.events.slice():null;$('pause').textContent=paused?'继续':'暂停';events()}
for(const id of ['source','level','search'])$(id).oninput=events
$('download').onclick=async()=>{try{if(await api.export())notice('运行记录已导出')}catch{notice('导出失败，请检查文件位置')}}
$('open').onclick=()=>api.folder()
$('exit').onclick=()=>api.exit()
$('stopExit').onclick=async()=>{
 const own=data.rows.filter(r=>r.owned&&!r.job)
 if(!own.length||!await ask('停止托管服务并退出？','将依次停止 '+own.map(r=>r.name).join('、')+'。请确认没有正在进行的聊天、语音或绘图任务。外部启动的实例会保留。'))return
 try{
   for(const r of own){
     const res=await api.operate(r.id,'stop')
     if(!res.ok){notice(res.error+'，已取消退出');return}
   }
   api.exit()
 }catch{notice('服务状态未确认，已取消退出')}
}
document.addEventListener('keydown',e=>{if(e.ctrlKey&&/^[1-6]$/.test(e.key)&&!document.querySelector('dialog').open)api.page(Object.keys(names)[Number(e.key)-1])})
api.onState(s=>{data=s;draw()});api.onPage(page);api.notice(notice);page('chat')

