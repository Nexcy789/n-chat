'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const root=path.resolve(__dirname,'..'), home=path.join(root,'data')
const yaml=require(path.join(root,'program/node_modules/yaml'))
const modules=path.join(home,'profiles/group/node_modules')
const plugin=name=>path.join(modules,name)
function config(name){
  const doc=yaml.parse(fs.readFileSync(path.join(plugin(name),'cordis.patch.yml'),'utf8'))
  const found=doc.flatMap(r=>r.insert||[]).find(r=>r.name===name)
  if(!found)throw Error('找不到插件设置 '+name)
  return found.config
}
const chat=config('dsh-webchat'),voice=config('dsh-voice'),paint=config('dsh-doubao-painter')
const local=path.join(process.env.LOCALAPPDATA||os.homedir(),'N-chat Desktop')
const runtime=path.join(root,'program/node_modules/@deepseek-ai/dsh')
const breeze='D:/BreezeTTS/breeze-tts-2-v0.1.7-windows-x64-vulkan'
const cfg={root,home,local,modules,node:'D:/DSH/node/node.exe',bin:path.join(runtime,'lib/bin.js'),version:require(path.join(runtime,'package.json')).version,
  core:{name:'聊天核心',port:Number(chat.port),admin:3090},
  voice:{name:'语音合成',port:Number(new URL(voice.baseUrl).port),exe:path.join(breeze,'breeze-server.exe'),model:'D:/BreezeTTS/breeze-tts-2-q8_0.gguf',voices:path.join(breeze,'voices')},
  paint:{name:'绘图浏览器',port:Number(paint.cdpPort),exe:paint.appExe,dir:fs.realpathSync(plugin('dsh-doubao-painter'))}}
for (const id of ['core','voice','paint']) if(!Number.isInteger(cfg[id].port)||cfg[id].port<1||cfg[id].port>65535) throw Error('服务端口无效')
module.exports=cfg

