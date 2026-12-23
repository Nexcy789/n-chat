# models/

语音通话要用的三个文件。**权重不进仓库**（几十到几百 MB），自己下。

## 要放的三个文件

| 文件 | 哪来的 | 大小 |
|---|---|---|
| `model.int8.onnx` | SenseVoice 语音识别模型 | 约 230 MB |
| `tokens.txt` | 同一个模型包里的词表 | 几十 KB |
| `silero_vad.onnx` | Silero VAD 语音活动检测 | 约 1.8 MB |

## 从哪下

**SenseVoice**（`model.int8.onnx` + `tokens.txt`）
[sherpa-onnx 的 asr-models 发布页](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)
里找名字形如 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2` 的包，
或者 HuggingFace 上 `csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17` 这个仓库。
解压出来把 `model.int8.onnx` 和 `tokens.txt` 放进来。（`origin.json` 就是记录的这两个信息。）

**Silero VAD**
`silero_vad.onnx` 在 sherpa-onnx 的 [vad 模型](https://github.com/k2-fsa/sherpa-onnx/releases) 或
[silero-vad 仓库](https://github.com/snakers4/silero-vad) 里都有，拿一份 `silero_vad.onnx` 就行。

## 放好之后

```
models/
├─ model.int8.onnx
├─ tokens.txt
└─ silero_vad.onnx
```

`listen.cjs` 里用的路径是 `__dirname/models/<文件名>`，名字必须一字不差。
