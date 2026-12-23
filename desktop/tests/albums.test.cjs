const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),os=require('node:os'),net=require('node:net'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {pathToFileURL}=require('node:url'),{execFileSync}=require('node:child_process')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nchat-album-')),root=path.resolve(process.argv[2]||'plugins/dsh-webchat')
const part=(js,a,b)=>{const begin=js.indexOf(a),end=js.indexOf(b,begin);assert(begin!==-1&&end!==-1);return js.slice(begin,end)}
const findPort=()=>new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{let p=s.address().port;s.close(()=>resolve(p))})})
;(async()=>{
 const mod=file=>import(pathToFileURL(path.join(root,'lib',file)))
 const {startServer}=await mod('server.mjs'),{createStore}=await mod('store.mjs')
 const js=fs.readFileSync(path.join(root,'lib/index.js'),'utf8')
 const store=createStore(dir);store.load()
 const cfg=require(path.resolve('program/node_modules/yaml')).parse(fs.readFileSync('plugins/dsh-webchat/cordis.patch.yml','utf8'))[0].insert[0].config
 const files=['desktop/brand.png','desktop/tray.png','android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png']
 const sha=file=>'sha256:'+crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
 let received
 const ctx={...fs,...crypto,execFileSync,join:path.join,process:{env:{DSH_HOME:dir}},store,uploadDir:dir,config:{nativeImage:true,ffprobePath:cfg.ffprobePath,roles:[{id:'a',name:'A'}]},rolesById:new Map(),ensureAgent:async()=>({id:'a',followup(x){received=x}}),writeLog(){},clockNow:()=>'',moodBlock:()=>'',pendingTurns:new Map(),lastActive:null,dmGroupTailAt:new Map(),Buffer}
 const speak=vm.runInNewContext(part(js,'function timeTag','function nameOfRole')+part(js,'function makeUserMessage','function textOfContent')+part(js,'async function speak','  /* ── 表情包')+';speak',ctx)
 const names=Array.from({length:9},(_,i)=>'img-test'+i+'.png')
 names.forEach((name,i)=>fs.copyFileSync(files[i%3],path.join(dir,name)))
 const port=await findPort(),origin='http://127.0.0.1:'+port
 const host=startServer({host:'127.0.0.1',port,webRoot:dir,uploadDir:dir,log(){},live:store.live,slim:()=>({ok:true,rev:store.revOf(),delivered:{group:store.deliveredOf('group')}}),convList:['group'],onUserMessage(conv,text,image,replyTo,images){const r=store.append({conv,text,image,images,replyTo,from:'user'});return {ok:r.persisted}}})
 try{
  const post=(body,route='send-images')=>fetch(origin+'/api/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({conv:'group',...body})}).then(r=>r.json())
  assert.equal((await (await fetch(origin+'/api/health')).json()).multiImageLimit,9)
  assert.equal((await post({image:names[0]},'send')).ok,true)
  assert.equal((await post({text:'a caption',images:names,replyTo:1})).ok,true)
  for(const images of [[],[...names,names[0]],['img-absent.png'],[null]])assert.equal((await post({images})).ok,false)
  assert.equal(store.count,2)
  const second=store.byConv('group')[1]
  assert.equal(second.replyTo,1);assert.equal(second.image,names[0]);assert.deepEqual(second.images,names)
  assert(await speak('group','a','normal'))
  const images=received.content.filter(c=>c.type==='image')
  assert.equal(images.length,9)
  for(let i=0;i<9;i++)assert.equal(images[i].attachment.attachmentId,sha(files[i%3]))
  const again=createStore(dir);again.load();assert.deepEqual(again.byConv('group')[1].images,names)
  assert(again.recall(2));assert.equal(again.byConv('group')[1].recalled,true)
  const get=url=>fetch(origin+url,{signal:AbortSignal.timeout(2500)}).then(r=>r.json())
  const start=await get('/api/state?slim=1')
  const watch=q=>get('/api/updates?rev='+q.rev+'&cursor='+encodeURIComponent(q.liveCursor))
  const changes=watch(start)
  await new Promise(done=>setTimeout(done,100))
  store.append({conv:'group',text:'hidden',secret:true,to:'b',from:'a'})
  const shown=store.append({conv:'group',text:'public',from:'a'}).msg
  const delta=await changes
  assert.deepEqual(delta.patch.group,[shown])
  assert.equal(delta.reset,false);assert.equal(delta.since,start.rev)
  store.setAudio(shown.id,'audio.ogg')
  const sound=await watch(delta);assert.equal(sound.patch.group[0].audio,'audio.ogg')
  assert.equal(sound.delivered.group,2)
  store.setDelivered('group',shown.seq)
  const delivered=await watch(sound);assert.deepEqual(delivered.patch,{})
  assert.equal(delivered.delivered.group,shown.seq)
  assert(store.recall(2));const recalled=await watch(delivered);assert(recalled.patch.group[0].recalled)
  const reset=await watch({...recalled,liveCursor:'old.0'});assert(reset.reset);assert.equal(reset.patch,null)
  console.log('PASS · live updates, private filtering, audio, delivery, recall, restart')
  console.log('PASS · single + 9 image HTTP, whole message, ordered DSH blocks, invalid requests, quote, reload and recall')
 }finally{host.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
