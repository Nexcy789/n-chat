# 语音通话（voice-call）

`dsh-webchat` 的语音通话组件。角色在私聊里直接跟你说话——你说一句，她回一句，声音是本机 TTS。

它是**可选**的：dsh-webchat 加载它失败时只打一条 WARN，文字聊天照常。

## 它做什么

- 浏览器 / 桌面端通过 WebSocket 连 `hub.cjs`（`/api/voice-call`，默认挂在 webchat 的端口上）
- 你的麦克风音频在**客户端**做完回音消除后传上来，`hub.cjs` fork 一个 `listen.cjs` 子进程
- `listen.cjs` 用 sherpa-onnx 做 VAD + 语音识别（SenseVoice），把识别出的文字交给 `dsh-webchat` 走正常回复流程
- 回复经 Breeze TTS 合成音频回传，客户端播放
- `coordinator.cjs` 负责断句、估算播放边界（她说到哪一句了）

## 它依赖什么

```
voice-call/
├─ hub.cjs            WebSocket 服务 + 通话状态机
├─ coordinator.cjs    断句 / 播放边界
├─ listen.cjs         VAD + ASR（sherpa-onnx，独立子进程）
├─ package.json       依赖声明
├─ ui/                通话界面（call.html / call.js / call.css / speaker.js）
└─ models/            模型权重（不进仓库，见 models/README.md）
```

**Node 依赖**（`voice-call/` 下执行 `npm i`）：

| 包 | 版本 | 用途 |
|---|---|---|
| `sherpa-onnx-node` | 2.0.4 | VAD + 语音识别绑定 |
| `sherpa-onnx-win-x64` | 2.0.4 | Windows 二进制（其他平台换对应包） |
| `ws` | 8.22.0 | WebSocket 服务 |

**模型权重**：不进仓库，下载后放 `models/`。见 [`models/README.md`](models/README.md)。

## 注意

- `hub.cjs` 只接受内网来源（127.0.0.1 / 10.x / 192.168.x / 172.16-31.x / 100.64.x.x，也就是局域网和组网工具的网段）
- 角色 id 写死成 `role1` / `role2` / `role3`——和 `dsh-webchat` 的 `roles` 对不上时要改 `hub.cjs` 第 7 行的 `roles` 集合
- 通话需要 TTS 先就绪（Breeze，`dsh-voice` 的 `baseUrl` 指向的地方）。没装 TTS 时通话不可用，文字聊天不受影响
- 麦克风原始音频只在内存里过一遍，不落盘；识别出的文字进正常聊天记录
