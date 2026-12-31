# Loomy 原图识别

在 LoongPass 模型页发布 `qwen3.8-flash`，在应用来源中选择 Loomy。使用
`loongpass/qwen3.8-flash` 调用。需要限定来源时，核对该组只包含 Loomy
账号。图片放在 Chat Completions 的 `image_url` 内容块内，保留原始数据 URI。

## 请求用途与实际型号

Loomy 的模型清单给 DeepSeek、Hy4、GLM 和 Qwen 都声明了视觉输入。
使用同一账号、同一张随机数字图、相同的 Hy4 请求体直连官方网关，
未指定用途和使用 `chat.message` 时，答复均提到纯文本图片占位符。
指定 `X-Loomy-Request-Purpose: kb.vision` 后准确读出数字，响应的
`model` 为 `qwen3.8-flash`。分别指定下表前三个型号发送同一张图，
视觉请求的响应也全部标为 `qwen3.8-flash`。

| 请求的 Loomy 型号 | 带图行为 |
| --- | --- |
| `deepseek-v4.1-flash-1214` | 本地返回 422，交由原分组选择其他成员 |
| `Hy4-Flash` | 同上 |
| `GLM-5.3-Flash` | 同上 |
| `qwen3.8-flash` | 以 `kb.vision` 直接发送原图，保留响应中的实际型号 |

前三个型号的错误带 Magpie 的 `X-Magpie-Shape-Refused: 1`，不把该账号标成额度耗尽。
原生插件不调用图片描述服务，不以 Qwen 代答其他型号。Auto 和用户自建混合组仍按
各自的成员范围选路。纯文本、图片生成和旧版 DeepSeek 的处理方式不变。

## 验证边界

直连测试覆盖了随机数字和三色块排列。Qwen 能读图，曾将五位数中的一位读错。
这组测试没有衡量复杂试卷、图表或全部账号的准确率。真实服务曾返回 429。
本地回归覆盖图片字节与顺序、历史图片、Responses 图片块、无效图片字段、
纯文本和请求拒绝。保留供应方版本与原始校验值，通过源锁补丁重放校验。
逐个改动八处行为（拒绝标记、请求用途、Responses 图片块的写法、`detail` 的位置、
三个型号的拒绝两处、空白与字符串 `image_url`），每处至少让一个对应用例失败。

补丁落在同日上游同步之后的版本上：社区插件 `ea62f1022e`，Loomy `0.1.27`。
`index.mjs` 的原文与补丁写成时的 `0.1.25` 逐字节相同（`d0c1682c…`），各块原样
保留，没有需要去掉的补丁或哈希；上面的真实服务检查是在 `0.1.25` 的同一段代码上
做的，没有在 `0.1.27` 上重做。

Magpie 0.1.8010 隔离配置加载项目桥接插件，通过测试用本地模型服务调用
本版原生插件。真实 Loomy Qwen 分别通过 Chat Completions、Messages 和
Responses 读对单图数字、两张图的数字顺序和随机色块。只有 Loomy 的 Hy4
组返回 422。模拟第二个同型号渠道时，DeepSeek 的首次请求与接续请求
具有相同图片摘要。以上测试没有使用已安装的旧版桌面服务，也未使用图片代读。

协议对照见 [Magpie 独立插件的讨论](https://github.com/MYCF711/magpie-loomy-auth/issues/22)、
[Loomy2API 的实测](https://github.com/706412584/loomy2api/commit/409de61242ba1999cb178de3b606019b52c6e5f7)
和 [Magpie 的插件请求拒绝契约](https://github.com/yetone/magpie/blob/37a84e498edc2741611f3d87c7a0f89a458c2b24/internal/provider/plugins.go#L1195-L1205)。
