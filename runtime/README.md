# Native Magpie runtime

`upstream.lock.json` is the source/version owner. It pins the Magpie host, the upstream provider packages and Bun archives together. `PluginInstallation`
verifies the packaged files and installs an immutable tree; `launcher.mjs` owns
the exclusive OS lease for native plugin-auth. Credentials are never written by
the Dart UI, the model bridge, or a second supplier adapter.

Before starting Bun, `pluginHostEnvironment` supplies the OS manual HTTP/HTTPS proxy when
the process has no explicit proxy environment. macOS reads `scutil --proxy`;
Windows reads the current user's Internet Settings. Loopback and existing/system
bypass entries remain direct. This follows Magpie's `internal/netproxy` startup
contract and `internal/plugin/host.go` environment mapping (MIT, version owned by
`upstream.lock.json`). Proxy variables are passed only as `MAGPIE_*_PROXY`, so the
pinned host owns direct/LAN routing as well as forwarding. A proxy change takes effect after
restarting LoongPass. PAC evaluation and SOCKS-only system settings require an
HTTP proxy endpoint; this bridge does not implement either mechanism.

The pinned WorkBuddy plugin keeps what a run learned for the next in a
state file: the salt of its conversation ids and, as digests, the system
prompts and models WorkBuddy answered in a moved shape; per site, the
models WorkBuddy said are offline and when it said so, which stay out of that
site's model lists for a week or until one is answered again; and, since
plugin `0.2.72`, per site at most 64 marks of sign-ins WorkBuddy said are
gone, each the time, WorkBuddy's reason and two SHA-256 digests, of the
account's uid and enterprise id and of its access and refresh tokens
together. A marked sign-in's requests are answered signed out unsent until
it is signed in again, after a restart too; a sign-in saved since has other
tokens, so the digest no longer matches and the mark is dropped. It names
that state file `OPENCODE_WORKBUDDY_STATE`. LoongPass points it into the
private runtime directory, beside `plugin-auth.json`, so an OpenCode or
magpie run of the same plugin neither reads nor writes it. The file holds
no credential: the tokens themselves are never written there.

The pinned ZCode plugin, since `0.1.85`, keeps the hold ZCode put on an
account it suspended for misusing the Start Plan (a 405 whose body carries
code 3012 and ZCode's words): by regional account, the first 16 hex signs
of the SHA-256 digest of the session it was said to, when the hold ends (a
day) and ZCode's words. While it lasts the plugin's own check-in asks ZCode
nothing, and `rewardContext` gives the hold in place of the context, so
LoongPass's own activity requests wait for it too; a new session of the
account lifts it. The plugin keeps the hold in `suspended.json` under
`XDG_STATE_HOME`, which LoongPass points into the private runtime
directory as it does `OPENCODE_WORKBUDDY_STATE`. The file holds no
credential: the session is kept as a digest. Since `0.1.90` an explicit
`-Trial` pick whose gift read failed is a `503` naming the model and the
reason, to be asked again: unknown isn't "no quota", and the `400` that
stood in for it rested an account for 15 minutes with 66% of its pack
left (`plugins#3028`). A sign-in that ran out is a `401` in its own words,
the account kept; an account with a key alone has no gifts to read and is
told there are none, as before (`native_zcode_response.test.mjs`). Since
`0.1.93` the reason a gift read failed is given by its status and code
only, never in the server's words: magpie takes a `503` that says "balance"
or "billing" for an account out of credit and rests all of it for 30
minutes (`plugins#3028`). Since
`0.1.94` the sign-in of an account that has no plan yet — no coding plan,
and a Start Plan not started on the site — is kept, where the plugin asked
to sign in again and subscribe: a chat of it is a `403` "No plan yet",
sent to neither of ZCode's hosts, and its card is the one
`zcode-empty-activity-balance.patch` gives an observed empty Start Plan
balance (no windows, the sign-in kept), as an ended Start Plan's is. That
answer is kept a minute; a plan started on the site since is served
without signing in again.

The pinned Loomy plugin, since `0.1.25`, sends as `X-Loomy-Device-ID` only
the id it derives from each account's user id (the SHA-256 of it in a v4
UUID's shape), and reads no file of this computer for it. `0.1.23` and
`0.1.24` sent the installed Loomy client's own `~/.loomy/device-id`, for
every account, when that file held a UUID, so a limit Loomy put on the
plugin's requests would have landed on the user's own client too
(magpie-plugins#2779).

The pinned WorkBuddy plugin, since `0.2.80`, reads the model list behind a
credit window's free-model exclusions (`notModels`) from a copy it keeps
for a minute, and when that read fails for a moment it keeps the last
list it read for that account, for up to a day; a window's figures are
the meter's either way. The list is kept in memory only.

The pinned host, since Magpie `be52fb84a9`, starts a renewal under
`auth.lock`, its own or a plugin's, only from `plugin-auth.json` as it is
saved at that moment, never from its last good read or
`plugin-auth.json.bak`: either can hold a refresh token another host
spent since. A file that can't be read renews nothing: `auth.lock` runs
nothing and throws, the host's own renewal keeps the sign-in and logs
one warning, and an ask within half a minute of that failure is not
tried again (`keepSignedIn` answers `waiting`). It adds no file and no
read beyond the sign-in file itself. Since the same upstream change,
the pinned WorkBuddy (`0.2.81`) and MiniMax (`0.2.26`) plugins renew
nothing when that lock fails before it is held: WorkBuddy goes on with
its current access token and tries again later; a MiniMax token still
within its life goes on, and one past its end fails the request with
the sign-in kept.

The pinned host, since Magpie `62aa382d` (`eeded8b33`), counts the
sign-ins it saves at each account's key, and what a plugin's hook saves
(`client.auth.set`) is taken to be about the sign-in the hook read. A
hook that read an account and finds it signed out, or signed in to
again, since then, saves nothing over it, and the account keeps the
sign-in it has. LoongPass's `zcode-device-ownership` patch keeps one
lock-scoped write in place of upstream's `setAuth` and `settle`; that
write makes the count for each sign-in it saves, as upstream's two do.
The same host passes a usage window's `startsAt` on; no packaged plugin
says one, and LoongPass reads none.

The pinned host, since Magpie `8d460b9d`, ends itself only by its own
hand. Every plugin runs in the one process, so a plugin's call to
`process.exit`, `process.reallyExit`, `process.abort`, `process.execve`
or a `process.kill` whose signal would end or stop the process throws
`PluginExit` in that plugin's code instead, is logged as that plugin's
at most once a minute, and fails its load when it is asked while
loading; a plugin that asks more than a thousand times before the event
loop turns ends the process after all. A Worker and a program a plugin
starts have a process of their own and end as ever. The same host sends
a `loading` event before the plugins' loads begin; gives a program a
plugin starts with the host's own folder, or through Bun's shell (`$`),
the `plugin-work` folder under the host's folder, as it does one
started with no folder; and takes `x-magpie-caller-elsewhere` off what a
plugin sends on, as it does the other `x-magpie-*` headers. LoongPass's
launcher calls `process.exit` only before it imports the host, no
LoongPass patch calls one of these, and LoongPass forwards no `loading`
event. A test's probe in the host's process ends as the app's own stop
ends the host, by its input closing: one that calls `process.exit` is
refused like a plugin's. Of the packaged plugins only InkStone's browser
finder calls `process.kill`: on the browser it started or on that
browser's process group, and to ask whether a process is there. The host
lets those through as before.

The pinned host, since Magpie `448656ebfd`, listens for `SIGTERM`
itself, as a stopping service sends to each of its processes, and ends
with 143: at once when no renewal is under way, and once every one under
way has saved its sign-in. A renewal counts in the `renewing` event,
which LoongPass forwards, only while it holds the account's lock: one
waiting for its lock has asked the vendor nothing, and a host that is
stopping starts none. A `SIGTERM` a plugin sends the process for a
listener of its own ends nothing. LoongPass's Dart sends the host a
`SIGTERM` only when its output can't be read, when the host is lost
either way; the app's own stop closes the host's input, as before. The
same host's `usage` RPC takes `timed`, for a read magpie makes by
itself, and hands it to the plugin's usage hook as `{ timed: true }`;
every other read hands the hook the read's `signal` alone, as before.

The pinned host, since Magpie `9484360ea8`, names a renewal's lock by
its holder's process start too (`born`), which magpie hands over at
`init`: while that very process runs the lock is its own however long
the vendor takes, where one held over a minute used to be anyone's. A
holder gone is taken over at once, as before; a lock from another
place, or one naming no start, is judged by its age (a minute), or by
two minutes of its being unchanged. A renewal that can't get its lock
in 35 seconds isn't made a second time: the host logs one warning
(`<provider>: auth.refresh: the sign-in is being renewed by another
process of magpie's; not renewed a second time`), `keepSignedIn`
answers `{ due: true, renewed: false, waiting: false, gone: false,
error }`, the request goes on with the token it has, and an ask within
half a minute of that answers `waiting: true`. To learn another
process's start the host sends magpie a `born` event and reads the
answer from a `born` message on its input, two seconds at most.
LoongPass's Dart passes no `born` to `init`, answers no `born` ask and,
as before, drops an event it doesn't forward: a lock of LoongPass's
host names no start, so another magpie judges it by its age, and a lock
that names a start is left to the live process it names for ten awake
minutes. A host waiting for a lock ends by its input's closing once
the wait is over (35 seconds at most). The same host takes
`x-magpie-caller-api` off what a plugin sends on, as it does the other
`x-magpie-caller-*` headers, and, asked by `init` (`rest`), gives its
memory back (`Bun.shrink`) once it has had no call to answer for a
while: LoongPass passes no `rest`, so its host rests never.
LoongPass's reads send no `timed`.

The pinned host, since Magpie `7edb4a1b6e`, answers a plugin's
`magpie.proxy(url, { redact })` with the proxy a fetch of that url goes
through from the host there and then — an account's own or the host's,
`MAGPIE_*_PROXY` — for what a plugin opens past fetch, which takes a
proxy by itself (a WebSocket, `node:https`, an SDK's connection pool, a
CLI it starts). `""` is none. `ws` and `wss` go as `http` and `https`, a
bare host and any other scheme as `https`; no url is any host outside
the user's own network; what is no address throws (`TypeError:
magpie.proxy: <url> is no address`). `redact` hides a login in it, for a
log (`//***@`). In LoongPass the host has no proxy of magpie's and no
account's own: Dart (`lib/plugin_environment.dart`) keeps the ordinary
`*_PROXY` from Bun and gives the host the user's or the system's proxy
as `MAGPIE_*_PROXY`, which is what `proxy` answers; a host on the user's
own network (loopback, a LAN address, a name `NO_PROXY` names) is reached
directly, as the host's own fetches reach it. No packaged plugin asks it
yet (`test/native_host_proxy.test.mjs`).

The pinned host, since Magpie `30f582d6` (#11746), answers magpie's `ping`
with a `pong` event instead of an empty result; refuses, with
`no loaded plugin serves <provider>`, a fetch for a provider no loaded
plugin signs in to, where the request went with Bun's own fetch to the
address the failed plugin's config names; refuses, with `this account is
signed out, so its request was not sent`, one for an account signed out
since the request picked it; and takes `bare` on `fetch`, for a request of
magpie's own that is no plugin's, whose options aren't read. LoongPass's
Dart sends neither `ping` nor `bare`.

The pinned WorkBuddy plugin, since `0.2.83`, answers a check-in that
WorkBuddy's security check turned away ("This check-in was blocked for
security reasons. Please try again later.") as the day's failed one,
with its end at the next Beijing midnight (`until`), and doesn't ask
again at once as it would a hiccup, whatever the reply's status and
code; any other refusal of WorkBuddy's is the failed answer it was.
LoongPass keeps that end with the result, as it does every `until` a
plugin says, and adds no scheduling of its own. Since `0.2.84`, a
sign-in file whose times are in seconds (a number under 1e11) is read
as seconds, where it was read as 1970 and the desktop's token renewed
at once; and WorkBuddy AI's estimated window for `deepseek-v4.1-flash`
is 50,000,000 tokens a day (`~50M`), measured there from 2026-12-15,
where October's measurement gave 100,000,000. Since `0.2.85` the plugin
asks an enterprise account for the console's model list
(`GET /console/enterprises/<id>/config/models`, as WorkBuddy's client
does) whether or not the plan's config names the CLI agent: a
cloud-hosted enterprise's config can name no models at all, and such
an account's models were none. Its `custom:` models then follow the
plugin's own list of the plan's models, which for WorkBuddy
(CodeBuddy) names `kimi-k3.1-pro` and `kimi-k3.1-pro-highspeed` since
this release.
Since `0.2.86` the plugin renews a day-old sign-in before a request
one at a time per site, five minutes apart, and logs each renewal in
magpie's log with the first eight hex of the account key's digest and
its access token's age, which name no account and no token;
LoongPass's own renewals of browser grants (`workbuddy-renewal.patch`)
go through `auth.refresh` and are not staggered. Since `0.2.87`
WorkBuddy AI has a second estimated window, `kimi-k3.2-flash`'s: about
25,000,000 tokens (`~25M`) in five hours, counted from LoongPass's own
ledger as the `deepseek-v4.1-flash` one is, and shown only while the
account's model list names the model free. Since `0.2.88` a usage
read that says `timed` keeps the card's lists (the paid and free
packages and the model list) for half an hour and asks for the
resource summary alone; any other read, LoongPass's among them, asks
for the packages each time, and the card's dated packages
(`creditBatches`) are dated from the lists as last read. Since
`0.2.89` only WorkBuddy's words that a sign-in can't come back mark
it gone and answer its requests signed out: `invalid_grant`, or
"revoked" with code 12153 or on a 401. Code 12153 is any failed
renewal, a passing fault's too: any other refusal keeps the access
token, is asked again after a wait, and marks nothing, where one
passing 12153 signed the account out until it was signed in again.
The mark in the state file says `gone: true`; one kept by a version
before `0.2.89` in other words is dropped when read. Since `0.2.90`
an access token refused right after a renewal doesn't sign the
account out either: the answer says `kept`, the sign-in is renewed
again after a wait, and six such refusals in a row need a sign-in. A
good answer says `renewed`, which takes magpie's mark off the account,
where it said `kept`, which leaves one on. A check-in found already
claimed or done is a good answer and has the lists read again;
LoongPass's read-only `checkinStatus` hook shares that function, so
one found done counts too. Since `0.2.91` a browser sign-in that never
finished, where the page said the user was signed in without asking,
says to sign in again and open the sign-in page in a private window,
where it said to sign out on the page or use one. Since `0.2.92` the
folding of a tool's unions into one object (`fitTools`, `objectRoot`,
run on every chat body) is held to a room, one per request and shared
by its tools: a `$def` is folded once for each depth it is met at, and
a field the branches give is compared by its text once; past the room
it says nothing of itself. Before, a union whose branches each name a
`$def` that is a union itself multiplied, and a few KB of such a
schema held the plugin host, and every agent in it, for minutes;
whoever offers a tool could send one, an MCP server a user added or a
holder of a gateway key. A schema within the room folds as before
(`native_workbuddy_schema_fold.test.mjs`). magpie's own folding got
the same bound in v0.1.7887. Since `0.2.93` a WorkBuddy AI window that
has ended keeps its card until the next request opens one: nothing
spent, no end, the span, set aside as the estimate is (`aside`), and
only for an account that asked the model in the last day. Before, the
card went away between two windows, and what spends free quota before
credits was told of no free tokens at the account. `kimi-k3.2-flash`'s
five-hour window does the same; the China build's routed cards are
unchanged. LoongPass shows such a card as it does any set-aside window,
as a reference that names no end (`native_workbuddy_usage.test.mjs`).
Since `0.2.93` WorkBuddy AI asks as its update feed's build, 5.13.4.
`0.2.95`: a mixed provider backup's import reads only the chosen build's
sign-ins, and the two builds' sign-ins stay apart in a provider map
(LoongPass calls neither import). `0.2.98`: two more phrases WorkBuddy
refuses a chat for — DSH's path-preface lead, and the refusal's own code
written bare — are reworded before the request, in assistant `reasoning`
and `reasoning_content` too. Since `0.2.99` the China build has a sign-in
of its own for a cloud-hosted enterprise (`<enterprise>.sso.copilot.tencent.com`
and its like), after its other three: it asks for the enterprise's
address, signs in at it, and the record keeps the address as the
account's domain beside its enterprise id; such an enterprise's billing
API has no resource summary, so its accounts' credits are read from the
enterprise meter (`plugins#3122`). LoongPass's sign-in dialog asks the
address as the method's text prompt and validates it as the host does,
and the renewal owner schedules the grant as it does a personal one's
(`native_workbuddy_renewal.test.mjs`). Since `0.2.104` a `401` that carries
neither an `invalid_token` challenge nor a WorkBuddy code — an edge's HTML
page, an empty answer — isn't taken as WorkBuddy refusing the access token,
which its own paths answer on accepted sign-ins too: no single-use refresh
token is spent on one (a failed spend can revoke the whole sign-in,
`12153`; `plugins#2156`, `#3100`). A chat then goes on with a different
sign-in already saved if there is one, or answers the `401` with the
sign-in kept; a usage read ends with an error that says no refresh was
spent, and `kept`; an `invalid_token` or coded `401` renews as before
(`native_workbuddy_renewal.test.mjs`). The same version transcribes speech
live over a WebSocket for WorkBuddy AI's voice input and adds the provider
option `ai_flash_estimate`, off by default: LoongPass admits no speech
model and sets no provider option.

The pinned MiniMax plugin, since `0.2.30`, asks the China site's check-in
(签到) as MiniMax Code's web page does — `device_platform web`, `client
web`, Windows and Chrome named, a `device_id` made from this computer's
name, and the sign-in in the `token` header as well as the bearer's —
because from 2027-01-01 the China site answers a claim sent as the desktop
client's `claim_result 1` and pays nothing (`plugins#3195`). Since `0.2.31`
those calls carry the web page's request headers too — Chrome's
`User-Agent`, `Origin` and `Referer` of the site's chat host,
`Accept-Language zh-CN` — because `0.2.30`'s claim, asked with the web
page's query but still naming itself the desktop client, was answered the
same way and paid nothing. The Global site's calls keep the desktop
client's query and headers. A claim counts
there once the week's panel shows the day claimed: the panel is read again
at once, a second later and three more, and a claim it never shows is told
as unpaid — `action_required` on a host that takes it (LoongPass's does),
`failed` elsewhere — with MiniMax asked for no second claim. A panel that
can't be read after the claim, or has turned to another day, fails the
check-in saying which read failed. The Global site asks as before and
reads no panel after its claim. LoongPass's Dart (`lib/plugin_rewards.dart`)
takes the five definite outcomes and `failed` only: an `action_required`
reply is kept as an unconfirmed receipt — the accounts panel says
未能确认本次领取的官方回执。同一活动不会重复提交。 and does not show the plugin's
reason — and the claim is not asked again that day. Whether it gets its own
wording is left to Allen: the panel has “请先使用官方客户端完成活动要求。” for a
state named `activationRequired`, and nothing maps `action_required` to it.
LoongPass's read-only `checkinStatus` hook reads the same panel and claims
nothing (`native_checkin_status.test.mjs`).

The pinned TRAE plugin, since `0.2.83`, asks a Trae CN personal account's
chat of Trae CN's agent task (`/api/agent/v3/create_agent_task` on the
billing host, `agentv3.mjs`) when `llm_utils_chat` answers the account
4011, and asks it first for an hour after the task has answered. The
task carries the account's own token and chat device and the
conversation as one prompt, sealed with a key that is Trae's own
client's; it reads nothing of this computer and writes nothing. An
enterprise seat and a Trae Global account are not asked of it. The
task's refusal of a request goes out as Trae's
answer, in Trae's words and with Trae's status, not as the chat's 4011.
Since `0.2.87` the enterprise browser sign-in opens the realm's
enterprise console (Trae CN's or Trae international's) with the IDE's
`auth_from=trae`, which the migrated enterprise plans
need to call back; the personal sign-in keeps `solo`. Since `0.2.88` a
turn the task answered with several model calls counts them all: the
first call's prompt, and what every call wrote and thought. Since
`0.2.89` the task's prompt ends with the tools the request declares,
and a call to a name the request didn't declare is read back as the
declared tool it plainly is (`Read` for `read`; Trae's own `Task` as the
one declared tool that starts a fresh agent). `0.2.90` adds an account
import from a JSON file (`auth.import`, and `auth.same` by Trae user id
and tenant); LoongPass calls neither. Since `0.2.91` the Credits window
says beside the credits that run out at its reset (`runsOutAt`,
`runsOut`) those in packs that end after it (`outlasts`), both exactly;
a pack that names no end counts in neither. LoongPass reads `runsOutAt`
and `runsOut` and not `outlasts`. Since `0.2.92` a turn carrying an
image is asked of the task too: Trae is asked, as the account's chat
device, for a place to put a picture sent inline (a PNG, JPEG, WebP or
GIF data URL); the picture goes to that place with the key Trae gave
for it, never with the account's token, and Trae is told it is there;
the task then names it by the id the store gives, and the prompt says
`[Image #N]` where it stood. A picture given as a link, one of another
kind, or one whose upload fails or takes over 30 seconds leaves the
turn to `llm_utils_chat`, which takes it in the message as it is, and
doesn't end the account's hour on the task. An id is kept an hour for
the account and the picture, so one sent again isn't put up again.
Upstream says the plugin's own upload code hasn't been tried on a real
account: the calls are trae2api-hub's, tried there on two accounts.
Since `0.2.93` what the task's turn read from the cache and its credits
are read when the answer ends from Trae's session usage under the
task's own session id, waiting up to 3 seconds, and go on the usage as
`prompt_tokens_details.cached_tokens` and `credit`; a turn of several
model calls takes the cache read at the first call's share of all they
sent. Since `0.2.94` the task's prompt is the conversation alone: the
note that ended it, naming the tools, is gone (models read it as part
of the conversation). By `0.2.95` Trae's own agent loop stays out of
the answer (the thoughts before a `ToolSearch` step dropped with their
reasoning, before a `DeferExecuteTool` step without it; a sub-agent's
events and a tool Trae's cloud runs itself left out, and their calls
passed on no more); each declared tool is offered under its own name,
a tool named like one of Trae's own loop tools (`ToolSearch`,
`DeferExecuteTool`, `Agent`, `SendMessage`, `new_context`, `run_mcp`)
as `client_<name>`; an enterprise seat is told by its token (its id,
user id or email), and one whose token says nothing by its device, so
two seats on one device no longer share a conversation id, a renewal
or a billing baseline; a call the model wrote as the answer's text is
read back as the call, an example in a code fence or backticks left as
text; and a declared tool is found under a name that differs in its
letters' case and the `-` and `_` between them. The package carries
`THIRD_PARTY_NOTICES.md`: trae2api-hub's MIT notice, whose calls and
readings the plugin's are. Since `0.2.96` the system prompt leads
the prompt, in the prompt itself (`raw_rules` is empty), so a long one
reaches the model. Since `0.2.97` `access_rejected`, Trae CN's 4011
for a request that doesn't come from its own app, is answered as 429
with `Retry-After: 1800`, a `rate_limit_error` whose message says it
isn't a rate limit and waiting won't clear it, and the sign-in kept.
Upstream's issue #2998 reports that from 2026-12-26 Trae CN answers
`access_rejected [U002]` to every `create_agent_task` that doesn't
carry both `X-Helios` and `X-Medusa`, which `0.2.97` doesn't send: on a
real account a Trae CN personal account's chat is refused until
upstream's fix (`plugins#3026`) is pinned here. Since `0.2.98` a Trae CN
chat is asked on v5 first (`POST /api/agent/v5/generate` on the billing
host, `v5bridge.mjs`): the conversation as one user message in an
agent-run envelope (`v5template.json`), the body sealed as the agent
task's, with the app version headers `3.4.44` / `20261222` and no
`X-Helios` or `X-Medusa`. The refusal above is met on v5 too, and
answered there as `0.2.97` answers it, for a seat as for a personal
account. A host answering 404 there still gets its v3 `llm_utils_chat`,
and isn't asked on v5 again in that turn. v5 routes by the function the
request is asked as, `solo_agent` first: a model it refuses as one
(`500 5900000`) is asked as the next of the seven that list it, and one
refused as every one is answered with v5's own status, naming the model
and the host. A round that only reasoned, or whose tool call by its bare
name v5 refused, is asked again on the same context (`0.2.100`); a turn
making no progress for 120 s ends as `400 V5_STALL`; `4026` answers
`400`. A picture is put up once before v5 is asked, by the device the
loop is on. A v5 turn's cache read and credits are read from the record
of the turn's own `user_message_id` (`0.2.99`), as the task's are from
its session. An enterprise's built-in model (`config_source` 2) is asked
on v5 of the seat's console, as the tenant's own, with its provider on
the agent (`0.2.101`); a 4245 there stays the seat's, as before, on v5
as on the v3 chat. Since `0.2.105` the pieces of a v5 tool call's
arguments merge their arrays by index, so an `AskUserQuestion` call
keeps every question and option and a multi-name `ToolSearch` every
name. Since `0.2.106` a model with a Max window (a `-max` variant, or a
base entry the list widens to it) is asked in it (`mode_type` 2,
`after_compaction`), with up to 520k estimated tokens of prompt; a
conversation's v5 context is kept between turns, in memory for 30
minutes and the 64 most recent, keyed by account, conversation, model,
function and Max flag, and a turn that still matches what the context
was built from goes on from it, as its tool results or its new user
message, where any other turn starts fresh; a turn the client cancels
tells v5 to stop (`POST /api/agent/v5/stop`); the reasoning of a round
that only searched for tools is dropped; and a continuation that
outgrew the window answers `400 V5_COMPACTION_REQUIRED`. The request
loop these go through is LoongPass's (`trae-enterprise-billing.patch`),
where an enterprise seat chats on its console and its refusal stays
with the seat: by `0.2.106` a preset on a seat is asked on v5 of its
console first, as Trae's own client asks it (the console bills the seat
pool); until `0.2.102` it was asked on v5's own billing host, which
bills the login's own credits, and until `0.2.97` on the console's v3
chat. A preset the console's v5 refuses for every function keeps that
refusal: upstream, by `0.2.104`, asks it on the billing host once, and
there first for an hour after, which LoongPass doesn't take. By
`0.2.104` a model whose v5 turns the seat's token away (`401`, code
`1001`, which Trae CN has answered some seats since 2026-12-29) is
asked once on the console's `llm_utils_chat`, and there first for an
hour after; turned away there too, the seat's allowance is read on the
console with the same token, and while the console still gives it the
answer is a `403` saying Trae refuses the account's chats and that
signing in again doesn't help, with the sign-in kept
(`native_trae_v5_channel.test.mjs`). A Trae Global account isn't asked
on v5. On a host without v5 a personal account's
turn goes to the agent task as before, after v5's 404 and the chat's
4011, and for an hour after the task has answered the next turn goes to
the task first. Part of `v5bridge.mjs` is adapted from an Apache-2.0
project: `THIRD_PARTY_NOTICES.md` carries its notice beside
trae2api-hub's, and its licence text is the package's
`LICENSES/Apache-2.0.txt`, in a folder of its own, which `pubspec.yaml`
lists among the runtime's assets beside `runtime/vendor/plugins/trae/`,
as it does `cloudflare-workers-ai/src/` and `inkstone/lib/`: a Flutter
asset folder holds no subfolders, and `tool/plugin_sources.py` requires
each file the lock names to be under an asset entry. Since `0.2.102`
the rewriting of a Kimi model's tool schemas (`nativeTools` with
`moonshotSchema`, on the v3 chat) is held to a room as WorkBuddy's
folding is, one per request and shared by its tools: what a `$ref`'s
copy would take is counted, and past the room a `$ref` beside a type
loses the type, as one that can't be written out does; what each
schema says of its type is read once for each depth it is met at. A
schema within the room goes byte for byte as before
(`native_trae_schema_bound.test.mjs`). Since `0.2.107` a turn of several
model calls keeps the first ask's prompt and cache read in the usage it
reports, and a record that counts no cache read leaves it unknown
(`0.2.109`); `0.2.108` answers a `ToolSearch` the model wrote out as text
itself, and doesn't send it on as the client's call. `0.2.110` and
`0.2.111`: a pay-as-you-go pool the console leaves at its no-limit sentinel
(`9999999999`) is a window of its own when the core page names a spend
under it — measured by upstream on 2026-12-29 on a tenant whose seat sat
still while its requests drew ¥268.36 — the spend alone, with no `limit`
and no `used`, so no share is taken of it. `usage-precision.patch` keeps
that row's amount exactly as the core page gives it, where upstream rounds
it to money's two decimals, and the display rounds as every money figure
does (`native_usage.test.mjs`). Since `0.2.112` the agent task's tools are
padded to 16 entries with placeholders (`__trae_client_tool_slot_N`,
listed for Trae as `client_<name>` and described as reserved), because
the task answers `403 4011 access_rejected [U002]` to a request whose
`available_tool_list` holds fewer than 10 (`plugins#3140`; upstream's probe
of 2026-12-30 kept every account answering at 16); a call to a placeholder
is dropped, and a turn that called one and said nothing counts as a task
that answered nothing. The same version adds two switches to the
provider's Plugin options, `agent_v3` and `agent_v5`, both on by default:
LoongPass sets no provider option and its interface has no switch for
either, so both channels are on. Since `0.2.114` a request whose `user_input` would be over
what the task takes (256 KiB; the text counts twice) was answered, with the
chat's 4011, as a `400 context_length_exceeded` and not asked of the task;
since `0.2.115` it is asked of the task after all: the task takes 256 KiB
of `user_input`, but the model reads `render_context`'s `variables.input`
alone, which isn't held to that, so `user_input` and the query carry the
last 1,000 characters of the prompt and `variables.input` the whole of it.
`0.2.116`: the task's own refusal of a prompt past the model's context (a
code `4026` in the stream of a `200`, or a `4011` with `[U001]`) is the
`400 context_length_exceeded` again, with the sign-in kept and nothing
rested. `0.2.117`: on v5 a client's own `ToolSearch` or `DeferExecuteTool`
(Claude Code's, WorkBuddy's) is told from Trae's by its arguments and passed
on as it is. `0.2.119`: a line the model writes into the task's text,
`[Assistant called tool … (call_id=…) with arguments: …]` (Kimi K3 does;
`plugins#3176`), is read as the call for a tool the request has, and what
the model wrote after it is dropped. `0.2.121`: v5's `available_tool_list`
is padded to 16 as the task's is, since v5 too refuses fewer than 10 with
the `4011 [U002]`; a call to a placeholder is dropped, and a turn that held
one isn't continued on Trae's context. `0.2.122`: a v5 tool result's text
goes out once, not again as output, and a seat's pictures are uploaded to
its console on the agent-task path, which LoongPass's enterprise seats
don't take (`trae-enterprise-billing.patch`). `0.2.124`: a v5 turn's
continuations share its `user_message_id`, and Trae's record for it grows
over the turn, so the first request's credits are reported whole and each
continuation reports what it added, where each had repeated the turn's
running total since `0.2.106`; a continuation Trae turns away is asked
again whole under an id of its own, and that one is billed. LoongPass's
patches leave `turnBilling` upstream's. The same days' text matching
in TRAE and InkStone no longer goes back over long runs of blanks: 4,000
blanks in a model's text took one of Trae's patterns 13 seconds in the one
process every plugin shares (`scripts/backtracking.test.mjs` upstream)
(`native_trae_agent_task.test.mjs`, `native_trae_v5_channel.test.mjs`).

The pinned InkStone plugin, since `0.1.23`, writes no price: a model's
`free` and `rate` come from the console's public models page, which is
read again every ten minutes, and a read that fails keeps the prices
last read. Before any read nothing is marked free or rated. LoongPass
reads those two fields as it does for every channel: a free model is
left out of a plan's quota total and of the models a credit batch may
be spent on. Since `0.1.28` a chat's tool schemas are cleaned before the
request: a `pattern` that xgrammar cannot compile (a lookaround, a
backreference, `\b`, `\p{…}` or `(?i)`) is deleted and nothing else of the
tool touched, because 端砚's vLLM answers the whole tool-carrying request
`400` for one; a plain pattern stays. Upstream measured it on 2026-12-28
on `deepseek-v4.1-flash`: MiniMax Code's `miniapp` tool carries `(?!/)` in
its path pattern, and the same 20-tool request went from `400` to `200`
once it was removed (`native_inkstone.test.mjs`). Since `0.1.31` the
expression that hides a bearer credential in a reply's text has no nested
quantifier to backtrack on (`Bearer`, then blanks or `%20`), and a `data:`
URL's media type is no longer followed by blanks outside its `;base64`
part: neither changes what LoongPass sends or reads.

Each package also carries `opencode2.mjs`, the shim that loads the plugin
in OpenCode 2.x (since plugins `#3097` it forwards a request's
`chat.headers` there). LoongPass's host loads the packages through their
`auth` and `provider` hooks and imports no shim; it is pinned only as
part of its package. Loomy `0.1.27` and Cloudflare
Workers AI `0.0.12` change nothing else LoongPass loads: Workers AI
`0.0.10`'s switch to turn a model's thinking off, and its new reading of a
request's body, are in the catalog and loader code
`workers-ai-allowance.patch` replaces, and the patched `src/index.mjs` is
byte for byte as it was.

A native model hook can report plan-restricted IDs and display names alongside its callable list. The TRAE adapter derives both from the same authenticated catalog and plan read. The host sends the restrictions to the desktop account snapshot separately, so only eligible models enter native routing or client discovery.

The external `bridge/` is a native Magpie plugin. Each local account grant exposes
its original native model metadata and API model ID. Magpie's internal request
context is captured before its host removes private headers, then carried through
the local `/plugin/fetch` envelope. Neither boundary converts supplier requests
or adds client-specific prompts. External Magpie owns routing/groups/recovery;
LoongPass owns grant admission, persistence, scheduling and App activation. Models
that give neither text nor an image (video, speech and transcription; MiniMax
0.2.18 lists `MiniMax-Speech` and `MiniMax-Transcribe`) stay out of model-grant
discovery/admission while native Magpie polling lacks model/SDK context. The bridge decodes image edit forms because Magpie's JSON model lookup
does not read a multipart model. It resolves the part against the selected
grant's published snapshot and sends the native ID with inline reference images.
Admission checks the endpoint, declared capabilities and payload model.
The provider plugins own their remote image protocols.

Between Dart and the pinned host, a message is a line of JSON on the host's
stdin and stdout. Since Magpie `c47782bbac` (`79030c585f`) a fetch's body
is not in its line: the line names the body's size in `bytes`, the bytes
follow it as they are, then a newline, and a body left in the line, in
base64, is no longer read. `lib/plugin_runtime.dart` writes a fetch so,
decoding a small body where it is and a large one on another isolate, up
to 24 MiB, and the native tests' `rpc` helpers do the same
(`test/plugin_runtime_test.dart`). A sign-in step the host is told to
abort is answered all the same once its plugin's wait ends (`39ac5b8e18`):
Dart drops the answer to a call it no longer holds, as it did, and a file
import reads a cancel between two accounts and keeps no more of them.

Public discovery contains one flat native Auto group and only the concrete groups
the user explicitly publishes. The provider's account-scoped native metadata is
kept unlisted for protocol conversion and native account allowlists. Auto
participation and publication are separate persisted choices. The model owner
orders each group's members by model priority and exact account-credit expiry;
the connection owner schedules changes at expiry/reset boundaries even without a
new usage response. Native session affinity, recovery and failover remain Magpie's.

## Updating

Review upstream changes first, choose explicit commits, update the lock, then run:

```sh
python3 tool/plugin_sources.py --sync --magpie /path/to/magpie --plugins /path/to/plugins
python3 tool/check.py
```

The script reads fixed Git objects and replays the reviewed patches. It never
advances an upstream branch. Verification reverses the patches and checks the
exact original hashes, in addition to checking every effective file/package. Each file declared by a package must also
have a source hash; mere presence on disk is insufficient.
An upstream update must pass native factory, auth, usage, check-in, stream, tool,
bridge and migration contracts before real-client acceptance and packaging.
Do not automatically update packages at application startup. Source alignment is done by the
daily upstream sync in the LoongPass workspace, which follows the steps above unattended and
merges only after its test gates pass (see `upstream/SYNC.md` there).

## Local source changes

The patch list in the lock is ordered. These changes live in their owning native
component; they are not duplicated as client or Dart protocol workarounds.

| Patch | Purpose and removal condition |
| --- | --- |
| `native-image-selection.patch` | Discover tagged WorkBuddy editors and use the paired slot following Magpie `internal/gateway/draw_workbuddy.go` (MIT, pinned in the lock). Carry reference images on Loomy draws and distinguish account refusals from input errors. Report MiniMax Matrix image credit refusals. Retire each adaptation when its upstream plugin handles these requests and replies. |
| `account-profile.patch` | Read the selected MiniMax, WorkBuddy, TRAE or ZCode profile and return contact fields only for the matching UID. BigModel sign-in also retains the masked phone from its customer profile when its customer ID matches the OAuth link. Retire when the pinned host and providers supply that hook. |
| `workbuddy-local-ledger.patch` | Scope native WorkBuddy ledger and routing reads to the private host directory. The external gateway records LoongPass grants under a different provider. Retire when upstream supports this explicit isolation. |
| `workers-ai-allowance.patch` | Restrict requests to the confirmed Workers Free account and verified Llama IDs. Report the UTC daily allowance from analytics. Keep numeric text deltas and text-only tool turns valid. Retire when upstream provides equivalent plan checks, usage and wire compatibility. |
| `inkstone-chat.patch` | Use existing API keys, live per-key chat discovery and native SystemOne. Handle structured image metadata and clear refused or empty snapshots. LoongPass checks the signed provider list and exact request ID before dispatch. No browser session, key management or reward hook. |
| `personal-plan-hours.patch` | Carry the local application's spending deadline through each ZCode model request. Refuse new POSTs to the published BigModel and Z.ai Anthropic Coding Plan endpoints after the cutoff, including delayed sends. Review the endpoint match when updating the pinned provider. |
| `browser-authorization-timeout.patch` | The desktop passes its browser sign-in deadline to MiniMax, TRAE, WorkBuddy and ZCode. The host forwards MiniMax's effective device code expiry so a user can request a fresh code if verification takes longer. Retire when the pinned host and providers support the same wait policy and expiry information. |
| `plugin-identity.patch` | Persist verified Loomy UID and region/profile-qualified ZCode identity and region-scoped Start Plan slots shared by the same regional UID across profiles/devices. Remove when upstream preserves those identities under same-name accounts. |
| `plan-wallet-scope.patch` | Preserve plan names on ZCode gift windows and carry the provider's verified wallet scope for WorkBuddy personal balances, Loomy and ZCode Coding Plan windows. Shared or unverified balances cannot establish a cross-login total. Retire when upstream exposes these facts. |
| `usage-precision.patch` | Preserve exact MiniMax/TRAE quantities and Loomy explicit balances. TRAE enterprise currency/credit quantities and ambiguous seat ownership remain native usage facts; Loomy spent/percentage calculation is now entirely upstream. Remove when native outputs pass the absolute-value corpus. |
| `credit-ledger.patch` | Retain dated native credit batches, date precision and Loomy read-only debit history. Use reconciled MiniMax balances and closed Loomy funding cycles for settlement. Remove when upstream publishes equivalent batch and ledger evidence. |
| `host-usage.patch` | Keep unknown quantity fields distinct from zero. Remove when upstream normalizes those fields without fabricating numbers. |
| `host-auth-snapshot.patch` | Read credential snapshots through native recovery/known-state semantics. Remove when upstream exposes an equivalent read-only snapshot RPC. |
| `host-account-catalog.patch` | Support local-only discovery of provider capabilities and listing one verified account per scheduled job, including exclusion of quarantined slots before model or renewal hooks. Remove when upstream supports targeted account listings. |
| `host-api-identity.patch` | Supply scoped API account identity separately from untouched native prompt inputs. Remove when native API registration supports the equivalent contract. |
| `checkin-status.patch` | Optional read-only status hook, native campaign scope and expected-scope binding. Remove when upstream supplies equivalent receipt evidence and mutation boundaries. |
| `zcode-binding.patch` | Optional target reauthorization and reward-context hooks; preserve device and reject stale/wrong identities before save. Remove when native contracts support these operations. |
| `loomy-models.patch` | Preserve live model metadata, reasoning levels and [native image routing](../docs/verification/2026-12-31-loomy-vision.md). Retire each change when upstream provides the same behavior. Recheck the served model before enabling image turns on another Loomy route. |
| `zcode-response.patch` | Await native JSON model naming before restoring tool names. Remove when upstream composes both transforms for gift JSON and SSE replies. |
| `workbuddy-usage.patch` | Give admitted routing refusals the exact requested account identity. Remove when upstream composes case-insensitive trace matching with free-window accounting. |
| `workbuddy-desktop-identity.patch` | Bind desktop reads and recovery to the saved UID/domain, while allowing same-account rotation. Remove when upstream enforces the same account boundary. |
| `model-quota-expiry.patch` | Preserve the expiring daily wallet amount and model-specific remaining quota. Remove when the provider returns both for all supported windows. |
| `host-claim-receipt.patch` | Preserve the provider’s confirmed credit expiry and whether a closed campaign dispatched a claim. Remove when the upstream host carries those receipt fields. |
| `trae-enterprise-billing.patch` | Keep a TRAE CN enterprise seat on its console, which bills the seat: its refusal stays with the seat, on v5 as on the v3 chat, and neither the consumer gateway (`4245`) nor v5's billing host (`5900000`, upstream `0.2.103`) is asked with the seat's token. The request loop is upstream's, edited in place since 2026-12-30; upstream's ask on the console's `llm_utils_chat` after v5's `401`, and its `403` while the console still reads the seat's allowance, are kept. Remove when upstream keeps a seat's refusals with the seat. |
| `workbuddy-renewal.patch` | Schedule renewal of browser-owned grants through the native host before an idle refresh grant is revoked. Remove when the provider and host expose the same renewal deadline. |
| `zcode-desktop-owner.patch` | Admit a desktop paid key only when its official regional account ID matches the selected user. Older unbound grants require confirmation through official sign-in. The functions that read ZCode's own credential store and settings go with it (`ownLocation` among them, with ZCode `0.1.89`'s reading of its v2 entries). Remove when upstream proves the same account ownership across cached profiles. |
| `zcode-installed-device.patch` | Reuse the installed desktop device on first browser authorization. Remove when upstream reads that device on this path. |
| `zcode-device-ownership.patch` | Match sign-ins under the native credential lock, bind browser and desktop grants to official devices, and reject conflicting active ownership. A sign-in lands on the account the plugin says is the same one (`auth.same`, which WorkBuddy declares by uid and enterprise, and Loomy since `0.1.22` by user id or an identical session), however that account is named, and an account added twice before goes with it; the account a sign-in was started for (`again`) is kept first. Upstream's host since `3c41eb6a` allocates and matches its own sign-ins and file imports under the same lock, and since `eeded8b33` counts the sign-ins saved at a key, so that a hook's save doesn't go over one made while the hook ran; the patch keeps one lock-scoped write that also checks the device binding and makes that count, so upstream's `settle` stays replaced. Revisit when upstream enforces equivalent binding rules. |
| `zcode-gift-units.patch` | Preserve the official gift unit, measured remaining amount and deadline. Remove when upstream keeps those fields and distinguishes a missing usage reading from zero. |
| `zcode-account-limit.patch` | Preserve the established limit of two simultaneous accounts using the native package setting. Revisit when the official service publishes a supported account concurrency policy. |
| `web-session-sign-in.patch` | Loomy's prompt for its website session (the `loomy_web_session` cookie its daily check-in runs on) says where a client with its own web view signs in (`webLogin`: the website's sign-in page and that cookie), and the host passes it on with the prompt. LoongPass opens that page in a private web view and fills the prompt with the cookie the site sets, so nobody has to copy it out of a browser; a typed value works as before. Remove when the pinned provider and host declare and pass the same sign-in page. |

Optional host hooks affect account management only. The native inference recovery
policy is preserved. Unknown reward writes remain durable: status reads cannot
infer receipt from balance alone. Only a matching official, bound campaign scope
can reconcile an uncertain generic claim. ZCode has one activity journal per
official region/UID across personal/team profiles and devices. Its richer
activity/captcha transaction remains a LoongPass feature.

The TRAE package now supplies settled per-turn billing directly. The build-only ZCode browser-authorization patch keeps encrypted desktop accounts on the official browser path. It is excluded from the installed runtime.

## Official desktop credential formats

ZCode enc:v2 desktop credentials are outside the adopted plugin's import
capabilities. The upstream plugin detects this format and directs the user to official browser authorization;
existing usable grants are preserved. LoongPass does not import internal official
cipher services, add OS key-store ownership, or raise the dormant native switch
version gate. See the 2026-11-12 upstream verification record.

## Migration and verification boundaries

Migration freezes and reads back the old private documents, prepares any required
native grants, retires old credential writers, then imports through the native
host. Retry preserves an already rotated native grant. Unknown legacy refresh
state is quarantined, and original backups stay available for rollback review.

Synthetic credentials and responses are used in repository tests. Tests do not
prove real quota receipt, a successful official-client account switch, or a
particular live model/client combination; those are recorded separately in the
verification documents. Keep real prompts/responses and all credentials outside
the repository.
