LoongPass 1.0.8-beta.90

- Loomy 的 Qwen 3.8 Flash 支持直接读图。在「模型 → 全部模型」找到 `qwen3.8-flash`，点「发布模型」，通过 Magpie 调用 `loongpass/qwen3.8-flash`。如果有多个来源，可在各应用的模型设置中只保留 Loomy 提供此型号。
- 修复 Loomy 的 DeepSeek V4.1 Flash 1214、GLM 5.3 Flash 和 Hy4 Flash 忽略图片仍继续作答的问题。指定这些型号时，Magpie 可以尝试同组的其他渠道。只剩 Loomy 时会提示改选，避免把 Qwen 的回答记到其他型号下。纯文本请求保持原样。

**安装与升级**

在「设置 → 版本与更新」开启「接收 Beta 版更新」，点击「检查更新」。macOS 通用包支持 Apple Silicon 和 Intel，Windows x64 提供安装版和便携 ZIP。Windows 包暂无 Authenticode 发布者签名。
