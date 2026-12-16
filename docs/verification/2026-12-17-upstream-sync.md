# Upstream sync, 2026-12-17

This continues the [2026-12-16 sync](2026-12-16-upstream-sync.md), merged as `4433c0f`. The lock took 64 files, 32 patches and seven packages there. This revision moves the source lock to Magpie `624aa0ab` and community plugins `5d60dc56`; the lock lists the same 64 files, the same 32 ordered patches and the same seven packages. [Host changes since the last revision](https://github.com/yetone/magpie/compare/a1fa986c3dce1bdc6e3788fcdca6fc32e756238c...624aa0ab091ae633de87efd618caf3a9db27092c) · [Community changes since the last revision](https://github.com/magpie-community/plugins/compare/58e99b52f404d656528a2b230d120cc6127e7e80...5d60dc564bf39b25922740ff3d625301d2a249d9)

All 32 patches were replayed from the last revision's sources onto the new ones, without a conflict. Fourteen are byte for byte what they were and sixteen differ only in hunk offsets or index lines. The other two differ only in the context lines around their own unchanged hunks, which sit beside the host's changed lines: `app-model-plan-availability` (its `planRestrictedModels` line in `rowOf`) and `host-account-catalog` (its admission in `providers()`). No patch differs in lines of its own. Of the 49 lines upstream added to the changed lock files, all 49 are present after the replay as they are; of the 10 it removed, none is back.

## Upstream changes and the app

- **Magpie host** (125 commits, three of them touching `internal/plugin/host.js`: `c0ecb403` changes comments only, `090c79da` is a merge, `624aa0ab` carries the change). An account row now carries `plan`, which the host reads from the account's stored `metadata.plan` or top-level `plan` (`planOf`). After a listing's models hooks, `providers()` reads the credential store again and builds each listed account's row from what is stored then, so a field a plugin saved beside its sign-in while it listed (`client.auth.set`) is in the row it returns.
  - **LoongPass**: the desktop reads `key`, `fellBack`, `models` and `planRestrictedModels` from an account row and `accountProfile`, `models`, `api`, `usage` and `id` from the provider row (`lib/plugin_accounts.dart`); `plan` is not read. The accounts a listing covers are still fixed when it begins, from the first read and after LoongPass's admission (`account`, `offAccounts`): the second read replaces only those accounts' entries. A slot that is saved while a listing runs is in the next listing, and an excluded slot stays out. No Dart or bridge change.
  - No packaged plugin records `metadata.plan` today, so the field is empty on every row LoongPass gets.
- **WorkBuddy `0.2.74` → `0.2.75`** (`e3131d5`, published by `c8c4be8`; plugins#2551). For an account with an `enterpriseId`, when the config names the `cli` agent, the model list also asks `GET /console/enterprises/<enterpriseId>/config/models` on the build's own site, with the account's signed headers and a 5 s timeout, and appends the `custom:<name>|<name>` entries it did not list yet, each with the limits, images and efforts the console gives. Any failure there (a non-OK status, a code, a body that is not a list, a network error) leaves the plan's models as they are. A personal account asks nothing more. The package's README says so.
- **Not packaged**: Loomy's `fake.mjs` and five ZCode test files make their fake servers bind `127.0.0.1` (`6d83105`). LoongPass's own test servers already bind the loopback address.
- **Unchanged**: MiniMax `0.2.23`, Loomy `0.1.19`, TRAE `0.2.76`, ZCode `0.1.84`, Cloudflare Workers AI `0.0.8`, InkStone `0.1.20`, Bun 1.4.5. `dsh-providers-hub` `28191a7c` → `d82e01ce` (seven commits: Loomy's model pick filtered by the account catalog's preferred mark, a Qoder header timer cleared once headers arrive, the reason of a failed balance read and the 401/403 wording, and docs) is reference only.

## Tests

- `test/native_workbuddy_enterprise_models.test.mjs` (new): for both builds, an enterprise account's list is the plan's models then the console's `custom:` entries, with the console's limits, images and efforts; the console is asked once, by a GET on the build's own site with the account's own sign-in, the enterprise id cut. A console answer that is a 500, a 403 page, not JSON, a network error, a code or not a list leaves the plan's models; an entry without an `id` adds nothing. A personal account and a config without the `cli` agent ask no console list. A `custom:` model the plan already lists stays where the plan put it, once. Through the native host, a scheduled enterprise account's listing carries its console models and a personal account's does not ask for them.
- `test/native_account_catalog.test.mjs`: the fixture takes a `backfill` option, with which its models hook saves a plan beside the listed account's sign-in and a sign-in into a slot of its own while it lists. The new case: the returned row carries the plan just saved; the new slot is in the store but not in that row and none of its hooks ran; the next listings show it each by its own admission (unfiltered it is listed, a scheduled account lists itself alone, an excluded slot stays out). The six cases there before are unchanged.
- Removing any one of seven pieces fails at least one of the new cases and no case outside these two files: not asking an enterprise account's console list; adding a `custom:` model again from the console; adding the console's entries that are not the enterprise's own; the enterprise id uncut in the console's path; the row built from the store as the listing began; `plan` left out of a row; a slot saved during the listing added to it (the last also fails the earlier “a scheduled account lists only its own models” case).

Before the new cases were written the existing 244 passed on the new sources. With them the suite is `252 pass / 0 fail` across 26 files.

## Review checklist

- LobsterAI stays off. The six registry entries added upstream since the last revision are not packaged; the lock keeps the same seven packages.
- An assisted check-in (`辅助签到`) or reward claim (`辅助领取`) whose outcome is unknown is not re-sent automatically. A read-only status hook still returns before the claim. No check-in or reward path changed in this revision.
- Receipts and balances remain separate; no patch changed in its own lines.
- Domestic and international accounts stay isolated. WorkBuddy's console list is asked on the build's own site, with the account's own sign-in.
- User-facing wording remains within the “辅助签到 / assisted check-in” and “辅助领取” boundary; no copy of LoongPass's changed.
- No quota, billing or limit computation of LoongPass's own changed.
- The packaged changes add no credential store, process launch, disk write or card action (`auth.action`) on a path this distribution runs. The one new vendor request is WorkBuddy's console model list, a GET with the account's sign-in.

## Community registry

Added since the last revision, none packaged:

- `@magpie-community/agent-freefall` (Freefall): an agent that picks the vision model of a screen planner; screenshots may reach the chosen provider.
- `@magpie-community/page-skill-usage` (Skill Usage): a page of skill-invocation rankings read from local session logs.
- `@magpie-community/tools-modellens` (ModelLens): a tool that sends one small real completion per named model, off until the user turns it on; it spends quota and grants none.
- `bohrium-bridge` (Bohrium Bridge · 玻尔模型网关, outside the plugins repository): an AccessKey gateway to Bohrium's models, billed by the key's settings. Its optional daily tasks use a dedicated Chrome profile and may spend photons.
- `magpie-bohr` (Bohrium SciX, outside the plugins repository): Bohrium's models through its Sigma gateway, with the account's sign-in read from the desktop app, a browser flow or a pasted token. It declares a daily-task check-in that claims the account's community tasks, so it is a candidate for Allen's periodic review; its source, licence, what the tasks reward, the official authorization path and receipts were not read here.
- `@arnoldluo/gemini-web-mcp` (gemini-web-mcp, outside the plugins repository): an unofficial Gemini Web bridge that drives Chrome over CDP; the entry says the account risk is the user's.

Among the changed entries, Search1API's summary was extended. No entry was removed. The other candidates are as the 2026-12-16 note left them (SCNet Connect and Plus, MusicBuddy).

## Verification scope

Before the commit, on macOS: source lock verification and patch reversal (`tool/plugin_sources.py`, 64 files and 7 packages), the ESM syntax check across the patched JavaScript files and Bun native tests (`252 pass / 0 fail`) passed in the isolated clone using synthetic credentials and responses only. Full `scripts/upstream_sync.py verify` runs on the committed head before the pull request is merged.

自动化验证通过，真实账号验收待办。 Real-account acceptance is pending and was not performed by this unattended sync. Besides pending real-account items from prior syncs that still apply, verify with a real account: (1) a WorkBuddy enterprise account: its model list in LoongPass shows the enterprise's own `custom:` models with their limits, and a chat to one of them is answered; (2) a personal WorkBuddy account: its model list is as before. The host's `plan` field has nothing to verify with an account until a packaged plugin records one.

## Left for Allen

- `magpie-bohr` (Bohrium SciX) declares a daily-task check-in and is a candidate for the periodic review, beside SCNet Connect / Plus and MusicBuddy.
- Every account row the host returns now carries `plan`. LoongPass does not read it; a plugin that records `metadata.plan` would be shown by the host's own interface only.
- The items the 2026-12-16 note left are as they were: whether WorkBuddy AI accounts keep the assisted check-in, the Loomy website-session wording, the plugins' messages that name magpie, the token digest in WorkBuddy's state file, the `action_required` mapping and TRAE `0.2.73`'s device switch.
