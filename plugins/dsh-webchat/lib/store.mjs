/**
 * 消息流水 + 游标 + 会话映射。
 *
 * 设计上只有一个真相：一条按 seq 递增的群/私聊消息流（chat.jsonl）。
 * 每个"角色 × 会话"记一个游标，表示它读到第几条了。
 * 谁被选中发言，就把游标之后的消息补给它 —— 不重复喂，也不失忆。
 *
 * 用 JSONL 而不是 SQLite：现在量级小（一天几百条），追加写最省事，
 * 出问题能直接打开看。真到几十万条再换。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeFileAtomic } from './fsx.mjs'

const CHAT_FILE = 'chat.jsonl'
const STATE_FILE = 'state.json'
const AUDIO_FILE = 'audio-map.json'

export function createStore(dataDir) {
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })

  const chatPath = join(dataDir, CHAT_FILE)
  const statePath = join(dataDir, STATE_FILE)

  /** @type {Array<{seq:number, id:string, conv:string, from:string, text:string, at:number}>} */
  let messages = []
  let nextSeq = 1

  /** @type {{whisperReads: Record<string, boolean>, cursors: Record<string, number>, sessions: Record<string, string>, lock: Record<string, string>, readAt: Record<string, number>, delivered: Record<string, number>}} */
  let state = { whisperReads: {}, cursors: {}, sessions: {}, lock: {}, readAt: {}, delivered: {} }
  /** msgId → 音频文件名。语音是异步生成的，生成完补在这里，前端合并着读 */
  let audioMap = {}
  /**
   * 消息流改了几版。只要有人追加、撤回、配上语音，就 +1。
   *
   * 前端每 1.6 秒拿它问一句「变了没」：没变就不拉全量（一次一百多 KB），
   * 变了才拉。没有这个号，前端只能一直拉全量，手机一小时能吃掉两百多兆。
   */
  let rev = 0
  // Keep recent edits in memory, keyed by stream revision. No second copy on disk.
  const epoch = randomUUID()
  const edits = [], listeners = new Set()
  let signal = 0, notifyTimer = null
  function wake() {
    signal++
    if(!listeners.size || notifyTimer)return
    notifyTimer=setTimeout(()=>{
      notifyTimer=null
      for(const fn of [...listeners])fn()
    },24)
    notifyTimer.unref?.()
  }
  function changed(msg) {
    rev++
    edits.push({rev,msg})
    if(edits.length>256)edits.shift()
    wake()
  }
  const live = {
    cursor(){return epoch+'.'+signal},
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    changes(cursor,after,allowed){
      if(!cursor.startsWith(epoch+'.') || !Number.isSafeInteger(after) || after<0 || after>rev || rev-after>edits.length)return null
      const touched=new Map()
      for(const edit of edits){
        if(edit.rev<=after)continue
        const m=edit.msg
        if(!m || m.secret || !allowed.includes(m.conv))continue
        touched.set(m.seq,m)
      }
      const batch=Object.create(null)
      for(const m of touched.values()){
        const out=batch[m.conv] ||= []
        out.push(audioMap[m.id]?{...m,audio:audioMap[m.id]}:{...m})
      }
      return batch
    }
  }

  function load() {
    messages = []
    if (existsSync(chatPath)) {
      const raw = readFileSync(chatPath, 'utf8')
      for (const line of raw.split('\n')) {
        const s = line.trim()
        if (s === '') continue
        try {
          const m = JSON.parse(s)
          if (typeof m?.seq === 'number' && typeof m?.conv === 'string') messages.push(m)
        } catch {
          /* 坏行跳过：宁可少一条，也别因为一行坏了整个历史打不开 */
        }
      }
    }
    nextSeq = messages.length > 0 ? messages[messages.length - 1].seq + 1 : 1

    if (existsSync(join(dataDir, AUDIO_FILE))) {
      try {
        const raw = JSON.parse(readFileSync(join(dataDir, AUDIO_FILE), 'utf8'))
        audioMap = raw && typeof raw === 'object' ? raw : {}
      } catch {
        audioMap = {}
      }
    }

    if (existsSync(statePath)) {
      try {
        const raw = JSON.parse(readFileSync(statePath, 'utf8'))
        state = {
          callEnds: raw?.callEnds || {},
          voiceModes: raw?.voiceModes || {},
          whisperReads: raw?.whisperReads && typeof raw.whisperReads === 'object' ? raw.whisperReads : {},
          cursors: raw?.cursors && typeof raw.cursors === 'object' ? raw.cursors : {},
          sessions: raw?.sessions && typeof raw.sessions === 'object' ? raw.sessions : {},
          lock: raw?.lock && typeof raw.lock === 'object' ? raw.lock : {},
          readAt: raw?.readAt && typeof raw.readAt === 'object' ? raw.readAt : {},
          delivered: raw?.delivered && typeof raw.delivered === 'object' ? raw.delivered : {},
        }
      } catch {
        /* 读坏了就当空的，不挡启动 */
      }
    }
    // 进程重启了，文件里残留的锁没有主人 —— 全清掉。
    // 不清的话，上次崩溃时没释放的会话会一直显示"正在输入"，消息再也发不进去。
    state.lock = {}

    const lastSeqNow = messages.length > 0 ? messages[messages.length - 1].seq : 0

    // 聊天记录被清空或重建过时，游标会停在比现有最大 seq 还大的位置。
    // 那样 unseen() 永远是空，三个角色从此一句话都不说，还不报错。
    // 所以只要游标越过线了，就整体归零，让她们从头补。
    const maxCursor = Object.values(state.cursors).reduce((a, b) => (Number(b) > Number(a) ? b : a), 0)
    if (Number(maxCursor) > lastSeqNow) {
      console.warn(`[webchat] 游标 ${maxCursor} 超过现有最大 seq ${lastSeqNow}，聊天记录应该是被重置过，游标全部归零`)
      state.cursors = {}
      state.whisperReads = {}
    }

    state.callEnds ||= {}
    state.voiceModes ||= {}
    // On a crash there is no hangup receipt. Bound the duration by the last known message.
    for(let i=messages.length-1;i>=0;i--){
      const m=messages[i]
      if(!m.callId)continue
      if(!state.callEnds[m.callId])state.callEnds[m.callId]=m.at
      m.callEnd=state.callEnds[m.callId]
    }
    // 老版本没有 delivered 这个概念：把历史当成已送达，
    // 不然升级后每条老消息都会挂着"发送中"
    if (Object.keys(state.delivered).length === 0) {
      for (const m of messages) {
        if (!state.delivered[m.conv] || m.seq > state.delivered[m.conv]) state.delivered[m.conv] = m.seq
      }
    }

    saveState()
    return messages.length
  }

  function saveState() {
    wake()
    // 原子写：游标一天要重写上千次，撞上断电就是半截 JSON，读回来当空文件 → 全部失忆
    writeFileAtomic(statePath, `${JSON.stringify(state, null, 2)}\n`)
  }

  function append({ conv, from, text, call, at = Date.now(), image = '', images = [], replyTo = 0, secret = false, to = '' }) {
    // text 可能是 undefined（调用方少传一个参数）。JSON.stringify 会把 undefined
    // 的字段整个丢掉，读回来就是 undefined，前端一 .slice 就崩 —— 这里兜住。
    const body = typeof text === 'string' ? text : ''
    const msg = { seq: nextSeq, id: randomUUID(), conv, from, text: body, at }
    // Keep image for old clients. One album has one seq, one reply and one recall.
    if (call?.callId && conv.startsWith('dm:')) {
      msg.callId=call.callId;msg.callStart=call.callStart
      if(state.callEnds?.[call.callId])msg.callEnd=state.callEnds[call.callId]
    }
    if (images.length > 1) msg.images = images.slice()
    if (images[0] || image) msg.image = images[0] || image
    if (replyTo) msg.replyTo = Number(replyTo)
    // 2026-12-06：角色之间的悄悄话。落库保留（后台能查），但前端和协调器都看不到。
    // to 是收信人的 roleId；只有她自己的 unseen 会带上这条。
    if (secret) msg.secret = true
    if (secret && to) msg.to = to
    try {
      appendFileSync(chatPath, `${JSON.stringify(msg)}\n`, 'utf8')
    } catch (err) {
      console.error('[webchat] 消息写入失败', err)
      return { msg: null, persisted: false, error: err instanceof Error ? err.message : String(err) }
    }
    nextSeq++
    messages.push(msg)
    changed(msg)
    return { msg, persisted: true, error: null }
  }

  /** 某个会话里的全部消息，按 seq 升序。带上音频文件名（有的话）。
   * 悄悄话不在这里返回 —— 前端、协调器、归档都不该看到它们。 */
  function byConv(conv, limit = 500) {
    const out = messages.filter((m) => m.conv === conv && !m.secret)
    const sliced = out.length > limit ? out.slice(out.length - limit) : out
    return sliced.map((m) => (audioMap[m.id] ? { ...m, audio: audioMap[m.id] } : m))
  }

  /** 撤回一条：正文清空、留个标记，历史不改行号。 */
  function recall(seq) {
    const m = messages.find((x) => x.seq === Number(seq))
    if (!m) return false
    if (m.from !== 'user') return false // 只能撤自己发的
    m.text = ''
    m.recalled = true
    changed(m)
    // 整个文件重写一遍（量不大，一天几百条）。
    // 必须原子：写一半断电就是这个群的全部历史没了。
    const body = messages.map((x) => JSON.stringify(x)).join('\n') + '\n'
    return writeFileAtomic(chatPath, body)
  }

  /** 语音生成好了，挂到消息上。 */
  function setAudio(msgId, fileName) {
    if (!msgId || !fileName) return
    audioMap[msgId] = fileName
    changed(messages.find(m=>m.id===msgId))
    writeFileAtomic(join(dataDir, AUDIO_FILE), `${JSON.stringify(audioMap, null, 2)}\n`)
  }

  /** 某个角色在某个会话里还没看过的消息。
   * 悄悄话只有收信人能看到；说的人和第三人都当它不存在。 */
  function unseen(roleId, conv) {
    const key = `${conv}:${roleId}`
    const cursor = state.cursors[key] ?? 0
    return messages.filter(
      (m) => m.conv === conv && m.seq > cursor && m.from !== roleId &&
        (!m.secret || (m.to === roleId && !state.whisperReads[m.seq])),
    )
  }

  // 单条悄悄话允许越过尚未投递的公开消息，不能移动普通游标。
  function markWhisperRead(seq) {
    state.whisperReads[seq] = true
    saveState()
  }

  function quotedMessage(m) {
    if (!m.replyTo || m.replyTo >= m.seq) return null
    return messages.findLast(x => x.seq === m.replyTo && x.conv === m.conv && !x.secret && !x.recalled)
  }

  function setCursor(roleId, conv, seq) {
    if (Object.keys(state.whisperReads).length) for (const m of messages) {
      if (m.secret && m.conv === conv && m.to === roleId && m.seq <= seq) delete state.whisperReads[m.seq]
    }
    state.cursors[`${conv}:${roleId}`] = seq
    saveState()
  }

  function cursorOf(roleId, conv) {
    return Number(state.cursors[`${conv}:${roleId}`] ?? 0)
  }

  /** 某个会话「已经送到模型手里」的最大 seq。前端拿它显示已发送 / 发送中。 */
  function setDelivered(conv, seq) {
    const cur = Number(state.delivered[conv] || 0)
    if (Number(seq) <= cur) return
    state.delivered[conv] = Number(seq)
    saveState()
  }

  function deliveredOf(conv) {
    return Number(state.delivered[conv] || 0)
  }

  /** 角色读过但没说话时，也要把游标推上去，否则下次会重复看到。 */
  function maxSeq(conv) {
    let max = 0
    for (const m of messages) if (m.conv === conv && m.seq > max) max = m.seq
    return max
  }

  function getSession(roleId, conv) {
    return state.sessions[`${conv}:${roleId}`] ?? ''
  }

  function setSession(roleId, conv, sessionId) {
    if (sessionId === '') delete state.sessions[`${conv}:${roleId}`]
    else state.sessions[`${conv}:${roleId}`] = sessionId
    saveState()
  }

  /** 会话级发言锁：同一个会话同一时刻只允许一个角色在生成。
   *  返回一个令牌，释放时要带回来 —— 上一轮遗留的超时定时器
   *  如果不带令牌，就会把这一轮刚挂上的锁一起摘掉。 */
  function acquire(conv) {
    if (state.lock[conv]) return ''
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    state.lock[conv] = token
    saveState()
    return token
  }

  /** 只解自己挂的那把。令牌对不上就当没这回事。 */
  function release(conv, token) {
    const held = state.lock[conv]
    if (!held) return false
    if (token && held !== token && held !== true) return false
    delete state.lock[conv]
    saveState()
    return true
  }

  function isLocked(conv) {
    return Boolean(state.lock[conv])
  }

  return {
    load,
    append,
    byConv,
    unseen,
    setCursor,
    cursorOf,
    markWhisperRead,
    quotedMessage,
    setDelivered,
    deliveredOf,
    maxSeq,
    getSession,
    setSession,
    acquire,
    release,
    setAudio,
    recall,
    /** 她说到第几条了。只用来判断"她开过口"，不再当已读用 */
    setRead(conv, seq) {
      const cur = Number(state.readAt[conv] || 0)
      if (Number(seq) <= cur) return
      state.readAt[conv] = Number(seq)
      saveState()
    },
    readAt(conv) {
      return Number(state.readAt[conv] || 0)
    },
    isLocked,
    /** 消息流的版本号。前端靠它判断要不要拉全量。 */
    live,
    finishCall(id,end){
      const series=messages.filter(m=>m.callId===id)
      if(!series.length)return
      state.callEnds[id]=end
      for(const m of series){m.callEnd=end;changed(m)}
      saveState()
    },
    voiceMode(conv){return state.voiceModes?.[conv]||''},
    markMode(conv,id){if(id)state.voiceModes[conv]=id;else delete state.voiceModes[conv]},
    revOf() {
      return rev
    },
    referencesImage(name) {
      return messages.some(m => m.image === name || m.images?.includes(name))
    },
    get count() {
      return messages.length
    },
  }
}
