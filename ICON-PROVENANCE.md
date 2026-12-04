# Icon provenance

## LoongPass application icon

The LoongPass mark uses three application tiles and a check on a blue rounded
square. Its only design source is `assets/branding/loongpass.svg`, based on the
Logo concept created for this project on 2026-11-08.

`tool/generate_branding.py` exports the sidebar/README PNG, every macOS AppIcon
size and the Windows ICO from that SVG. The macOS exports add only transparent
canvas padding. The website mirrors the same SVG and PNG for its header,
footer, favicon and sharing preview; it has no separate drawing. See
`assets/branding/README.md` for generation and consistency checks.

## Supported application icons

`assets/app_icons/` contains the supported products' original icons, converted
to PNG with a maximum dimension of 128 pixels and their aspect ratio preserved.
The artwork is not recolored or redrawn. The original set was checked on 2026-11-07. Sources for the following additions were checked on 2026-11-29.

| Asset | Official source |
| --- | --- |
| `workbuddy.png` | [WorkBuddy](https://www.workbuddy.cn/), official macOS app 5.9.3, `Contents/Resources/icon.icns` |
| `zcode.png` | [ZCode](https://zcode.z.ai/), official macOS app 3.17.2 (3.17.2.9661), `Contents/Resources/icon.icns` |
| `minimax.png` | [MiniMax Code](https://agent.minimax.io/), official macOS app 3.1.10 (3.1.10.206), `Contents/Resources/icon.icns` |
| `trae.png` | [TRAE CN](https://www.trae.cn/), official macOS app 3.4.11, `Contents/Resources/Trae CN.icns` |
| `loomy.png` | [Official Loomy website icon](https://loomy.xunfei.cn/icon.png?5f7e7b8be5d4c76b), retrieved through its [image endpoint](https://loomy.xunfei.cn/_next/image?url=%2Ficon.png&w=128&q=75) |
| `codex.png` | Official ChatGPT/Codex macOS app 26.1103.31037, `Contents/Resources/icon-codex-dark-color.png` |
| `astudio.png` | [AStudio plugin icon in package metadata](https://github.com/magpie-community/plugins/blob/577aedc9d358915a80cf1335d5a6a94a8e326a12/packages/astudio/package.json) |
| `dumate.png` | [DuMate plugin artwork](https://github.com/R227BOUT/magpie-dumate/blob/1d950b324b971fa162183d8114ce38a9ea411559/icon.png) |
| `lingxi.png` | [WPS Lingxi plugin artwork](https://github.com/KevinFX-code/magpie-wps-lingxi/blob/8ae0735ef70e4dd4a7f985611b4b08ff2e060548/icon.png) |
| `codely.png` | [Official Codely portal icon](https://codely.tuanjie.cn/static/dist/favicon.ico) |
| `monkeycode.png` | [Official MonkeyCode portal icon](https://monkeycode-ai.com/logo-light.png) |
| `bailu.png` | [Official Bailu icon](https://bailucode.com/favicon.svg) |
| `codearts.png` | [CodeArts product icon in the community package](https://github.com/magpie-community/plugins/blob/577aedc9d358915a80cf1335d5a6a94a8e326a12/packages/codearts/package.json) |
| `quwork.png` | [QuWork plugin artwork](https://github.com/Practice019/magpie-quwork/blob/9eb81b7d38438fc71e53270c9be17880265042ba/page/assets/logo.png) |
| `qiniu.png` | [Official Qiniu site icon](https://static.qiniu.com/favicon.ico) |
| `meoo.png` | [Official Meoo site icon](https://gw.alicdn.com/imgextra/i4/O1CN01MxUXzS1xYRjMwA2la_!!6000000006455-2-tps-184-184.png), the favicon of [meoo.com](https://meoo.com/), checked on 2026-12-05 |

These product icons and trademarks belong to their respective owners and are
used to identify the applications managed by LoongPass. They are not licensed
under LoongPass's MIT license. Domestic and international entries share the
product artwork; region badges are rendered separately from platform metadata.
