const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('VoicePanel',{
 compact:small=>ipcRenderer.send('voice-panel',small?'compact':'full'),
 hangup:()=>ipcRenderer.send('voice-panel','end')
})
