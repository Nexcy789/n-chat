'use strict'
const rootLook=document.documentElement
const prefersDark=matchMedia('(prefers-color-scheme:dark)')
const palettes21=['night','clay','plum','celadon']
const modes21=['auto','light','dark']
let look={}
try{look=JSON.parse(localStorage.getItem('nchat-look')||'{}')}catch{}
if(!modes21.includes(look.mode))look.mode='auto'
if(!palettes21.includes(look.palette))look.palette='night'
if(typeof look.frames!=='boolean')look.frames=true
const setRoot=()=>{
 const scheme=look.mode==='auto'?(prefersDark.matches?'dark':'light'):look.mode
 rootLook.dataset.scheme=scheme
 rootLook.dataset.palette=look.palette
 return scheme
}
setRoot()
document.addEventListener('DOMContentLoaded',()=>{
 const paint=()=>{
   const scheme=setRoot()
   for(const el of document.querySelectorAll('[data-mode-choice]'))el.setAttribute('aria-pressed',String(look.mode===el.dataset.modeChoice))
   for(const el of document.querySelectorAll('[data-color-choice]'))el.setAttribute('aria-pressed',String(look.palette===el.dataset.colorChoice))
   document.querySelector('#haloToggle').setAttribute('aria-checked',String(look.frames))
   const styles=getComputedStyle(rootLook)
   const bar=styles.getPropertyValue('--nc-nav').trim(),fg=styles.getPropertyValue('--nc-fg').trim()
   if(window.nchat?.appearance)window.nchat.appearance({...look,scheme,bar,fg}).catch(()=>{})
 }
 const update=()=>{
    localStorage.setItem('nchat-look',JSON.stringify(look))
    paint()
 }
 document.querySelectorAll('[data-mode-choice]').forEach(el=>el.onclick=()=>{look.mode=el.dataset.modeChoice;update()})
 document.querySelectorAll('[data-color-choice]').forEach(el=>el.onclick=()=>{look.palette=el.dataset.colorChoice;update()})
 document.getElementById('haloToggle').onclick=()=>{look.frames=!look.frames;update()}
 document.getElementById('shellBackup').onclick=async e=>{
    if(!await ask('备份聊天记录？','将当前消息、会话索引和角色记忆副本保存到电脑的 backups 目录。这份备份不含完整媒体库和所有程序文件。'))return
    const b=e.currentTarget||document.getElementById('shellBackup');b.disabled=true
    try{const result=await window.nchat.backup();notice(result?'已备份到电脑':'备份失败，请检查聊天服务和磁盘空间')}catch{notice('备份未确认，请检查聊天服务')}finally{b.disabled=false}
 }
 document.getElementById('myFaceButton').onclick=()=>window.nchat.myFace().catch(()=>notice('请先连接聊天服务'))
 prefersDark.addEventListener('change',paint)
 paint()
})