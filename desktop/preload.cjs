const {contextBridge,ipcRenderer}=require('electron')
const invoke=name=>(...args)=>ipcRenderer.invoke('n:'+name,...args)
const on=name=>callback=>ipcRenderer.on(name,(_,value)=>callback(value))
contextBridge.exposeInMainWorld('nchat',{
 appearance:invoke('appearance'),backup:invoke('backup'),myFace:invoke('myFace'),
 page:invoke('page'),status:invoke('status'),inventory:invoke('inventory'),option:invoke('option'),operate:invoke('operate'),
 phone:invoke('phone'),onPhone:on('phone'),
 export:invoke('export'),folder:invoke('folder'),exit:invoke('exit'),onPage:on('page'),onState:on('state'),onChat:on('chat'),notice:on('notice')
})

