const test=require('node:test'), assert=require('node:assert/strict')
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),https=require('node:https')
const {Companion,summary}=require('../companion.cjs')
const {execFileSync}=require('node:child_process')
const wait=ms=>new Promise(done=>setTimeout(done,ms))
test('Console never forwards process identifiers, paths, endpoints or raw logs',()=>{
 const sample=summary({rows:[{id:'paint',status:'up',owned:false,pid:987654,port:9225,exe:'sample-private'},{id:'core',status:'up',owned:true},{id:'unknown'}],
   events:[{id:'paint',message:'sample-private',level:'error'}]}, {control:true})
 assert.equal(sample.rows.length,2)
 assert.deepEqual(sample.rows.map(r=>r.ops),[[],[]])
 assert.doesNotMatch(JSON.stringify(sample),/sample-private|987654|9225|port|pid|exe/)
})
test('Local TLS pairing, explicit roles, target restrictions, tickets and revocation',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nchat-qa-phone-'))
 const storage={isEncryptionAvailable:()=>true,encryptString:x=>Buffer.from(x),decryptString:b=>b.toString()}
 let count=0,voice='off',external=true
 const manager=async(op,id,action)=>{
  if(op==='act'){
   assert.equal(id,'voice');count++
   await wait(110);voice=action==='stop'?'off':'up'
  }
  return {at:Date.now(),rows:[
    {id:'core',status:'up',owned:true},{id:'voice',status:voice,owned:voice==='up'},{id:'paint',status:'up',owned:!external,pid:300}]}
 }
 const ip='127.0.0.1',config={dir,storage,manager,interfaces:()=>[{address:ip}],port:0}
 const c=new Companion(config)
 t.after(()=>c.close())
 assert.equal(c.status().running,false)
 assert.equal((await c.change('on','0.0.0.0')).ok,false)
 assert.equal((await c.change('on',ip)).ok,true)
 // Use the public test certificate as an explicit CA. Do not bypass TLS validation.
 const pfx=Buffer.from(c.db.identity.pfx,'base64')
 const pem=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
   "$raw=[Console]::In.ReadToEnd();$x=[Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String($raw),'',[Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet);[Console]::Write([Convert]::ToBase64String($x.RawData))"
 ],{input:pfx.toString('base64'),windowsHide:true}).toString()
 const ca=new crypto.X509Certificate(Buffer.from(pem,'base64')).toString()
 const token=crypto.randomBytes(32).toString('hex'),other=crypto.randomBytes(32).toString('hex')
 const send=(method,body={},key=token)=>new Promise((ok,bad)=>{
  const payload=Buffer.from(JSON.stringify(body))
  const req=https.request({hostname:ip,servername:'nchat-console.local',port:c.port,method:'POST',ca,agent:false,path:'/v1/'+method,
   headers:{'content-type':'application/json','content-length':payload.length,authorization:'Bearer '+key}
  },res=>{let buf='';res.on('data',s=>buf+=s);res.on('end',()=>ok({code:res.statusCode,data:JSON.parse(buf)}))})
  req.on('error',bad);req.end(payload)
 })
 assert.equal((await send('pair')).code,403)
 await c.change('invite')
 const p=await send('pair',{name:'QA phone'})
 assert.equal(p.code,202);assert.equal(p.data.number,c.status().pending.number)
 assert.equal((await send('pair',{},other)).code,409)
 const obsolete=c.pending.id;c.deadline=Date.now()-50
 assert.equal((await c.change('approve',obsolete)).ok,false)
 await c.change('invite');await send('pair')
 const id=c.pending.id;assert((await c.change('approve',id)).ok)
 const read=await send('status')
 assert.equal(read.code,200);assert.equal(read.data.control,false)
 const action={id:'voice',op:'start',ticket:crypto.randomBytes(12).toString('hex')}
 assert.equal((await send('action',action)).code,403)
 await c.change('grant',id)
 assert.equal((await send('action',{...action,id:'core',op:'stop'})).code,403)
 assert.equal((await send('action',{...action,unexpected:1})).code,403)
 assert.equal((await send('action',{...action,id:'paint',op:'stop'})).code,202)
 await wait(40)
 assert.equal((await send('result',{ticket:action.ticket})).data.progress,'failed')
 assert.equal(count,0)
 action.ticket=crypto.randomBytes(12).toString('hex')
 const replies=await Promise.all([send('action',action),send('action',action)])
 assert.deepEqual(replies.map(x=>x.code).sort(),[200,202])
 await wait(200)
 assert.equal((await send('result',{ticket:action.ticket})).data.progress,'ok')
 assert.equal(count,1)
 assert.equal((await send('status')).data.rows[1].status,'up')
 await c.change('readonly',id)
 assert.equal((await send('action',action)).code,403)
 await c.change('revoke',id)
 assert.equal((await send('status')).code,403)
 assert.equal((await send('status',{},other)).code,403)
 await c.change('off')
 assert.equal(c.status().running,false)
 assert.equal(fs.readFileSync(c.auditFile,'utf8').includes(token),false)
 assert.equal(fs.readFileSync(c.file,'utf8').includes(token),false)
 const next=new Companion(config);await next.resume();assert.equal(next.status().running,false)
 assert.deepEqual(next.status().devices,[])
})

