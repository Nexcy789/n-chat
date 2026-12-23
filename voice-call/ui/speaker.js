'use strict'
class Speaker{
 constructor(send,clock){this.send=send;this.clock=clock;this.ctx=null;this.job=null;this.level=0}
 async unlock(){
   if(!this.ctx||this.ctx.state==='closed'){
     this.ctx=new AudioContext({latencyHint:'interactive'})
     this.meter=this.ctx.createAnalyser()
     this.meter.fftSize=256
     this.meter.connect(this.ctx.destination)
     this.samples=new Uint8Array(128)
   }
   await this.ctx.resume()
   if(this.ctx.state!=='running')throw Error('请点一下启用声音')
   this.send({op:'ready'})
 }
 getLevel(){
   if(!this.job||!this.meter)return 0
   this.meter.getByteTimeDomainData(this.samples)
   let v=0
   for(const b of this.samples)v=Math.max(v,Math.abs(b-128))
   return Math.min(1,v/57)
 }
 begin(m){
   this.stop(false)
   if(this.ctx?.state!=='running'){this.send({op:'audioError',id:m.id});return}
   this.job={...m,list:Array.from({length:m.parts},()=>({start:null,end:null,complete:false,announced:false})),queue:[],queued:0,next:0,started:false,gaps:0,playing:new Set(),count:0,mid:false}
   this.job.timer=setInterval(()=>this.tick(),12)
 }
 pcm(data){
   const a=this.job
   if(!a||data.byteLength<=8)return
   const h=new DataView(data)
   if(h.getUint32(0,true)!==a.id)return
   const i=h.getUint32(4,true),raw=new Int16Array(data,8)
   if(!a.received)a.received=this.clock()
   const buf=this.ctx.createBuffer(1,raw.length,a.rate),floats=buf.getChannelData(0)
   for(let j=0;j<raw.length;j++)floats[j]=raw[j]/32768
   a.queue.push({buf,i});a.queued+=buf.duration
   if(a.started||a.queued*1000>=a.buffer)this.flush()
 }
 flush(){
   const a=this.job,ctx=this.ctx
   if(!a||!a.queue.length)return
   for(const {buf,i} of a.queue){
     const s=ctx.createBufferSource()
     s.buffer=buf;s.connect(this.meter)
     if(!a.started||a.next<ctx.currentTime){
       if(a.started&&a.next<ctx.currentTime-.012)a.gaps++
       a.next=ctx.currentTime+.018
     }
     if(a.list[i].start===null)a.list[i].start=a.next
     a.started=true
     a.playing.add(s)
     s.onended=()=>{a.playing.delete(s);s.disconnect()}
     s.start(a.next);a.next+=buf.duration;a.list[i].end=a.next
   }
   a.queue=[];a.queued=0
 }
 endPart(m){
   if(this.job?.id!==m.id)return
   this.flush();this.job.list[m.i].complete=true
 }
 position(){
   const ctx=this.ctx
   const pos=ctx.getOutputTimestamp?.()
   const age=pos?performance.now()-pos.performanceTime:Infinity
   if(pos&&pos.contextTime>0&&age>=0&&age<130)return Math.min(ctx.currentTime,pos.contextTime+age/1000)
   return ctx.currentTime-(ctx.outputLatency||ctx.baseLatency||0)
 }
 tick(){
   const a=this.job
   if(!a||!a.started)return
   const head=this.position()
   while(a.count<a.parts){
     const part=a.list[a.count]
     if(part.start===null||head<part.start)return
     if(!part.announced){
       a.mid=true;part.announced=true
       const when=this.clock()-Math.max(0,head-part.start)*1000
       this.send({op:'playing',id:a.id,tap:a.tap==null?null:performance.timeOrigin+performance.now()-a.tap-Math.max(0,head-part.start)*1000,count:a.count,mid:true,received:a.received,when,buffer:Math.max(0,when-a.received)})
     }
     if(!part.complete||part.end===null||head<part.end)return
     a.count++;a.mid=false
     this.send({op:'part',id:a.id,count:a.count,mid:false})
   }
   clearInterval(a.timer);this.job=null
   this.send({op:'done',id:a.id,count:a.count,mid:false,gaps:a.gaps})
 }
 stop(notify=true){
   if(!this.job)return
   this.tick()
   const a=this.job
   if(!a)return
   clearInterval(a.timer);this.job=null
   for(const s of a.playing){try{s.stop();s.disconnect()}catch{}}
   if(notify)this.send({op:'stopped',id:a.id,count:a.count,mid:a.mid})
 }
}
