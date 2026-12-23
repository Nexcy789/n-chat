'use strict'
let phoneState,phoneBusy=false,phoneSelected='',phonePrevious=''
const prettyTime=t=>dateLabel(t)+' '+stamp(t)
function qrSVG(rows){
 let d=''
 rows.forEach((row,y)=>[...row].forEach((on,x)=>{if(on==='1')d+='M'+x+' '+y+'h1v1h-1z'}))
 return '<svg class="joinQR" role="img" aria-label="主机配对二维码" viewBox="-4 -4 '+(rows.length+8)+' '+(rows.length+8)+'" shape-rendering="crispEdges"><path fill="#0d1220" d="'+d+'"/></svg>'
}
function phoneTick(){
 if(!phoneState?.deadline||!$('remain'))return
 const seconds=Math.max(0,Math.ceil((phoneState.deadline-Date.now())/1000))
 $('remain').textContent=seconds+' 秒后关闭配对'
 if(!seconds&&!phoneBusy)void readPhone()
}
function paintPhone(s){
 phoneState=s
 $('phoneBadge').innerHTML='<span class="status '+(s.running?'up':'')+'">'+(s.running?'已开启':'已关闭')+'</span>'
 const list=s.available
 if(!list.some(i=>i.address===phoneSelected))phoneSelected=list.find(i=>i.address===s.addr)?.address||list[0]?.address||''
 const ip=s.running?s.addr:phoneSelected
 const options=list.map(i=>'<option value="'+esc(i.address)+'" '+(i.address===ip?'selected':'')+'>'+esc(i.mesh?'组网 · '+i.name:i.name)+'　'+esc(i.address)+'</option>').join('')
 const html='<div class="host"><div class="bigPhone">'+icon('phone')+'</div><div class="grow"><strong>'+(s.running?'手机控制台在线':'连接你的手机')+'</strong><p>'+(s.running?'仅监听 '+esc(s.addr)+':'+s.port+'　·　已加密':'请选择和手机互通的网络。只在选中的地址开启加密连接。')+'</p></div>'+
 (!s.running?'<select id="address" aria-label="选择网络">'+(options||'<option>未找到可用的局域网</option>')+'</select>':'')+
 '<button id="phonePower" data-act="'+(s.running?'off':'on')+'" '+(s.blocked||!s.running&&!ip?'disabled':'')+' class="'+(s.running?'':'primary')+'">'+(s.running?'关闭连接':'开启连接')+'</button>'+
 (s.running&&!s.deadline?'<button data-act="invite" class="primary">配对新手机</button>':'')+'</div>'+
 '<div class="pairIntro"><span>1</span>电脑开启连接，点「配对新手机」<span>2</span>手机进入「控制台」扫码<span>3</span>核对数字并在此确认</div>'
 if(phonePrevious!==html){$('phonePanel').innerHTML=html;phonePrevious=html}
 $('phoneError').textContent=s.notice||''
 const p=s.pending
 let enroll=''
 if(s.deadline){
  const code=s.code.match(/.{4}/g).join(' ')
  enroll='<section class="surface join">'+(p?'<div class="pairCode">'+esc(p.number.slice(0,3))+' '+esc(p.number.slice(3))+'</div>':qrSVG(s.qr))+'<div class="grow"><strong>'+(p?esc(p.name)+' 请求连接':'用 n-chat 控制台扫码')+'</strong>'+
 (p?'<p>请核对手机上的六位数字。只接受你正在操作的手机。</p><p>首次配对只允许查看服务状态。</p>':'<p>打开手机的会话列表，点「控制台」→「扫码配对」。</p><p>也可手动输入主机地址和校验码。</p><code>'+esc(s.addr)+':'+s.port+'</code><code>'+esc(code)+'</code>')+
 '<div class="bar"><span id="remain"></span><span class="grow"></span><button data-act="'+(p?'deny':'cancel')+'" data-device="'+esc(p?.id)+'">'+(p?'拒绝':'取消配对')+'</button>'+(p?'<button data-act="approve" data-device="'+esc(p.id)+'" class="primary">数字一致，允许配对</button>':'')+'</div></div></section>'
 }
 if($('enroll').dataset.key!==String(s.deadline)+String(p?.id)){
   $('enroll').innerHTML=enroll;$('enroll').dataset.key=String(s.deadline)+String(p?.id)
 }
 phoneTick()
 $('deviceCount').textContent=s.devices.length+' / 8'
 const slots=s.devices.map(d=>'<div class="setting"><div class="tile">'+icon('phone')+'</div><div class="grow"><strong>'+esc(d.name)+'</strong><span class="status '+(d.control?'warn':'up')+'">'+(d.control?'可管理语音与绘图':'只读')+'</span><p>设备 '+d.id.slice(-6)+'　·　'+(d.last?'上次连接 '+prettyTime(d.last):'配对于 '+prettyTime(d.added))+'</p></div><button data-act="'+(d.control?'readonly':'grant')+'" data-device="'+d.id+'">'+(d.control?'改为只读':'授予有限控制')+'</button><button data-act="revoke" data-device="'+d.id+'">解除配对</button></div>').join('')
 $('deviceList').innerHTML=slots||empty('尚未配对手机。每台设备都需要在电脑上确认。')
 $('phoneLog').innerHTML=s.recent.map(r=>'<div class="event"><time>'+prettyTime(r.at)+'</time><span>'+esc(r.device?.slice(-6)||'本机')+'</span><div>'+esc(r.event)+'　'+esc(labels[r.target]||'')+esc(verbs[r.result]||'')+'</div></div>').join('')||empty('开启手机连接后，操作记录会显示在这里。')
}
async function readPhone(){
 try{const r=await api.phone('read');if(r.ok)paintPhone(r.state)}catch{notice('暂时无法读取手机连接状态')}
}
$('phone').addEventListener('change',e=>{if(e.target.id==='address')phoneSelected=e.target.value})
$('phone').addEventListener('click',async e=>{
 const btn=e.target.closest('[data-act]');if(!btn||phoneBusy)return
 const {act,device}=btn.dataset
 if(act==='grant'&&!await ask('授予有限控制？','这台手机将能启动语音和绘图，并停止或重启桌面端托管的语音和绘图服务。聊天核心、插件、文件与设置仍不可操作。'))return
 if(act==='revoke'&&!await ask('解除与这台手机的配对？','手机将立即失去控制台访问权限。原来的聊天连接不变。'))return
 if(act==='on'&&!await ask('开启手机连接？','仅在 '+phoneSelected+':'+phoneState.port+' 接受加密连接。请只选择信任的网络。再次启动客户端时会沿用这项设置。'))return
 phoneBusy=true;btn.disabled=true
 try{
  const r=await api.phone(act,act==='on'?phoneSelected:device)
  if(r.state)paintPhone(r.state)
  if(!r.ok)notice(r.error)
 }catch{notice('连接失败，请刷新后再试')}finally{btn.disabled=false;phoneBusy=false}
})
api.onPhone(paintPhone)
setInterval(()=>{if(current==='phone')phoneTick()},500)
setInterval(()=>{if(current==='phone'&&phoneState?.running&&!phoneBusy)void readPhone()},6000)
