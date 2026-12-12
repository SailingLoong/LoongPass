LoongPass 1.0.8-beta.86

- 新增书生·端砚。使用已有 API Key 调用 intern-s2，支持文本和图片输入。墨点余额请在端砚控制台查看。
- 新增 Cloudflare Workers AI。核实 Workers Free 后可用 Llama 3.3 70B 处理文本、Llama 4 Scout 处理文本和图片。应用页展示每日剩余 Neurons 与重置时间，官方统计可能延迟。升级为付费套餐前请先停用该账号。
- 修复 Workers AI 纯数字回复在部分客户端显示为空白，以及文本模型接收工具结果时报错的问题。
- 修复多账号重新授权后，Magpie 仍使用旧模型目录、部分来源无法响应的问题。
- 优化 WorkBuddy 额度刷新，避免扫描无关的外部 Magpie 日志。流式响应连续两分钟没有数据时释放请求。

**使用方法**

在「应用」添加账号，打开「用于本机模型」，再到「模型」选择要在 Magpie 中显示的型号。已有账号和模型设置保留。

**安装与升级**

在「设置」选择接收测试版并检查更新。macOS 通用包支持 Apple Silicon 和 Intel，Windows x64 提供安装版与便携 ZIP。Windows 包暂无 Authenticode 发布者签名。
