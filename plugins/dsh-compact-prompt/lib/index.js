/**
 * dsh-compact-prompt
 *
 * DSH 的压缩摘要是写死的英文编程提示词（八段：Primary Request / Files and Code /
 * Errors and Fixes / Next Step …），聊到触发压缩时会把日常对话改写成项目交接周报。
 * 这个插件只做一件事：把那条摘要指令换成中文的角色向模板。
 *
 * 做法：拦 `llm/stream` 这个 waterfall。DSH 在发摘要请求时会给 options 打
 * `purpose: 'compaction'`，靠这个标记认出来，把最后一条 user 消息整条替换掉。
 *
 * 为什么整条替换而不是改 text 字段：`summarizeWithLlm` 里最后那条消息是
 * `deepFreeze()` 过的，改内部字段会静默失败（严格模式下直接抛错），
 * 只能换掉整个 messages 数组。options 本身是普通对象，可以赋值。
 */

export const name = 'dsh-compact-prompt'

/** 官方提示词的开头，用来确认「这确实是 DSH 那条压缩指令」而不是别的 user 消息 */
const OFFICIAL_MARK = 'compaction engine for this AI coding assistant'

export const PROMPT = `把上面这段对话整理成一份摘要，供之后的聊天接着用。用中文写，语气跟对话里一致。

要保留的：
- 聊到哪儿了、最近发生了什么、有没有没说完的事
- 谁说过什么、什么态度。原话能留就留，别改写成总结句
- 几个人各自的语气、习惯、彼此之间的称呼、关系有没有变
- 约定、承诺、他明确要求过或纠正过的事

写法：
- 按人分段，不按「话题 / 概念 / 文件 / 下一步」分类
- 用叙述，不要条目列表，不要表格
- 梗、外号、口头禅原样留着，不要解释它们的来历
- 不编造没发生的事，不把一时的情绪写成固定性格
- 如果上面已经有 <summary> 块，把旧的内容并进来，不要摘要套摘要
- 涉及具体时间、地点、数字的，照抄，别模糊成「之前」「有一天」

只输出摘要本身。不要继续对话，不要调用工具，不要解释你在做什么。`

/**
 * @param {import('@deepseek-ai/cordis').Context} root
 */
export function apply(root) {
  root.effect(() => {
    const off = root.on('llm/stream', (options, next) => {
      try {
        if (!options || options.purpose !== 'compaction') return next()
        const msgs = options.messages
        if (!Array.isArray(msgs) || msgs.length === 0) return next()

        const last = msgs[msgs.length - 1]
        if (!last || last.role !== 'user') return next()

        const blocks = Array.isArray(last.content) ? last.content : []
        const hit = blocks.some(
          (b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.includes(OFFICIAL_MARK),
        )
        if (!hit) return next()

        // 整条替换：旧的那条被 deepFreeze 过，字段改不动
        options.messages = [
          ...msgs.slice(0, -1),
          { role: 'user', content: [{ type: 'text', text: PROMPT }] },
        ]
      } catch {
        /* 认错请求就不拦，保持原样 */
      }
      return next()
    })
    return off
  })
}
