# desktop/ — N-chat 桌面端

一个 Electron 壳，把聊天、服务管理、语音通话、手机控制台装进一个托盘程序。
功能和使用方法看 [使用说明.md](使用说明.md)（原作者写的，很详细）。

## 跑起来

需要 Electron 45.x。仓库存的是源码，**不带 Electron 运行时**（那个 350 多 MB）。

```bash
npx electron@45.8.2 desktop
```

或者跟你原来的布局一样：把 Electron 运行时放在 `desktop/runtime/`，
让 `runtime/resources/app/index.cjs` 里写 `require('../../../main.cjs')`，
`package.json` 的 `main` 指向 `index.cjs`，然后双击 `runtime` 里的 exe。

## 它管什么

| 部分 | 文件 | 说明 |
|---|---|---|
| 主进程 | `main.cjs` | 窗口、托盘、五个页面的切换 |
| 服务管理 | `manager.cjs` | 启停聊天核心、TTS、画图浏览器 |
| 手机控制台 | `companion.cjs` + `phone.js` | 4243 端口，HTTPS，手机扫码配对 |
| 通话窗 | `call-window.cjs` | 语音通话的小窗 |
| 界面 | `index.html` + `desktop.js` + `*.css` | 聊天、服务、扩展、记录、设置 |
| 桥 | `bridge.cjs` | 跟 dsh-webchat 的 HTTP 接口打交道 |

## 会话之外

- `tests/`：作者写的测试脚本
- `vendor/qr/`：附带的二维码库（带 LICENSE）
- `console-cert.ps1`：控制台 HTTPS 的自签证书脚本（Windows）
- `inspect.ps1`、`paint-start.cjs`、`call-preload.cjs` 等：辅助脚本
