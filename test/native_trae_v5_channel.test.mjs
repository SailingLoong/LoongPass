// Trae CN's v5 channel. From 2026-12-26 Trae CN answers 4011 access_rejected [U002] to both of its
// v3 endpoints (llm_utils_chat and create_agent_task), while its own 3.4.44 app chats on
// POST /api/agent/v5/generate. Upstream TRAE 0.2.98 asks a Trae CN chat there first (v5bridge.mjs,
// magpie-plugins#2998), a host answering 404 still getting its v3 chat; 0.2.99 reads a v5 turn's
// cache read and credits from the record of the turn's own user_message_id (#3038); 0.2.100 asks a
// round that only reasoned, or whose bare-name tool call v5 refused, again (#3035); 0.2.101 asks an
// enterprise's built-in model on v5 of the seat's console (#3042); 0.2.106 asks a seat's presets on v5 of
// its console too, the console's chat after v5 turns the seat's token away, and answers 403 while the
// console still reads the seat's allowance (plugins#3086). The request loop these go through is
// LoongPass's (trae-enterprise-billing): an enterprise seat chats on its console and is asked of
// neither the personal gateway nor the agent task, and the console's refusal of a preset is not taken
// to v5's billing host. On a host without v5 the v3 paths are
// native_trae_agent_task.test.mjs's and native_trae_enterprise_billing.test.mjs's.
import { afterEach, expect, test } from 'bun:test';
import { TraeCNAuthPlugin, TraeGlobalAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { unseal, V3_PATH } from '../runtime/vendor/plugins/trae/agentv3.mjs';
import { V5_PATH } from '../runtime/vendor/plugins/trae/v5bridge.mjs';

const chatPath = '/api/agent/v3/llm_utils_chat', billPath = '/api/v1/commercial/get_session_usage', quotaPath = '/trae/gtm/tob/api/v1/config/get_personal_quota';
const billing = 'https://api5-normal.mchost.guru', personal = 'https://trae-api-cn.mchost.guru';
const enterprise = 'https://console.enterprise.trae.cn';
const auth = { type: 'oauth', access: 'fixture', uid: 'test-personal', expires: Date.UTC(2100, 0, 1) };
const seat = { ...auth, uid: 'test-seat', access: 'seat-access-token', host: enterprise, api: enterprise };
const limited = { code: 4011, message: 'limited' };
// what v5 answers a model asked as an agent it isn't listed for
const notThere = { code: 5900000, message: 'V5 request failed' };
// what Trae CN answers, since 2026-12-29, some enterprise seats' tokens on v5 and its chat
const signedOut = { code: 1001, message: "We're sorry, but we are not able to authenticate you." };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function events(rows) {
  const body = rows.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
// a v5 answer ending in its text; the v3 chat turning an account away
const said = text => events([['output_text_delta', { delta: text }], ['request_completion', { status: 'completed', finish_reason: 'stop' }]]);
const refusedByChat = () => events([['error', limited]]);
const noV5 = () => new Response(null, { status: 404 });
// the agent of a v5 request, as far as these cases read it
const agentOf = ({ config_name, model_name, config_source, is_custom_model, provider }) => ({ config_name, model_name, config_source, is_custom_model, provider });
const content = answer => JSON.parse(answer.text).choices[0].message.content;

// v5 answers /api/agent/v5/generate (text unless said), chatReply the v3 chat (4011 unless said) and
// taskReply the agent task (4011 unless said): each a function of the ask (its origin, headers and
// opened body) and of how many were made before it. models is the account's list under chat_v3, catalog the whole list.
// bill answers Trae's record of a session's use, a function of the request and of how many were
// read before it (no record unless said). quota answers the console's read of a seat's allowance (a 500
// unless said). order is the order of the v5, chat and task asks.
async function provider({ v5 = () => said('from v5'), chatReply = () => refusedByChat(), taskReply = () => refusedByChat(), bill, quota, models = [{ config_name: 'glm-5' }], catalog, Plugin = TraeCNAuthPlugin } = {}) {
  const v5s = [], chats = [], tasks = [], bills = [], others = [], order = [], catalogs = [], quotas = [];
  globalThis.fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    const headers = new Headers(init.headers);
    if (pathname === V5_PATH) {
      v5s.push({ origin, headers, body: JSON.parse(unseal(init.body, headers.get('x-request-pin'), headers.get('x-requested-at'))) });
      order.push(V5_PATH);
      return v5(v5s.at(-1), v5s.length);
    }
    if (pathname === quotaPath) {
      quotas.push({ origin });
      return quota ? quota(quotas.length) : new Response(null, { status: 500 });
    }
    if (String(input).endsWith(V3_PATH)) {
      tasks.push({ origin, body: JSON.parse(unseal(init.body, headers.get('x-request-pin'), headers.get('x-requested-at'))) });
      order.push(V3_PATH);
      return taskReply(tasks.length);
    }
    if (pathname === chatPath) {
      chats.push({ origin, body: init.body });
      order.push(chatPath);
      return chatReply(chats.length);
    }
    if (pathname === billPath) {
      const body = JSON.parse(init.body);
      bills.push({ origin, body });
      const reply = typeof bill === 'function' ? bill(body, bills.length) : bill;
      return reply instanceof Response ? reply : Response.json(reply ?? {}, { status: reply ? 200 : 404 });
    }
    // the plan read with the list (a personal account's: no pack)
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage') return Response.json({ user_entitlement_pack_list: [] });
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      catalogs.push(origin);
      return Response.json({ function_configs: catalog ?? [{ function: 'chat_v3', config_info_list: models }] });
    }
    others.push(pathname);
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await Plugin({ client: { auth: { set: async () => {} } } });
  // messages are the request's conversation, the one user turn of content unless said; a streamed
  // answer is read into its chunks; headers are added to the request (the conversation a chat.headers
  // hook names). The list is read first, as the host reads it before a chat.
  async function chat(record = auth, { model = 'glm-5', content = 'hello', messages = [{ role: 'user', content }], tools, stream = false, headers = {} } = {}) {
    await hooks.provider.models({ models: {} }, { auth: record });
    const loader = await hooks.auth.loader(async () => record);
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', headers, body: JSON.stringify({ model, messages, ...(stream ? { stream: true } : {}), ...(tools ? { tools } : {}) }),
    });
    const text = await response.text();
    let json;
    if (stream) json = text.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
    else {
      try { json = JSON.parse(text); } catch {}
    }
    return { status: response.status, signIn: response.headers.get('X-Magpie-Sign-In'), retryAfter: response.headers.get('retry-after'),
      type: response.headers.get('content-type'), text, json };
  }
  return { hooks, chat, v5s, chats, tasks, bills, others, order, catalogs, quotas };
}

test('TRAE CN asks a chat on v5 first, on the billing host, and answers with its text', async () => {
  const p = await provider({ v5: () => events([
    ['context_config', { context_id: 'ctx_1' }], ['reasoning_delta', { delta: 'hm ' }], ['output_text_delta', { delta: 'Hel' }],
    ['output_text_delta', { delta: 'lo' }], ['request_completion', { status: 'completed', finish_reason: 'stop' }],
  ]) });
  const answer = await p.chat();
  expect([answer.status, answer.signIn, content(answer)]).toEqual([200, 'renewed', 'Hello']);
  expect(answer.json.choices[0].message.reasoning_content).toBe('hm ');
  expect(p.v5s).toHaveLength(1);
  const [{ origin, headers, body }] = p.v5s;
  expect(origin).toBe(billing);
  // sealed as the agent task's is; v3's risk-control headers are not sent, the 3.4.44 app's are
  expect(headers.get('Authorization')).toBe('Cloud-IDE-JWT fixture');
  expect(headers.get('X-Request-Pin')).toMatch(/^[0-9a-f]{16}$/);
  expect(headers.get('X-Requested-At')).toMatch(/^\d+$/);
  expect([headers.get('x-app-version'), headers.get('x-app-version-code')]).toEqual(['3.4.44', '20261222']);
  expect([headers.get('X-Helios'), headers.get('X-Medusa')]).toEqual([null, null]);
  // one user message in the agent-run envelope, asked as solo_agent, the first of the functions
  expect(agentOf(body.run_context.agent)).toEqual({ config_name: 'glm-5', model_name: 'glm-5', config_source: 1, is_custom_model: false, provider: '' });
  expect(body.run_context.agent.agent_type).toBe('solo_agent');
  expect(body.history_id_list).toEqual([]);
  expect(body.input.user_message.messages).toEqual([{ type: 'text', text_content: 'User: hello' }]);
  expect(body.options.reasoning_effort_level).toBe('high');
  // neither the v3 chat nor the agent task is asked
  expect([p.chats, p.tasks, p.others]).toEqual([[], [], []]);
});

test('TRAE CN streams a v5 answer as it arrives', async () => {
  const p = await provider({ v5: () => events([['output_text_delta', { delta: 'Hel' }], ['output_text_delta', { delta: 'lo' }], ['request_completion', { status: 'completed', finish_reason: 'stop' }]]) });
  const answer = await p.chat(auth, { stream: true });
  expect([answer.status, answer.type]).toEqual([200, 'text/event-stream']);
  expect(answer.json.map(chunk => chunk.choices?.[0]?.delta?.content ?? '').join('')).toBe('Hello');
  expect(p.chats).toEqual([]);
});

test('a host answering 404 to v5 gets the v3 chat, and is asked of v5 once in a turn', async () => {
  const p = await provider({ v5: noV5, taskReply: () => events([['output', { response: 'from the task' }], ['turn_completion', { finish_reason: 'end_turn' }]]) });
  const answer = await p.chat();
  expect([answer.status, content(answer)]).toEqual([200, 'from the task']);
  expect(p.order).toEqual([V5_PATH, chatPath, V3_PATH]);
  expect(p.v5s[0].origin).toBe(billing);
  expect(p.chats[0].origin).toBe(personal);
  // within the hour after the task answered it goes first, as ever: v5 and the chat are not asked
  expect((await p.chat()).status).toBe(200);
  expect(p.order).toEqual([V5_PATH, chatPath, V3_PATH, V3_PATH]);
});

// A host without v5 goes on with its v3 chat as the plugin always has: a model the chat refuses as
// the function asked (1005) is asked there as the next one, in the plugin's own order, and of v5 no
// more in that turn
test('a host answering 404 to v5 is asked of it once in a turn, though the chat refuses the model as every function', async () => {
  const p = await provider({ v5: noV5, chatReply: () => Response.json({ code: 1005, message: 'not offered', extra: { plan: 2 } }, { status: 400 }) });
  const answer = await p.chat();
  expect([answer.status, JSON.parse(answer.text).error.message]).toEqual([403, "Trae CN: the model glm-5 is not available to this account's plan (Free) (code 1005, plan 2); model glm-5 asked through chat_v3, solo_work_lite, solo_agent, solo_agent_lite, solo_coder, builder_v3, builder on trae-api-cn.mchost.guru"]);
  expect(p.v5s).toHaveLength(1);
  expect(p.chats.map(ask => JSON.parse(ask.body).function)).toEqual(['chat_v3', 'solo_work_lite', 'solo_agent', 'solo_agent_lite', 'solo_coder', 'builder_v3', 'builder']);
  expect(p.tasks).toEqual([]);
});

test('TRAE CN asks v5 as solo_agent first, and a model it refuses there as the next function that lists it', async () => {
  const catalog = [{ function: 'chat_v3', config_info_list: [{ config_name: 'glm-5' }] }, { function: 'solo_agent', config_info_list: [{ config_name: 'glm-5' }] }];
  const p = await provider({ catalog, v5: ask => (ask.body.run_context.agent.agent_type === 'solo_agent' ? Response.json(notThere, { status: 500 }) : said('as chat_v3')) });
  const answer = await p.chat();
  expect([answer.status, content(answer)]).toEqual([200, 'as chat_v3']);
  expect(p.v5s.map(ask => ask.body.run_context.agent.agent_type)).toEqual(['solo_agent', 'chat_v3']);
  expect(p.chats).toEqual([]);
});

test('TRAE CN answers a model v5 refuses as every function with v5\'s own status, naming the host it was asked on', async () => {
  const catalog = [{ function: 'chat_v3', config_info_list: [{ config_name: 'glm-5' }] }, { function: 'solo_agent', config_info_list: [{ config_name: 'glm-5' }] }];
  const p = await provider({ catalog, v5: () => Response.json(notThere, { status: 500 }) });
  const answer = await p.chat();
  expect(answer.status).toBe(500);
  // the functions the plugin has always asked, solo_agent first
  expect(JSON.parse(answer.text).error.message).toEndWith('(code 5900000); model glm-5 asked through solo_agent, chat_v3, solo_work_lite, solo_agent_lite, solo_coder, builder_v3, builder on api5-normal.mchost.guru');
  expect(p.v5s).toHaveLength(7);
  // not a 4011: the v3 chat and the agent task are left alone
  expect([p.chats, p.tasks]).toEqual([[], []]);
});

// Trae's gate on the shape of a request (plugins#2998), now met on v5: 0.2.97's answer as on the v3 paths
test('TRAE CN answers v5\'s access_rejected as a limit waiting won\'t clear, and keeps the sign-in', async () => {
  const rejected = { code: 4011, message: 'access_rejected [U002]' };
  const saidText = 'Trae CN: access_rejected [U002] (code 4011): Trae CN answers this to requests that don\'t come from its own app, so it isn\'t a rate limit and waiting won\'t clear it. '
    + 'It has met every account reported since 2026-12-26 (plugins#2998): signing in again or another Trae CN account didn\'t help, and Trae\'s own app still worked. '
    + 'Use another provider\'s model here meanwhile.';
  for (const reply of [() => Response.json(rejected, { status: 403 }), () => events([['error', rejected]])]) {
    for (const stream of [false, true]) {
      const p = await provider({ v5: reply });
      const answer = await p.chat(auth, { stream });
      // 1800 is REFUSED_REST: half an hour, the answer says so itself
      expect([answer.status, answer.signIn, answer.retryAfter, answer.type]).toEqual([429, 'kept', '1800', 'application/json']);
      expect(JSON.parse(answer.text)).toEqual({ error: { message: saidText, type: 'rate_limit_error', code: null } });
      // the chat's refusal is asked of the agent task, as any 4011 is
      expect([p.v5s.length, p.chats.length, p.tasks.length]).toEqual([1, 0, 1]);
    }
  }
});

// Since 2026-12-29 the gate answers v5 for every account reported, while Trae's own desktop client
// chats on by the agent task, which still answers. So a personal account's chat goes v5, refused,
// then the task: asked with its tools padded to 16 (0.2.114, plugins#3140), and its answer is the
// chat's.
test('TRAE CN asks a personal account\'s chat, refused on v5, of the padded agent task, and answers with it', async () => {
  const rejected = { code: 4011, message: 'access_rejected [U002]' };
  const weather = { type: 'function', function: { name: 'weather', description: 'Get the weather',
    parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } };
  for (const stream of [false, true]) {
    const p = await provider({ v5: () => events([['error', rejected]]),
      taskReply: () => events([['output', { response: 'from the task' }], ['turn_completion', { finish_reason: 'end_turn' }]]) });
    const answer = await p.chat(auth, { tools: [weather], stream });
    expect([answer.status, answer.signIn]).toEqual([200, 'renewed']);
    expect(stream ? answer.json.map(chunk => chunk.choices?.[0]?.delta?.content ?? '').join('') : content(answer)).toBe('from the task');
    // v5, then the task; the v3 chat is not asked
    expect(p.order).toEqual([V5_PATH, V3_PATH]);
    const tools = p.tasks[0].body.mcp_tool_list[0].tools;
    expect([tools.length, tools[0].name, tools[1].name, tools[1].full_label]).toEqual([16, 'weather', '__trae_client_tool_slot_0', 'client___trae_client_tool_slot_0']);
    expect(p.tasks[0].body.available_tool_list).toHaveLength(16);
    expect(p.tasks[0].body.available_tool_list[0]).toBe('client_weather');
    // within the hour after the task answered it goes first, as ever: v5 is not asked
    expect((await p.chat(auth, { tools: [weather], stream })).status).toBe(200);
    expect(p.order).toEqual([V5_PATH, V3_PATH, V3_PATH]);
  }
});

test('TRAE CN answers a prompt v5 finds too long as a 400, streamed or not', async () => {
  for (const stream of [false, true]) {
    const p = await provider({ v5: () => events([['error', { code: 4026, message: 'no consumed history prefix available for compaction' }]]) });
    const answer = await p.chat(auth, { stream });
    expect([answer.status, answer.text]).toEqual([400, expect.stringContaining('no consumed history prefix')]);
    expect(p.chats).toEqual([]);
  }
});

// v5 routes by the agent a request is made as, and loads the client's tools itself: the model asks
// ToolSearch for them, the bridge answers with their schemas and the turn goes on to a
// DeferExecuteTool call, which comes back as the client's own tool call
test('TRAE CN answers v5\'s ToolSearch round and gives the client its DeferExecuteTool call as the tool call', async () => {
  const tools = [{ type: 'function', function: { name: 'weather', description: 'the weather of a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }];
  const p = await provider({ v5: (ask, n) => (n === 1
    ? events([
      ['context_config', { context_id: 'ctx_1' }], ['history', { history: { history_id: 'h1' } }],
      ['tool_call_delta', { tool_call_id: 'tc1', tool_name: 'ToolSearch', arguments_delta: '{"tool_names":["weather"]}' }],
      ['request_completion', { status: 'completed', finish_reason: 'tool_calls' }],
    ])
    : events([
      ['tool_call_delta', { tool_call_id: 'tc2', tool_name: 'DeferExecuteTool', arguments_delta: '{"toolName":"weather","params":{"city":"Paris"}}' }],
      ['request_completion', { status: 'completed', finish_reason: 'tool_calls' }],
    ])) });
  const answer = await p.chat(auth, { tools });
  expect(answer.status).toBe(200);
  const call = answer.json.choices[0].message.tool_calls[0];
  expect(call.function.name).toBe('weather');
  expect(JSON.parse(call.function.arguments)).toEqual({ city: 'Paris' });
  expect(p.v5s).toHaveLength(2);
  const [first, next] = p.v5s.map(ask => ask.body);
  // the tools ride as the client's deferred MCP tools, behind the two-step form; the list is padded
  // to 16 with placeholder slots (0.2.121: v5 refuses fewer than 10 entries with the 4011 [U002] it
  // gives an account it turns away)
  expect(first.run_context.capabilities.available_tool_list).toEqual(['ToolSearch', 'DeferExecuteTool',
    ...Array.from({ length: 14 }, (_, n) => `__trae_client_tool_slot_${n}`)]);
  // the placeholders are never declared among the tools the model could load
  expect(first.run_context.capabilities.mcp_tools[0].tools.map(t => t.name)).toEqual(['weather']);
  expect(first.run_context.capabilities.mcp_tool_names).toEqual({ client: ['weather'] });
  expect(first.input.user_message.messages[0].text_content).toContain('ToolSearch({"tool_names":["weather"]})');
  // the turn goes on in requests of its own, on the stream's context and history
  expect(next.context_id).toBe('ctx_1');
  expect(next.history_id_list).toEqual(['h1']);
  expect(next.input.tool_results.results[0]).toMatchObject({ tool_call_id: 'tc1', tool_name: 'ToolSearch', status: 'success' });
  expect(next.input.tool_results.results[0].content).toContain('## weather');
  expect([p.chats, p.tasks]).toEqual([[], []]);
});

// 0.2.121: a call to one of the placeholder slots is nothing the client could run, and is dropped,
// beside a real call or alone (the turn then ends a stop). Trae's own history would hold the dropped
// call with no result to answer it, so that turn isn't continued on its context: the client's next
// turn starts afresh from the transcript. A turn whose calls were all real is continued.
test('TRAE CN drops v5\'s call to a placeholder tool slot, and a turn holding one isn\'t continued on Trae\'s context', async () => {
  const weather = { type: 'function', function: { name: 'weather', description: 'the weather of a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } };
  const head = [['context_config', { context_id: 'ctx_s' }], ['history', { history: { history_id: 'h1' } }]];
  const end = ['request_completion', { status: 'completed', finish_reason: 'tool_calls' }];
  const through = (id, args) => ['tool_call_delta', { tool_call_id: id, tool_name: 'DeferExecuteTool', arguments_delta: JSON.stringify(args) }];
  const real = { toolName: 'weather', params: { city: 'Paris' } }, slot = { toolName: '__trae_client_tool_slot_3', params: {} };
  // the conversation a chat.headers hook names, so v5's turns of it are remembered between requests
  const session = { 'x-magpie-trae-session': 'slots' }, asked = { role: 'user', content: 'the weather in Paris?' };
  // v5 answers the conversation's first round as said, and its next with text
  const turn = async calls => {
    const p = await provider({ v5: (ask, n) => (n === 1 ? events([...head, ...calls.map(([id, args]) => through(id, args)), end]) : said('fine')) });
    const answer = await p.chat(auth, { tools: [weather], headers: session, messages: [asked] });
    expect(answer.status).toBe(200);
    return { p, choice: answer.json.choices[0] };
  };
  const followUp = (p, calls) => p.chat(auth, { tools: [weather], headers: session, messages: [asked,
    { role: 'assistant', content: '', ...(calls.length ? { tool_calls: calls } : {}) },
    ...calls.map(c => ({ role: 'tool', tool_call_id: c.id, content: '12 C' }))] });
  const results = ask => ask.body.input.tool_results?.results ?? [];
  // the slot alone: nothing goes to the client, and the turn ends a stop
  let { p, choice } = await turn([['tc1', slot]]);
  expect([choice.finish_reason, choice.message.tool_calls ?? null]).toEqual(['stop', null]);
  await followUp(p, []);
  expect([p.v5s[1].body.context_id, p.v5s[1].body.history_id_list, results(p.v5s[1])]).toEqual([undefined, [], []]);
  // the slot beside a real call: the real call alone goes out, and that turn isn't continued either
  ({ p, choice } = await turn([['tc1', slot], ['tc2', real]]));
  const calls = choice.message.tool_calls;
  expect([choice.finish_reason, calls.map(c => [c.function.name, c.function.arguments])]).toEqual(['tool_calls', [['weather', '{"city":"Paris"}']]]);
  await followUp(p, calls);
  expect([p.v5s[1].body.context_id, p.v5s[1].body.history_id_list, results(p.v5s[1])]).toEqual([undefined, [], []]);
  // a turn whose calls were all real is continued on its context, the result answering the call as v5 made it
  ({ p, choice } = await turn([['tc1', real]]));
  await followUp(p, choice.message.tool_calls);
  expect([p.v5s[1].body.context_id, p.v5s[1].body.history_id_list, results(p.v5s[1]).map(r => [r.tool_call_id, r.tool_name])]).toEqual(['ctx_s', ['h1'], [['tc1', 'DeferExecuteTool']]]);
});

// 0.2.120: a client with its own ToolSearch or DeferExecuteTool (Claude Code's tool search; WorkBuddy's,
// for the tools it defers) has a call to it passed on as it is, where a call to Trae's own is answered
// by the bridge: a call to a name the client declares is Trae's only by an argument only Trae's tool takes.
test('TRAE CN passes a client\'s own ToolSearch call on as its tool call, instead of taking it as Trae\'s discovery step', async () => {
  const own = { type: 'function', function: { name: 'ToolSearch', description: 'Find a tool', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } };
  const p = await provider({ v5: () => events([
    ['context_config', { context_id: 'ctx_1' }],
    ['tool_call_delta', { tool_call_id: 'tc1', tool_name: 'ToolSearch', arguments_delta: '{"query":"weather"}' }],
    ['request_completion', { status: 'completed', finish_reason: 'tool_calls' }],
  ]) });
  const answer = await p.chat(auth, { tools: [own] });
  expect(answer.status).toBe(200);
  const call = answer.json.choices[0].message.tool_calls[0];
  expect([answer.json.choices[0].finish_reason, call.function.name, JSON.parse(call.function.arguments)]).toEqual(['tool_calls', 'ToolSearch', { query: 'weather' }]);
  // v5 is asked once: the bridge answers no round of its own for a call that is the client's
  expect(p.v5s).toHaveLength(1);
});

test('TRAE CN asks a v5 round that only reasoned again on its context, at most three times', async () => {
  const p = await provider({ v5: () => events([
    ['context_config', { context_id: 'ctx_1' }], ['history', { history: { history_id: 'h1' } }],
    ['reasoning_delta', { delta: 'still thinking' }], ['request_completion', { status: 'completed', finish_reason: 'stop' }],
  ]) });
  const answer = await p.chat();
  expect(answer.status).toBe(200);
  expect(p.v5s).toHaveLength(4);
  const [first, ...again] = p.v5s.map(ask => ask.body);
  expect(first.context_id).toBeUndefined();
  for (const body of again) {
    expect(body.context_id).toBe('ctx_1');
    expect(body.history_id_list).toEqual(['h1']);
    expect(body.input.user_message.messages[0].text_content).toMatch(/reasoning only/i);
  }
  // nothing was written: the turn ends an empty stop
  expect([content(answer), answer.json.choices[0].finish_reason]).toEqual(['', 'stop']);
});

// a v5 turn's record is keyed by its own user_message_id: its conversation_id is made fresh for
// every request, so it names no record (0.2.99, plugins#3038)
test('TRAE CN reads a v5 turn\'s cache read and credits from the record of the turn\'s own user_message_id', async () => {
  const COUNT = { prompt_tokens: 2906, completion_tokens: 2, total_tokens: 2908, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let umid = '';
  const p = await provider({
    v5: ask => {
      umid = ask.body.turn.user_message_id;
      return events([['token_usage', COUNT], ['output_text_delta', { delta: 'OK' }], ['request_completion', { status: 'completed', finish_reason: 'stop' }]]);
    },
    bill: body => ({ code: 0, user_usage_group_by_session: {
      credits_float: body.session_id === umid ? 0.01 : 0,
      extra_info: body.session_id === umid
        ? { cache_read_token: 2816, cache_write_token: 0, cache_creation_input_tokens: 0, input_token: 2906, output_token: 2 }
        : { cache_read_token: 0, cache_write_token: 0, input_token: 0, output_token: 0 },
      model_name: body.session_id === umid ? 'GLM-5' : '',
    } }),
  });
  const answer = await p.chat();
  expect(answer.status).toBe(200);
  // the record's cache read and credits, where the stream's own count says 0
  expect(answer.json.usage.prompt_tokens_details).toEqual({ cached_tokens: 2816 });
  expect(answer.json.usage.credits).toBeCloseTo(0.01, 6);
  expect(umid).toMatch(/^[0-9a-f]{24}$/);
  expect(p.bills.map(read => read.body.session_id)).toEqual([umid]);
  expect(p.bills.map(read => read.origin)).toEqual([billing]);
});

// an enterprise's built-in model (config_source 2) is in its tenant's list, which v5's own host
// doesn't have: it is asked on v5 of the seat's console by its bare name with its config_source,
// is_custom_model and provider (plugins#3042)
const tenant = {
  config_name: 'AI/tenant-model', config_source: 2, is_custom_model: true, status: true, display_config: { display_name: 'tenant-model' },
  model_detail_list: [{ model_name: 'tenant-model', provider: 'volcengine', max_tokens: 8192 }],
};
const seatCatalog = [tenant, { config_name: 'glm-5' }];
const consoleV5 = ask => {
  const a = ask.body.run_context.agent;
  const known = seatCatalog.find(m => m.config_source === 2 && m.config_name === a.config_name);
  if (ask.origin !== enterprise || !known || a.config_source !== 2 || a.is_custom_model !== true || a.provider !== known.model_detail_list[0].provider) {
    return Response.json(notThere, { status: 500 });
  }
  return said("as the tenant's");
};

test('TRAE CN asks an enterprise seat\'s built-in model on v5 of its console, as the tenant\'s own', async () => {
  const p = await provider({ models: seatCatalog, v5: consoleV5 });
  const answer = await p.chat(seat, { model: 'AI/tenant-model' });
  expect([answer.status, content(answer)]).toEqual([200, "as the tenant's"]);
  expect(p.v5s.map(ask => ask.origin)).toEqual([enterprise]);
  expect(agentOf(p.v5s[0].body.run_context.agent)).toEqual({ config_name: 'AI/tenant-model', model_name: 'AI/tenant-model', config_source: 2, is_custom_model: true, provider: 'volcengine' });
  expect(p.v5s[0].headers.get('Authorization')).toBe('Cloud-IDE-JWT seat-access-token');
  // the seat's list is read from its console, as ever; neither v3 endpoint is asked
  expect(p.catalogs).toEqual([enterprise]);
  expect([p.chats, p.tasks, p.others]).toEqual([[], [], []]);
});

// A preset on a seat is asked on v5 of its console, as Trae's own client asks it (0.2.106): the console
// bills the seat pool, v5's own billing host the login's own credits. (Until 0.2.97 the seat's v3 chat
// was asked on its console, whatever the model; 0.2.97 to 0.2.105 asked a preset on v5's own host.)
test('TRAE CN asks an enterprise seat\'s preset on v5 of its console, and the seat of neither the personal gateway nor the agent task', async () => {
  const p = await provider({ models: seatCatalog, v5: ask => (ask.origin === enterprise ? said('a preset') : Response.json(notThere, { status: 500 })) });
  const answer = await p.chat(seat);
  expect([answer.status, content(answer)]).toEqual([200, 'a preset']);
  expect(p.v5s.map(ask => ask.origin)).toEqual([enterprise]);
  expect(agentOf(p.v5s[0].body.run_context.agent)).toEqual({ config_name: 'glm-5', model_name: 'glm-5', config_source: 1, is_custom_model: false, provider: '' });
  expect(p.v5s[0].headers.get('Authorization')).toBe('Cloud-IDE-JWT seat-access-token');
  expect(p.catalogs).toEqual([enterprise]);
  expect([p.chats, p.tasks, p.others]).toEqual([[], [], []]);
});

// The console's refusal of a preset stays with the seat, as its 4245 does. Upstream 0.2.106 asks such a
// preset on v5's billing host once, and there first for an hour after; that host bills the login's own
// credits, which is what trae-enterprise-billing keeps from a seat.
test('TRAE CN keeps the console\'s refusal of a seat\'s preset: it is not asked on v5\'s billing host', async () => {
  const p = await provider({ models: seatCatalog, v5: ask => (ask.origin === enterprise ? Response.json(notThere, { status: 500 }) : said("on the login's credits")) });
  for (let i = 0; i < 2; i++) {
    const answer = await p.chat(seat);
    expect(answer.status).toBe(500);
    expect(JSON.parse(answer.text).error.message).toEndWith('(code 5900000); model glm-5 asked through solo_agent, chat_v3, solo_work_lite, solo_agent_lite, solo_coder, builder_v3, builder on console.enterprise.trae.cn');
  }
  // every ask of both requests went to the console, each function once: none reached the billing host,
  // which would have answered
  expect(p.v5s).toHaveLength(14);
  expect(p.v5s.every(ask => ask.origin === enterprise)).toBe(true);
  expect([p.chats, p.tasks, p.others]).toEqual([[], [], []]);
});

// Since 2026-12-29 Trae CN turns some enterprise seats' tokens away on v5 (401, code 1001) while the
// console's llm_utils_chat still answers them (plugins#3086): 0.2.106 asks the chat there once, and
// there first for an hour after
test('TRAE CN asks a seat v5 turns away as signed out on its console\'s llm_utils_chat, and there first for an hour', async () => {
  const catalog = [tenant, { config_name: 'glm-5' }, { config_name: 'kimi-k2' }];
  const p = await provider({ models: catalog, v5: ask => (ask.body.run_context.agent.config_name === 'kimi-k2' ? said('as kimi') : Response.json(signedOut, { status: 401 })), chatReply: () => events([['output', { response: 'from the chat' }], ['done', {}]]) });
  const answer = await p.chat(seat);
  expect([answer.status, answer.signIn, content(answer)]).toEqual([200, 'renewed', 'from the chat']);
  // v5 on the console, then the console's own chat; of no other host
  expect(p.order).toEqual([V5_PATH, chatPath]);
  expect([...p.v5s, ...p.chats].map(ask => ask.origin)).toEqual([enterprise, enterprise]);
  // for the hour the model is asked on the chat first: v5 is not asked again
  expect((await p.chat(seat)).status).toBe(200);
  expect(p.order).toEqual([V5_PATH, chatPath, chatPath]);
  // a model that wasn't answered there goes to v5 first, as before
  const kimi = await p.chat(seat, { model: 'kimi-k2' });
  expect([kimi.status, content(kimi)]).toEqual([200, 'as kimi']);
  expect(p.order.slice(3)).toEqual([V5_PATH]);
});

// Where the console's chat answered before and doesn't now, the next request asks v5 first again
test('TRAE CN asks v5 first again when the console\'s chat that answered a seat stops answering', async () => {
  let chatAnswers = true;
  const p = await provider({ models: seatCatalog, v5: () => Response.json(signedOut, { status: 401 }), chatReply: () => (chatAnswers ? events([['output', { response: 'from the chat' }], ['done', {}]]) : Response.json(signedOut, { status: 401 })) });
  expect((await p.chat(seat)).status).toBe(200);
  expect(p.order).toEqual([V5_PATH, chatPath]);
  chatAnswers = false;
  expect((await p.chat(seat)).status).toBe(401);
  // asked on the chat only, as the hour says, and turned away
  expect(p.order).toEqual([V5_PATH, chatPath, chatPath]);
  expect((await p.chat(seat)).status).toBe(401);
  // v5 first again, as at the start, then the chat
  expect(p.order.slice(3)).toEqual([V5_PATH, chatPath]);
});

// Turned away everywhere, the seat's sign-in may still be good: the console reads its allowance with
// the same token. The answer is then a 403, not a 401, and the sign-in is not marked for a new one
// (0.2.104, plugins#3086): Trae refuses the account's chats, and signing in again changes nothing
test('TRAE CN answers a seat turned away everywhere with a 403 while its console still reads its allowance, and keeps the sign-in', async () => {
  const p = await provider({ models: seatCatalog, v5: () => Response.json(signedOut, { status: 401 }), chatReply: () => Response.json(signedOut, { status: 401 }), quota: () => Response.json({ code: 0, message: 'success', user_model_quota: {} }) });
  const answer = await p.chat(seat);
  expect([answer.status, answer.signIn]).toEqual([403, 'renewed']);
  const said = JSON.parse(answer.text).error.message;
  expect(said).toContain("Trae CN refuses this enterprise account's chats");
  expect(said).toContain('code 1001');
  expect(said).toContain("signing in again doesn't help");
  // the allowance is read on the console, as the seat's token; each of v5 and its chat is asked once
  expect(p.quotas.map(read => read.origin)).toEqual([enterprise]);
  expect(p.order).toEqual([V5_PATH, chatPath]);
  expect(p.tasks).toEqual([]);
});

// Nothing then says the refusal is wrong: the seat is marked for a new sign-in, as any 401 does
for (const [name, reply] of [
  ['turns its allowance away too', () => Response.json(signedOut, { status: 401 })],
  ["can't read its allowance", () => new Response(null, { status: 500 })],
]) {
  test(`TRAE CN marks a seat turned away everywhere as signed out when its console ${name}`, async () => {
    const p = await provider({ models: seatCatalog, v5: () => Response.json(signedOut, { status: 401 }), chatReply: () => Response.json(signedOut, { status: 401 }), quota: reply });
    const answer = await p.chat(seat);
    expect([answer.status, answer.signIn]).toEqual([401, 'expired']);
    expect(JSON.parse(answer.text).error.message).toContain('sign in again');
    expect(p.tasks).toEqual([]);
  });
}

// the refusal of a seat's console (4245) stays with the seat: the request loop is LoongPass's, and
// keeps an enterprise seat on its console, v5 as v3
const refusal = { code: 4245, message: 'seat permission denied' };
for (const [name, reply, status] of [
  ['an HTTP error', () => Response.json(refusal, { status: 400 }), 400],
  ['a stream error', () => events([['error', refusal]]), 502],
]) {
  test(`TRAE CN keeps an enterprise seat on its console's v5 after a 4245 ${name}`, async () => {
    const p = await provider({ models: seatCatalog, v5: reply });
    for (let i = 0; i < 2; i++) {
      const answer = await p.chat(seat, { model: tenant.config_name });
      expect([answer.status, answer.text]).toEqual([status, expect.stringContaining('4245')]);
      // a v5 refusal names the host it was asked on
      expect(JSON.parse(answer.text).error.message).toEndWith('enterprise built-in model AI/tenant-model asked through solo_agent on console.enterprise.trae.cn');
    }
    expect(p.v5s.map(ask => ask.origin)).toEqual([enterprise, enterprise]);
    expect([p.chats, p.tasks]).toEqual([[], []]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
  });
}

test('TRAE CN answers a seat\'s access_rejected from its console\'s v5 as any account\'s, and asks of no agent task', async () => {
  const rejected = { code: 4011, message: 'access_rejected [U002]' };
  const p = await provider({ models: seatCatalog, v5: () => Response.json(rejected, { status: 403 }) });
  const answer = await p.chat(seat, { model: tenant.config_name });
  expect([answer.status, answer.signIn, answer.retryAfter]).toEqual([429, 'kept', '1800']);
  expect(JSON.parse(answer.text).error.message).toStartWith('Trae CN: access_rejected [U002] (code 4011)');
  // a personal sign-in's 4011 is asked of the agent task; a seat's stays on its console
  expect(p.v5s.map(ask => ask.origin)).toEqual([enterprise]);
  expect([p.chats, p.tasks]).toEqual([[], []]);
});

test('a console without v5 gets its seat\'s v3 chat, on the console', async () => {
  const p = await provider({ models: seatCatalog, v5: noV5, chatReply: () => events([['error', refusal]]) });
  const answer = await p.chat(seat, { model: tenant.config_name });
  expect([answer.status, answer.text]).toEqual([502, expect.stringContaining('4245')]);
  expect(p.order).toEqual([V5_PATH, chatPath]);
  expect([...p.v5s, ...p.chats].map(ask => ask.origin)).toEqual([enterprise, enterprise]);
  expect(p.tasks).toEqual([]);
});

// nor is the next ask of a reply Trae cut: it goes on from its v3 chat
test("a console without v5 gets a seat's reply Trae cut continued by its v3 chat, and is asked of v5 once in the turn", async () => {
  const cut = events([['output', { response: 'part one, ' }], ['done', { usage: { completion_tokens: 2000 }, finish_reason: 'length' }]]);
  const rest = events([['output', { response: 'and part two' }], ['done', { finish_reason: 'stop' }]]);
  let asks = 0;
  const p = await provider({ models: seatCatalog, v5: noV5, chatReply: () => (++asks === 1 ? cut : rest) });
  const answer = await p.chat(seat, { model: tenant.config_name });
  expect([answer.status, content(answer), answer.json.choices[0].finish_reason]).toEqual([200, 'part one, and part two', 'length']);
  expect(p.order).toEqual([V5_PATH, chatPath, chatPath]);
  expect(p.v5s).toHaveLength(1);
  expect([...p.v5s, ...p.chats].map(ask => ask.origin)).toEqual([enterprise, enterprise, enterprise]);
  // the next ask carries the text so far and goes on from it
  expect(JSON.parse(p.chats[1].body).messages[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'part one, ' }] });
});

// and with v5 on the console, the next ask goes on from v5 of the console too, not from v5's own
// billing host, which bills the login's credits rather than the seat pool (trae-enterprise-billing)
test('a console with v5 gets a seat\'s reply Trae cut continued by v5 of the console', async () => {
  const cut = events([['output_text_delta', { delta: 'part one, ' }], ['token_usage', { prompt_tokens: 10, completion_tokens: 2000 }],
    ['request_completion', { status: 'completed', finish_reason: 'stop' }]]);
  let asks = 0;
  const p = await provider({ models: seatCatalog, v5: ask => (ask.origin === enterprise ? (++asks === 1 ? cut : said('and part two')) : Response.json(notThere, { status: 500 })) });
  const answer = await p.chat(seat, { model: tenant.config_name });
  expect([answer.status, content(answer), answer.json.choices[0].finish_reason]).toEqual([200, 'part one, and part two', 'length']);
  // both asks of the console, the second carrying the text so far as the assistant's; no v3
  // endpoint is asked
  expect(p.v5s.map(ask => ask.origin)).toEqual([enterprise, enterprise]);
  const carried = p.v5s[1].body.input.user_message.messages[0].text_content;
  expect([p.v5s[0].body.input.user_message.messages[0].text_content, typeof carried === 'string' && carried.startsWith('User: hello\n\nAssistant: part one,\n\nUser: ')])
    .toEqual(['User: hello', true]);
  expect([p.chats, p.tasks]).toEqual([[], []]);
});

test('Trae Global is not asked on v5', async () => {
  const p = await provider({ Plugin: TraeGlobalAuthPlugin, chatReply: () => events([['output', { response: 'from the v3 chat' }], ['done', {}]]) });
  const answer = await p.chat({ ...auth, uid: 'test-global' });
  expect([answer.status, content(answer)]).toEqual([200, 'from the v3 chat']);
  expect([p.v5s.length, p.chats.length, p.tasks.length]).toEqual([0, 1, 0]);
});

