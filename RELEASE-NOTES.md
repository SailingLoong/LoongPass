LoongPass 1.0.5

- 应用页的余额、到期额度和利用率最多显示两位小数。汇总仍使用原始精度，实际用量为零时显示 0%。
- 近 7 天利用率优先使用已结算批次。尚无结算时，若有同一批次的发放量和剩余额度，会标注「到期前观测」。点开利用率可查看计算依据和覆盖批次。
- 应用目录保留 WorkBuddy、TRAE 国内版、Loomy、MiniMax 国内版与海外版、ZCode 智谱 BigModel 和 Codex。升级时会先在本机备份已下架应用的登录、奖励记录和模型授权，再从在用列表和模型连接中移除。历史调用记录保留。
- 修复 macOS 上 Codex 将偏好设置存入 SQLite 后可能无法切换账号的问题。

**安装与升级**

在 LoongPass 的「设置」中点「检查更新」即可升级。macOS 通用安装包支持 Apple Silicon 和 Intel，使用 Developer ID 签名并经过 Apple 公证。Windows x64 提供安装版和便携 ZIP。
