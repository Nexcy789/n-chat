'use strict'
const names = {role1:'角色一',role2:'角色二',role3:'角色三'}
const rate=24000
function split(text){
  const result=[]
  for(const line of text.split(/\r?\n/)){
    const pieces=line.match(/[^。！？!?；;…]+(?:[。！？!?；;…]+[”’」』）)]*)?|[。！？!?；;…]+/gu)||[]
    for(let s of pieces){
      s=s.trim()
      while(s.length>56){
        const cut=Math.max(s.lastIndexOf('，',53),s.lastIndexOf(',',53),s.lastIndexOf('、',53))
        const end=cut>=12?cut+1:Array.from(s).slice(0,48).join('').length
        result.push(s.slice(0,end));s=s.slice(end).trim()
      }
      if(s&&/[\p{L}\p{N}]/u.test(s))result.push(s)
    }
  }
  return result
}
function boundary(parts,count,partial){
  count=Math.max(0,Math.min(parts.length,count))
  return {done:parts.slice(0,count).join(''),mid:partial?parts[count]||'':'',rest:parts.slice(count+(partial?1:0)).join(''),resume:parts.slice(count).join('')}
}
function describe(b){
  return ['已播完　'+(b.done||'无'),'打断时在播　'+(b.mid||'无'),'尚未播放　'+(b.rest||'无')].join('\n')
}
function tone(){
  const samples=rate*.2,buf=Buffer.alloc(samples*2)
  for(let i=0;i<samples;i++)buf.writeInt16LE(Math.round(Math.sin(2*Math.PI*660*i/rate)*3100*Math.sin(Math.PI*i/samples)**2),i*2)
  return buf
}
module.exports={names,split,boundary,describe,tone,rate}
