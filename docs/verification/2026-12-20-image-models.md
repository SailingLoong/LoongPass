# 图片生成与参考图编辑

1.0.8-beta.89 使用模型目录第 16 版和随应用分发的 Magpie 插件 0.2.5。只有明确声明图片输出、渠道和原生请求 ID 与签名目录匹配、账号已授权且用户发布的模型才进入生图分组。原有发布选择保持不变。决策和生图分组均不参与聊天 Auto。

## 真实请求

在隔离的 LoongPass 模型服务和 Magpie 0.1.6530 上，从另一台 Mac 和 Windows 上的 WSL 经私有网络请求。测试通过模型组 ID 调用 `POST /v1/images/edits`，上传四张数字卡片的扫描图，要求保持数字及顺序、改用蓝色边框。请求文字未提供数字。下列四个来源都返回了一张可解码的图片，按原顺序保留 7、4、0、1 和四个蓝色边框。

| 渠道 | 目录型号 | 渠道请求型号 | 客户端 |
| --- | --- | --- | --- |
| WorkBuddy 国内版 | hunyuan-image-alpha | hunyuan-image-alpha-edit | macOS |
| Loomy | hy-image-v3.5-preview | Hy-Image-3.5-preview | WSL |
| Loomy | doubao-seedream-5-5-261028 | doubao-seedream-5.5 | macOS |
| Loomy | doubao-seedream-5-0-lite-260128 | doubao-seedream-5-lite | macOS |

本次验证覆盖参考图传递和单个样本。文生图、不同地区及套餐、其他尺寸和长期质量需要独立验证。接口可达不能代替图片内容核对。

## 权限和费用

- Loomy 在部分账号的模型清单中列出生图型号，调用时仍可能返回 406 和 `permission_error`。插件将这种账号拒绝报告为 403，保留 Magpie 原生分组选路。其他 406 保持原状。
- MiniMax Code 的 `MiniMax-Image` 对应 Matrix 的 `generate_image` 工具。底层版本由服务端选择。测试账号未能出图，国内版返回了 402 额度要求。通用余额和生图可用额度分别核实。
- 目录中的千问型号只在渠道实际提供时显示。本次没有可用的千问生图账号。
- 生图按所选渠道计费，使用前核实账号的适用范围。桌面应用不会为验证可用性而自动发起生图。
