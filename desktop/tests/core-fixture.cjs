// No chat code, profiles or network calls. Rehearse the DSH shutdown contract.
const http=require('node:http')
const fs=require('node:fs')
const admin=Number(process.argv[process.argv.indexOf('--port')+1])
const web=Number(fs.readFileSync('port.txt','utf8'))
const listen=(port,run)=>http.createServer(run).listen(port,'127.0.0.1')
const a=listen(admin,(_,res)=>{res.writeHead(401);res.end()})
const b=listen(web,(_,res)=>res.end(JSON.stringify({ok:true,at:Date.now()})))
process.on('SIGTERM',()=>{a.close();b.close();fs.appendFileSync('shutdown.txt','done\n');process.exit(0)})

