'use strict'
// Isolated from the chat process. Never write microphone buffers or transcripts.
const ort=require('sherpa-onnx-node'),path=require('node:path')
const model=f=>path.join(__dirname,'models',f)
const recognizer=new ort.OfflineRecognizer({
 featConfig:{sampleRate:16000,featureDim:80},
 modelConfig:{senseVoice:{model:model('model.int8.onnx'),language:'auto',useInverseTextNormalization:1},
   tokens:model('tokens.txt'),numThreads:3,provider:'cpu',debug:0}
})
const vad=new ort.Vad({sileroVad:{model:model('silero_vad.onnx'),threshold:0.57,minSilenceDuration:0.90,minSpeechDuration:0.24,windowSize:512,maxSpeechDuration:17},sampleRate:16000,numThreads:1,provider:'cpu',debug:0},40)
let speaking=false,pending=new Float32Array(0),session=0
function send(event){if(process.connected)process.send({...event,session})}
function processBlock(chunk){
  vad.acceptWaveform(chunk)
  if(vad.isDetected()&&!speaking){speaking=true;send({type:'beginSpeech'})}
  while(!vad.isEmpty()){
    const speech=vad.front(false);vad.pop()
    speaking=false;send({type:'recognizing'})
    const stream=recognizer.createStream()
    stream.acceptWaveform({samples:speech.samples,sampleRate:16000})
    recognizer.decode(stream)
    const text=String(recognizer.getResult(stream).text||'').replace(/<\|[^|]*\|>/g,'').trim()
    send({type:'result',text:/[\p{L}\p{N}]/u.test(text)?text:''})
  }
}
process.on('message',m=>{
 try{
  if(m.reset){vad.reset();vad.clear();pending=new Float32Array(0);speaking=false;session=m.session;return}
  if(!Buffer.isBuffer(m.pcm)||m.session!==session)return
  const samples=new Float32Array(pending.length+m.pcm.length/2)
  samples.set(pending)
  for(let i=0;i<m.pcm.length;i+=2)samples[pending.length+i/2]=m.pcm.readInt16LE(i)/32768
  let i=0
  for(;i+512<=samples.length;i+=512)processBlock(samples.subarray(i,i+512))
  pending=samples.slice(i)
 }catch{send({type:'failed'})}
})
process.on('disconnect',()=>process.exit(0))
send({type:'ready'})
