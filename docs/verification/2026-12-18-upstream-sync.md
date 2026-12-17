# Upstream sync, 2026-12-18

This continues the [2026-12-17 sync](2026-12-17-upstream-sync.md), merged as `3d3a9088`. The lock took 64 files, 32 patches and seven packages there. This revision moves the source lock to Magpie `0428f48f` and community plugins `020ecc61`; the lock lists the same 64 files, the same 32 ordered patches and the same seven packages. [Host changes since the last revision](https://github.com/yetone/magpie/compare/624aa0ab091ae633de87efd618caf3a9db27092c...0428f48ff56a9c2bf288bf24a99cfd18f94d4291) · [Community changes since the last revision](https://github.com/magpie-community/plugins/compare/5d60dc564bf39b25922740ff3d625301d2a249d9...020ecc61a5e47439c06957cbaba7ebad77ab86c6)

All 32 patches were replayed from the last revision's sources onto the new ones, without a conflict. Seventeen are byte for byte what they were and fifteen differ only in hunk offsets or index lines. None differs in the lines around its own hunks or in lines of its own. Of the 7 lines upstream added to the changed lock files, all 7 are present after the replay as they are; of the 2 it removed, neither is back.

## Upstream changes and the app

- **Magpie host** (67 commits, two of them touching `internal/plugin/host.js`):
  - `f8074d4f`: a model in a provider row carries `maxContext`, the longest window its vendor offers above `limit.context`. It is what the plugin lists when that is a positive safe integer, and 0 otherwise. The auth listing (`info`) carries a model's `maxContext` the same way and keeps the value of its previous listing when the plugin lists none.
    - **LoongPass**: the desktop reads named keys of a model row (`lib/plugin_model_catalog.dart`); `maxContext` is not read and nothing is shown for it. Among the packaged plugins only MiniMax `0.2.23` lists one (a model's longest `context_window_options` window, when it is above the model's context), so its rows now carry it; every other row carries 0. No Dart or bridge change.
  - `5429cb44`: the key of an `auth.options` switch may contain uppercase letters. The packaged plugins' switches are `create_key`, `prune_keys`, `keep_sign_in` (InkStone), `free_first` (ZCode) and `free_only` (WorkBuddy), all already allowed, so nothing changes for them.
- **Packaged plugins**: 45 commits in the plugins repository, none under the seven packaged packages. MiniMax `0.2.23`, Loomy `0.1.19`, TRAE `0.2.76`, WorkBuddy `0.2.75`, ZCode `0.1.84`, Cloudflare Workers AI `0.0.8` and InkStone `0.1.20` are unchanged, and Bun 1.4.5.
- **`dsh-providers-hub`** `d82e01ce` → `48e6a471` (three commits) is reference only. One of them (`c2a5422`) changes that project's own MiniMax adapter: since 2026-12-16 MiniMax CN answers a claim sent with a bare Bearer header with HTTP 200, `claim_result: 1` and `points: 400` without crediting anything, so the adapter now sends the check-in's status and claim as the official CLI signs them. The packaged community MiniMax plugin is not that adapter: it already sends both check-in calls through its signed account client (the desktop's `device_platform: "web"`, `is_desktop: "1"` shape, with the `yy`, `x-timestamp` and `x-signature` headers), and that plugin did not change. Nothing in these repositories shows whether MiniMax credits that shape since 2026-12-16; that is for a real account to confirm (below). The same commit notes business code 1406010471 on the international site (“Daily check-in Credits are currently unavailable for this account”), an eligibility limit rather than a failure of the request.

## Tests

Before anything else was written the existing 252 cases ran on the new sources: 251 passed and one failed. `native_bridge`'s “pinned native host loads the package, deduplicates grant identities and round-trips native model DTOs” compares whole model rows with an exact shape, and each row now carries `maxContext: 0` (the bridge lists no longest window). The two expected shapes in that file gained `maxContext: 0`; the comparison stays exact, and without the field in the row it fails as it did before the change. With that the suite is `252 pass / 0 fail` across 26 files. No case was added: no patch changed in lines of its own, no application code changed, and the only new field is one the desktop does not read.

## Review checklist

- LobsterAI stays off. The eleven registry entries added upstream since the last revision are not packaged; the lock keeps the same seven packages at the same versions.
- An assisted check-in (`辅助签到`) or reward claim (`辅助领取`) whose outcome is unknown is not re-sent automatically. A read-only status hook still returns before the claim. No packaged check-in or reward path changed in this revision.
- Receipts and balances remain separate; no patch changed in its own lines.
- Domestic and international accounts stay isolated; nothing in this revision touches an account's requests.
- User-facing wording remains within the “辅助签到 / assisted check-in” and “辅助领取” boundary; no copy of LoongPass's changed.
- No quota, billing or limit computation of LoongPass's own changed. `maxContext` is a figure a plugin reports; LoongPass neither reads nor uses it.
- The packaged changes add no credential store, process launch, disk write or card action (`auth.action`) on a path this distribution runs.

## Community registry

Added since the last revision, none packaged and none with a check-in or a daily reward:

- `magpie-plugin-visual-studio` (Visual Studio): writes magpie's gateway and model list into Visual Studio 2026's BYOK configuration.
- `@magpie-community/opencode-colab-auth` (Colab): open-weight models on the user's own Colab runtime through the official Colab CLI.
- `@magpie-community/agent-minimax-design-mac` (MiniMax Design (macOS)): points the MiniMax Design studio's text model at magpie's gateway.
- `@magpie-community/opencode-sakana-auth` (Sakana AI): an unofficial provider for chat.sakana.ai with a cookie sign-in.
- `copilot-mcp-bridge` (Copilot MCP Bridge): an unofficial Microsoft 365 Copilot web bridge that drives a browser tab over CDP.
- `magpie-nowcoding` (NowCoding): a usage page.
- `magpie-page-usage-plus` (用量速览Pro): a usage dashboard page.
- `@magpie-community/opencode-sub2api-account-auth` (Sub2API Account): reads a Sub2API account's subscription quotas and renews its login.
- `magpie-agent-netcatty` (Netcatty): adds magpie's gateway to Netcatty.
- `@magpie-community/opencode-stepfun-studio-auth` (StepFun Studio): an unofficial provider using a StepFun account's sign-in.
- `opencode-cloudbase-bridge` (CloudBase Bridge): an unofficial Tencent CloudBase provider with the environment's own API key.

Removed: `magpie-bohr` (Bohrium SciX), at the rights holder's request (`d68d752`); it was listed as a candidate in the 2026-12-17 note and no longer is. Among the changed entries, Quota HUD added an optional desk pet, ModelLens `0.2.0` reads a zero-token status from a local monitor beside its opt-in probes, and Bohrium Bridge's entry no longer mentions Bohrium SciX; its optional daily tasks may spend photons and grant nothing. The candidates are as the 2026-12-16 note left them (SCNet Connect and Plus, MusicBuddy).

## Verification scope

Before the commit, on macOS: source lock verification and patch reversal (`tool/plugin_sources.py`, 64 files and 7 packages), the ESM syntax check across the patched JavaScript files and Bun native tests (`252 pass / 0 fail`) passed in the isolated clone using synthetic credentials and responses only. Full `scripts/upstream_sync.py verify` runs on the committed head before the pull request is merged.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not performed by this unattended sync. Besides pending real-account items from prior syncs that still apply, verify with a real account: (1) a MiniMax CN account: its assisted check-in confirms the day and the credits are credited (the credit history shows the new package and the balance grows); (2) the items of the 2026-12-17 note (a WorkBuddy enterprise account's `custom:` models, a personal account's unchanged list).

## Left for Allen

- MiniMax's assisted check-in: the reference project reports that since 2026-12-16 MiniMax CN answers an unsigned claim with a success that credits nothing. The packaged plugin signs its claims, so no change was made; whether MiniMax credits the shape it sends is what the real-account item above confirms. A claim that reports success without a credit would need the request shape revisited.
- Bohrium SciX is out of the registry and off the candidate list; SCNet Connect / Plus and MusicBuddy remain.
- Every MiniMax model row the host returns for a model with a longer window now carries `maxContext`; LoongPass does not read it. Showing it is a product decision.
- The items the 2026-12-17 note left are as they were: whether WorkBuddy AI accounts keep the assisted check-in, the Loomy website-session wording, the plugins' messages that name magpie, the token digest in WorkBuddy's state file, the `action_required` mapping and TRAE `0.2.73`'s device switch.
