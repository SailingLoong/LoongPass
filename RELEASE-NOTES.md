LoongPass 1.0.4-beta.73

- 在「应用 → 添加账号」选择讯飞 AStudio、华为云码道或白鹿编码，可用模型凭据读取该账号的实际模型目录，并在模型页选择供 Magpie 使用的来源。已有网页账号继续用于积分和辅助签到。
- 对齐 WorkBuddy、MiniMax、Loomy、TRAE 和 ZCode 市场插件的图片处理与模型目录，补齐七牛 Conatus Free 的图片能力标记。Loomy 的三个 Flash 模型在本次线上盲测中未识别图片，同图经 WorkBuddy 可读。
- 修复模型凭据已经填完仍重复询问 Key 的问题。Magpie 桥接保留上游的模型标签和搜索工具声明。

安装与升级

macOS 通用安装包支持 Apple Silicon 和 Intel。Windows x64 提供安装版和便携 ZIP。已安装用户可在「设置」中开启「接收 Beta 版更新」，再选择「检查更新」。

macOS 应用使用本地签名。macOS 和 Windows 的更新器均使用 Ed25519 验证更新包。安装包校验值见 SHA256SUMS，构建所用源码提交见 SOURCE_COMMIT。
