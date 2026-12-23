'use strict'
const {BrowserWindow,session,ipcMain,screen}=require('electron')
const path=require('node:path'),{pathToFileURL}=require('node:url')
let panel,attached=false
module.exports=function openVoice(base,role,scheme,icon){
 if(!['role1','role2','role3'].includes(role))return
 if(panel&&!panel.isDestroyed()){panel.show();panel.focus();return}
 const file=path.join(__dirname,'../voice-call/ui/index.html')
 const safe=wc=>wc===panel?.webContents&&!wc.isDestroyed()&&wc.getURL().split('?')[0]===pathToFileURL(file).href
 const voice=session.fromPartition('nchat-voice-panel')
 const allow=(wc,type,d)=>type==='media'&&safe(wc)&&panel.isVisible()&&panel.isFocused()&&
  (!d?.mediaTypes||d.mediaTypes.every(t=>t==='audio'))&&(!d?.mediaType||d.mediaType==='audio'||d.mediaType==='unknown')
 if(!attached){
   voice.setPermissionCheckHandler((wc,p,origin,d)=>allow(wc,p,d))
   voice.setPermissionRequestHandler((wc,p,cb,d)=>cb(allow(wc,p,d)))
   voice.on('will-download',e=>e.preventDefault())
   ipcMain.on('voice-panel', (e,action)=>{
     if(!safe(e.sender)||e.senderFrame!==panel.webContents.mainFrame)return
     if(action==='end'){panel.close();return}
     if(action!=='compact'&&action!=='full')return
     const {x,y,width}=panel.getBounds(),area=screen.getDisplayMatching(panel.getBounds()).workArea
     const [w,h]=action==='compact'?[266,168]:[372,Math.min(610,area.height)]
     panel.setBounds({width:w,height:h,x:Math.max(area.x,Math.min(x+width-w,area.x+area.width-w)),y:Math.max(area.y,Math.min(y,area.y+area.height-h))})
   })
   attached=true
 }
 const win=panel=new BrowserWindow({title:'n-chat · 语音通话',width:372,height:Math.min(610,screen.getPrimaryDisplay().workArea.height),
   alwaysOnTop:true,frame:false,show:false,resizable:false,maximizable:false,autoHideMenuBar:true,icon,
   backgroundColor:scheme==='light'?'#f5f6fb':'#101524',webPreferences:{session:voice,preload:path.join(__dirname,'call-preload.cjs'),
     nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,devTools:false,autoplayPolicy:'no-user-gesture-required'}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.on('closed',()=>{if(panel===win)panel=null})
 win.once('ready-to-show',()=>win.show())
 win.loadFile(file,{query:{base,role,scheme}}).catch(()=>win.close())
}
