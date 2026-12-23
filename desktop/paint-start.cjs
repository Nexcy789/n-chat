// Keep the real browser handle. Never attach a shutdown action to an existing Edge.
const {spawn}=require('node:child_process')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
async function start(){
 const {DEFAULT_APP_EXE,BROWSER_PROFILE,WEB_UA,WEB_BASE,isCdpAlive}=await import(pathToFileURL(path.resolve('lib/bridge.mjs')))
 const port=Number(process.argv[2])
 if(await isCdpAlive(port))return process.exit(2)
 const browser=spawn(DEFAULT_APP_EXE,['--remote-debugging-port='+port,'--user-data-dir='+BROWSER_PROFILE,'--headless=new','--no-first-run','--no-default-browser-check','--disable-gpu','--window-size=1440,900','--force-device-scale-factor=1','--user-agent='+WEB_UA,'--lang=zh-CN',WEB_BASE+'/chat/'],{stdio:'ignore',windowsHide:true})
 browser.on('error',()=>process.exit(1));browser.on('exit',code=>process.exit(code||0))
 process.send({pid:browser.pid})
 process.on('message',async msg=>{
   if(msg!=='close'||browser.exitCode!==null)return
   try{
     const host='127.0.0.1:'+port
     const response=await fetch('http://'+host+'/json/version',{signal:AbortSignal.timeout(2000),redirect:'error'})
     const ws=new URL((await response.json()).webSocketDebuggerUrl)
     if(ws.protocol!=='ws:'||ws.host!==host||!ws.pathname.startsWith('/devtools/browser/'))return
     const socket=new WebSocket(ws)
     socket.onerror=()=>{}
     socket.onopen=()=>{if(browser.exitCode===null)socket.send(JSON.stringify({id:1,method:'Browser.close'}))}
     setTimeout(()=>socket.close(),3500).unref()
   }catch{}
 })
}
start().catch(()=>process.exit(1))

