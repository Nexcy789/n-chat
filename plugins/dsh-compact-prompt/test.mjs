import { apply, PROMPT, name } from './lib/index.js'

const handlers = []
const root = {
  effect: (fn) => fn(),
  on: (event, handler) => {
    handlers.push({ event, handler })
    return () => {}
  },
}

apply(root)

console.log('插件名:', name)
console.log('注册的事件:', handlers.map((h) => h.event).join(', '))

const OFFICIAL =
  'You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint...'

function run(options) {
  let passed = null
  const handler = handlers[0].handler
  const next = () => {
    passed = options
    return 'stream'
  }
  handler(options, next)
  return passed
}

const cases = [
  {
    label: '普通聊天请求（不该动）',
    options: {
      purpose: 'chat',
      messages: [{ role: 'user', content: [{ type: 'text', text: '今天吃什么' }] }],
    },
    expectTouched: false,
  },
  {
    label: '压缩请求 + 官方提示词（该换）',
    options: {
      purpose: 'compaction',
      messages: [
        { role: 'user', content: [{ type: 'text', text: '历史消息' }] },
        { role: 'assistant', content: [{ type: 'text', text: '回复' }] },
        { role: 'user', content: [{ type: 'text', text: OFFICIAL }] },
      ],
    },
    expectTouched: true,
  },
  {
    label: '压缩请求 + 已经是自定义提示词（不该重复换）',
    options: {
      purpose: 'compaction',
      messages: [
        { role: 'user', content: [{ type: 'text', text: '历史' }] },
        { role: 'user', content: [{ type: 'text', text: 'CUSTOM_PROMPT_SENTINEL' }] },
      ],
    },
    expectTouched: false,
    untouchedText: 'CUSTOM_PROMPT_SENTINEL',
  },
  {
    label: '空消息（不该崩）',
    options: { purpose: 'compaction', messages: [] },
    expectTouched: false,
  },
]

let pass = 0
for (const c of cases) {
  const before = c.options.messages.length
  const out = run(c.options)
  const last = out?.messages?.[out.messages.length - 1]
  const lastText = last?.content?.[0]?.text ?? ''
  const touched = lastText === PROMPT
  const ok = c.untouchedText
    ? lastText === c.untouchedText
    : touched === c.expectTouched
  console.log(`${ok ? '✓' : '✗'} ${c.label} → 替换=${touched}（期望 ${c.expectTouched}）`)
  if (ok) pass++
}

console.log(`\n${pass}/${cases.length} 通过`)
console.log('\n替换后的提示词开头：')
console.log(PROMPT.split('\n').slice(0, 3).join('\n'))
