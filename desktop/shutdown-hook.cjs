// Loaded only in a child launched by this service manager. DSH disposes the
// running profile via its own SIGTERM listener. Windows process.kill would abort it.
if (process.send) {
  let closing=false
  process.on('message', message=>{
    if(message!=='stop'||closing||process.listenerCount('SIGTERM')===0)return
    closing=true
    process.emit('SIGTERM','SIGTERM')
  })
}

