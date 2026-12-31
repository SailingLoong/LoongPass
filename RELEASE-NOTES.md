LoongPass 1.0.8-beta.90

- 修复 TRAE 国内版个人账号的对话自 12 月 26 日起被 Trae 拒绝（`access_rejected [U002]`）的问题。被拒的对话现在改走 Trae 自己的智能体任务，请求里的工具列表补到 16 项以通过 Trae 的准入检查；模型若调用这些补位的工具，这次调用会被丢弃。企业席位的预置模型改在席位自己的控制台上对话。
- Loomy 的 Qwen 3.8 Flash 支持直接读图。在「模型 → 全部模型」找到 `qwen3.8-flash`，点「发布模型」，通过 Magpie 调用 `loongpass/qwen3.8-flash`。如果有多个来源，可在各应用的模型设置中只保留 Loomy 提供此型号。
- 修复 Loomy 的 DeepSeek V4.1 Flash 1214、GLM 5.3 Flash 和 Hy4 Flash 忽略图片仍继续作答的问题。指定这些型号时，Magpie 可以尝试同组的其他渠道。只剩 Loomy 时会提示改选，避免把 Qwen 的回答记到其他型号下。纯文本请求保持原样。
- 修复同一账号重新授权后，本机模型调用仍关联旧登记、可用模型数归零的问题。同一账号重新登录时，此前已启用的模型权限自动重新签发；已停用、已删除或身份不符的登记保持关闭。账号页与应用页分别显示“需要重新授权”“未启用模型调用”和“模型目录读取失败”。离线模型目录更新到修订 18：WorkBuddy 的 hy4.1-flash 归到标准型号 `hy4-flash`，另收录 `kimi-k3.2-flash`。
- WorkBuddy 国内版新增云托管企业账号的登录方式（登录方式列表里的 “WorkBuddy enterprise account (browser)”，按提示填写企业地址）。辅助签到被 WorkBuddy 的安全检查拒绝时显示失败和原因，当天不再重试；续期遇到一次偶发故障不再把账号显示为需要重新登录。
- ZCode 仅赠送（Trial）选模在赠送额度读取失败时稍后再试，不再让账号休息 15 分钟。端砚的工具参数定义里有它不支持的正则写法时，不再整条请求被拒。Trae CN 积分花完时，Credits 窗口显示在下一个北京时间零点重置。MiniMax Code 国际站账号不符合领取条件时，当天的辅助领取显示不符合并附官方原话。

**安装与升级**

在「设置 → 版本与更新」开启「接收 Beta 版更新」，点击「检查更新」。macOS 通用包支持 Apple Silicon 和 Intel，Windows x64 提供安装版和便携 ZIP。Windows 包暂无 Authenticode 发布者签名。
