// From 2026-12-21 Trae CN answers 4011 to every llm_utils_chat of some accounts, on every model and
// device, while its own client chats on as a SOLO agent. Upstream 0.2.83 asks such an account's chat
// of Trae CN's agent task (create_agent_task) as the client does (magpie-plugins#2204); 0.2.84 asks
// a model named with -max under that name; 0.2.85 lets the task's refusal of a request go out as
// Trae's answer instead of the chat's 4011; 0.2.92 puts a turn's inline pictures in Trae's store and
// asks the task with their ids, a picture left unuploaded staying with the chat (plugins#2836);
// 0.2.93 reads what the task's turn used from the record of the task's own session (plugins#2904);
// 0.2.94 ends the note that listed the tools at the end of the prompt (#2956); by 0.2.95 Trae's own
// agent loop stays out of the answer (#2965, #2966), a call the model wrote as text is read back as
// the call, and a declared tool is found under a name in any letters; 0.2.96 leads the prompt with
// the system prompt (#3011); 0.2.97 answers access_rejected as a limit waiting won't clear (#2998);
// 0.2.98 asks a Trae CN chat on v5 first (v5bridge.mjs), a host answering 404 there still getting its
// v3 chat (plugins#2998). The task is asked in agentv3.mjs. From 2026-12-29 the task answers 403
// 4011 access_rejected to a request whose available_tool_list holds fewer than 10 entries, so
// 0.2.114 pads the task's tools to 16 with placeholders (plugins#3140) and drops a call to one.
// These cases run on a host without v5 (it
// answers 404 there, as the fake of upstream's own v3 cases does); v5 itself is
// native_trae_v5_channel.test.mjs's.
import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { TraeCNAuthPlugin, TraeGlobalAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { _internal as trae } from '../runtime/vendor/plugins/trae/index.mjs';
import { unseal, V3_INPUT_MAX, V3_PATH, v3InputSize } from '../runtime/vendor/plugins/trae/agentv3.mjs';

const chatPath = '/api/agent/v3/llm_utils_chat';
// where Trae CN's own app chats (v5bridge.mjs, 0.2.98): a host without v5 answers 404 there
const v5Path = '/api/agent/v5/generate';
// where Trae is asked for a place to put a picture, and told it is there; and where its record of
// a session's use is read
const placePath = '/api/ide/v1/get_resource_upload_url', therePath = '/api/ide/v1/commit_resource_upload_result';
const billPath = '/api/v1/commercial/get_session_usage';
const billing = 'https://api5-normal.mchost.guru', storeHost = 'https://store.example';
const auth = { type: 'oauth', access: 'fixture', uid: 'test-personal', expires: Date.UTC(2100, 0, 1) };
const limited = { code: 4011, message: 'limited' };
const refused = { code: 4001, message: 'config item is empty' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function events(rows) {
  const body = rows.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

// the chat turning an account away with 4011, and the agent task answering text
const refusedByChat = () => events([['error', limited]]);
// a host without v5: it answers 404 there, and gets the v3 chat
const noV5 = () => new Response(null, { status: 404 });
const taskAnswer = text => events([['output', { response: text }], ['turn_completion', { finish_reason: 'end_turn' }]]);

// The task's tools are padded to 16 (0.2.114): after the client's own tools come placeholders, named
// __trae_client_tool_slot_N. Trae's own listing names each as client_<slot> (full_label), and the
// description tells the model to leave them alone.
const SLOTS = Array.from({ length: 16 }, (_, n) => `__trae_client_tool_slot_${n}`);
const slot = name => ({ name, full_label: `client_${name}`, description: '预留槽位，仅供协议对齐，不提供任何功能，禁止调用。',
  input_schema: '{"type":"object","properties":{}}' });
// padded is the client's tools followed by as many placeholders as bring the list to 16, and
// paddedNames their names
const padded = (...tools) => [...tools, ...SLOTS.slice(0, 16 - tools.length).map(slot)];
const paddedNames = (...names) => [...names, ...SLOTS.slice(0, 16 - names.length)];

// imageStore is Trae's store for a turn's pictures (0.2.92): asked for a place, it names one on its
// own host with the key that takes the picture there; told the picture is there, it may rename it.
// Each picture gets the next place. put answers the picture's upload, there the telling.
function imageStore({ put = () => new Response(null, { status: 200 }), there = () => Response.json({ Result: { success_oids: [] } }) } = {}) {
  const calls = { place: [], put: [], there: [] };
  let places = 0;
  const handle = async (input, init) => {
    const { origin, pathname } = new URL(input);
    const headers = new Headers(init.headers);
    if (origin === storeHost) {
      calls.put.push({ pathname, headers, bytes: Buffer.from(init.body).toString('base64') });
      return put();
    }
    const body = JSON.parse(init.body);
    if (pathname === placePath) {
      calls.place.push({ origin, headers, body });
      return Response.json({ session_key: 'sk', store_infos: [{ auth: `key-${++places}`, store_uri: `store/${places}` }], upload_hosts: [storeHost] });
    }
    calls.there.push({ origin, headers, body });
    return there();
  };
  return { calls, handle };
}
const PIXEL = 'data:image/png;base64,';
// a user's turn asking about a picture; the picture here is the first nine bytes of a PNG
const asking = url => [{ type: 'text', text: 'what colour?' }, { type: 'image_url', image_url: { url } }];
const sees = { model: 'doubao-seed-1.8', content: asking(PIXEL + 'iVBORw0KGgox') };

// The chat answers chatReply (4011 unless said) and the agent task taskReply; every request of
// either is kept, the task's body unsealed. With a store, pictures are taken (their calls kept
// there); with bill, Trae's record of a session's use answers it, a function of the request and of
// how many were made before it. order is the order everything was asked in. v5Reply answers
// /api/agent/v5/generate (404 unless said), each ask of it kept.
async function provider(taskReply, { chatReply = refusedByChat, v5Reply = noV5, models, Plugin = TraeCNAuthPlugin, store = null, bill = null } = {}) {
  const chats = [], tasks = [], others = [], bills = [], order = [], v5s = [];
  globalThis.fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    if (store && (pathname === placePath || pathname === therePath || origin === storeHost)) {
      order.push(origin === storeHost ? `PUT ${pathname}` : pathname);
      return store.handle(input, init);
    }
    if (bill && pathname === billPath) {
      const body = JSON.parse(init.body);
      bills.push({ origin, headers: new Headers(init.headers), body });
      order.push(billPath);
      // bill is Trae's record of the session's use, or a function giving it
      const reply = typeof bill === 'function' ? bill(body, bills.length) : bill;
      return reply instanceof Response ? reply : Response.json(reply);
    }
    if (pathname === v5Path) {
      v5s.push({ origin, headers: new Headers(init.headers) });
      order.push(v5Path);
      return v5Reply();
    }
    if (String(input).endsWith(V3_PATH)) {
      // recorded whatever its host: Trae Global has no billing host to ask it on
      const headers = new Headers(init.headers);
      const pin = headers.get('x-request-pin'), asked = headers.get('x-requested-at');
      tasks.push({ origin, headers, body: JSON.parse(unseal(init.body, pin, asked)) });
      order.push(V3_PATH);
      return taskReply();
    }
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      return Response.json({ function_configs: [{ function: 'chat_v3', config_info_list: models ?? [{ config_name: 'glm-5' }] }] });
    }
    if (pathname === chatPath) {
      chats.push({ origin, device: new Headers(init.headers).get('x-device-id') });
      order.push(chatPath);
      return chatReply();
    }
    others.push(pathname);
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await Plugin({ client: { auth: { set: async () => {} } } });
  // messages are the request's conversation, the one user turn of content unless said; a streamed
  // answer is read into its chunks
  async function chat(record = auth, { model = 'glm-5', content = 'hello', messages = [{ role: 'user', content }], tools, toolChoice, stream = false } = {}) {
    const loader = await hooks.auth.loader(async () => record);
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', body: JSON.stringify({ model, messages, ...(stream ? { stream: true } : {}),
        ...(tools ? { tools } : {}), ...(toolChoice !== undefined ? { tool_choice: toolChoice } : {}) }),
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
  const counts = () => [chats.length, tasks.length];
  return { hooks, chat, chats, tasks, others, bills, order, v5s, counts };
}

test('TRAE CN asks a personal sign-in\'s 4011 of its agent task, as the account\'s chat device, and answers with the task\'s reply', async () => {
  const p = await provider(() => taskAnswer('from the task'));
  const answer = await p.chat();
  expect(answer.status).toBe(200);
  expect(answer.signIn).toBe('renewed');
  expect(JSON.parse(answer.text).choices[0].message.content).toBe('from the task');
  // the chat first, on the personal gateway; then the task, on the billing host
  expect(p.chats.map(c => c.origin)).toEqual(['https://trae-api-cn.mchost.guru']);
  expect(p.tasks).toHaveLength(1);
  const [{ origin, headers, body }] = p.tasks;
  expect(origin).toBe('https://api5-normal.mchost.guru');
  const device = trae.chatDevice(auth, trae.SITES['trae-cn']);
  expect(device.deviceId).toMatch(/^[1-9]\d{14}$/);
  expect(device.machineId).toMatch(/^[0-9a-f]{64}$/);
  expect(headers.get('Authorization')).toBe('Cloud-IDE-JWT fixture');
  expect(headers.get('User-Agent')).toBe('TraeClient/TTNet');
  expect(headers.get('App-Version')).toBe('3.4.38');
  expect(headers.get('X-Device-Id')).toBe(device.deviceId);
  expect(headers.get('X-Machine-Id')).toBe(device.machineId);
  expect(headers.get('X-Request-Pin')).toMatch(/^[0-9a-f]{16}$/);
  expect(headers.get('X-Requested-At')).toMatch(/^\d+$/);
  // the sealed task carries the account's own token and device, the chat as one prompt, and the model;
  // with no tool of the client's, its tool list is the 16 placeholders
  expect(body).toMatchObject({
    agent_version: 'v3', config_name: 'glm-5', model_name: 'glm-5', config_source: 1,
    user_id: 'test-personal', device_id: device.deviceId, extra: { auth_token: 'fixture' },
    mcp_tool_list: [{ server_name: 'client', defer_loading_server_name: 'client', tools: SLOTS.map(slot) }],
    mcp_tool_name: { client: SLOTS }, available_tool_list: SLOTS.map(name => `client_${name}`), raw_rules: [],
  });
  expect(body.user_input.messages.map(m => m.text_content)).toEqual(['User: hello']);
  expect(JSON.parse(body.render_context.variables).input).toBe('User: hello');
  expect(p.others).toEqual([]);
});

test('TRAE CN asks the agent task first for an hour after it answered, then the chat again', async () => {
  const p = await provider(() => taskAnswer('from the task'));
  expect((await p.chat()).status).toBe(200);
  expect((await p.chat()).status).toBe(200);
  expect(p.counts()).toEqual([1, 2]);
  const t0 = Date.now();
  try {
    // an hour on, the chat is asked first again: still 4011, so the task answers again
    setSystemTime(new Date(t0 + 61 * 60_000));
    expect((await p.chat()).status).toBe(200);
    expect(p.counts()).toEqual([2, 3]);
  } finally {
    setSystemTime();
  }
});

for (const [name, reply, status] of [
  ['an HTTP error', () => Response.json(refused, { status: 400 }), 400],
  ['a business error', () => Response.json(refused), 502],
  ['a stream error', () => events([['error', refused]]), 502],
]) {
  test(`TRAE CN answers the agent task's ${name} for the request as Trae's answer, not as the chat's 4011`, async () => {
    const p = await provider(reply);
    const said = "Trae CN: config item is empty (code 4001); asked of Trae CN's agent task as glm-5, since llm_utils_chat answers this account 4011 (limited)";
    for (let i = 0; i < 2; i++) {
      const answer = await p.chat();
      expect(answer.status).toBe(status);
      expect(answer.signIn).toBe('kept');
      expect(JSON.parse(answer.text).error.message).toBe(said);
    }
    // The task's refusal was of the request, not the account: nothing is held, and each chat asks
    // the chat first again, then the task.
    expect(p.counts()).toEqual([2, 2]);
  });
}

test('TRAE CN keeps the chat\'s 4011 when the agent task refuses the account as the chat did', async () => {
  const p = await provider(() => events([['error', limited]]));
  const answer = await p.chat();
  expect(answer.status).toBe(429);
  expect(JSON.parse(answer.text).error.message).toBe('Trae CN: limited (code 4011)');
  expect(p.counts()).toEqual([1, 1]);
  // not an answer: the next chat asks the chat first again
  expect((await p.chat()).status).toBe(429);
  expect(p.counts()).toEqual([2, 2]);
});

// Upstream 0.2.92 (plugins#2836): Trae's client puts a turn's pictures in Trae's store before it
// asks its agent task, and names them by the id the store gives, so a turn with an inline picture
// is asked of the task too. Before, such a turn was left to llm_utils_chat, which takes the picture
// in the message as it is. Since 0.2.98 the picture goes up once, before the chat's first ask (v5's),
// by the device that asks; the task then takes it by the id it got.
test('TRAE CN puts a turn\'s inline picture in Trae\'s store as the account, then asks the agent task with its id', async () => {
  const store = imageStore({ there: () => Response.json({ data: { results: [{ override_resource_id: 'renamed' }] } }) });
  const p = await provider(() => taskAnswer('from the task'), { store });
  const answer = await p.chat(auth, sees);
  expect(answer.status).toBe(200);
  expect(JSON.parse(answer.text).choices[0].message.content).toBe('from the task');
  // the picture up first; v5 without it answering; the chat; the task once Trae is told so
  expect(p.order).toEqual([placePath, 'PUT /store/1', therePath, v5Path, chatPath, V3_PATH]);
  const [place] = store.calls.place;
  expect(place.origin).toBe(billing);
  // asked as the device that asks v5, a plain JSON call: no sealed body, so no pin
  expect(place.headers.get('Authorization')).toBe('Cloud-IDE-JWT fixture');
  expect(place.headers.get('Accept')).toBe('application/json');
  expect(place.headers.get('X-Request-Pin')).toBeNull();
  expect(place.headers.get('X-Device-Id')).toBe(p.v5s[0].headers.get('x-device-id'));
  expect(p.v5s).toHaveLength(1);
  expect(place.body.targets[0]).toMatch(/^[0-9a-f-]{36}\.png$/);
  expect(place.body.biz_type).toBe('image');
  // the picture goes to the store's own host with the key Trae gave for its place, never the account's token
  const [put] = store.calls.put;
  expect(put.pathname).toBe('/store/1');
  expect(put.bytes).toBe('iVBORw0KGgox');
  expect(put.headers.get('Authorization')).toBe('key-1');
  expect(put.headers.get('Content-Type')).toBe('image/png');
  // the CRC-32 of those nine bytes, as eight hex digits
  expect(put.headers.get('Content-CRC32')).toBe('521d8f4f');
  expect(put.headers.get('X-Cloudide-Token')).toBeNull();
  expect(store.calls.there[0].body).toEqual({ oids: ['store/1'], success_oids: ['store/1'], session_key: 'sk', biz_type: 'image' });
  // the task takes the picture by the id Trae renamed it to, in the prompt's order
  const prompt = 'User: what colour?\n[Image #1]';
  const body = p.tasks[0].body;
  expect(body.user_input.messages).toEqual([{ type: 'text', text_content: prompt }, { type: 'image', image_id: 'renamed' }]);
  expect(JSON.parse(body.query)).toEqual([{ type: 'text', data: { content: prompt } }, { type: 'image', data: { image_id: 'renamed' } }]);
  expect(JSON.parse(body.render_context.variables).input).toBe(prompt);
  // the same picture again within the hour goes by the id it has: put up once, the task asked again
  expect((await p.chat(auth, sees)).status).toBe(200);
  expect(store.calls.place).toHaveLength(1);
  expect(p.tasks).toHaveLength(2);
  expect(p.tasks[1].body.user_input.messages[1]).toEqual({ type: 'image', image_id: 'renamed' });
  // the id is the account's own: another account's turn puts the same picture up again
  expect((await p.chat({ ...auth, uid: 'test-personal-2' }, sees)).status).toBe(200);
  expect(store.calls.place).toHaveLength(2);
  expect(p.tasks).toHaveLength(3);
  expect(p.tasks[2].body.user_input.messages[1]).toEqual({ type: 'image', image_id: 'renamed' });
  expect(p.others).toEqual([]);
});

test('TRAE CN names the picture as Trae renamed it, or by its place when Trae doesn\'t say: a telling that fails doesn\'t undo the upload', async () => {
  for (const [picture, there, id] of [
    ['iVBORw0KGgoy', () => Response.json({ data: { results: [{ override_resource_id: 'renamed' }] } }), 'renamed'],
    ['iVBORw0KGgoz', () => new Response('down', { status: 503 }), 'store/1'],
  ]) {
    const store = imageStore({ there });
    const p = await provider(() => taskAnswer('from the task'), { store });
    expect((await p.chat(auth, { ...sees, content: asking(PIXEL + picture) })).status).toBe(200);
    expect(p.tasks[0].body.user_input.messages[1]).toEqual({ type: 'image', image_id: id });
  }
});

test('TRAE CN leaves a turn whose picture can\'t go up with the chat, and the task stays first for the account', async () => {
  // a linked picture and one in a kind the upload doesn't take are not uploaded; the store refuses the third
  const store = imageStore({ put: () => new Response('no', { status: 403 }) });
  const p = await provider(() => taskAnswer('from the task'), { store });
  expect((await p.chat()).status).toBe(200);
  expect(p.counts()).toEqual([1, 1]);
  for (const content of [
    asking('https://example.com/a.png'), asking('data:image/svg+xml;base64,PHN2Zz4='), asking(PIXEL + 'iVBORw0KGgo0'),
  ]) {
    const answer = await p.chat(auth, { ...sees, content });
    expect(answer.status).toBe(429);
    expect(JSON.parse(answer.text).error.message).toBe('Trae CN: limited (code 4011)');
  }
  // the chat took each, and the task was asked of none of them: a task not asked says nothing of
  // whether it still answers the account, so the hour in which it goes first is not ended
  expect(p.chats).toHaveLength(4);
  expect(p.tasks).toHaveLength(1);
  // the picture was put up for twice: once before v5 is asked (0.2.98), once more by the chat
  expect(store.calls.place).toHaveLength(2);
  expect(p.v5s).toHaveLength(4);
  expect((await p.chat()).status).toBe(200);
  expect(p.counts()).toEqual([4, 2]);
});

test('TRAE CN asks the agent task for a model that takes no picture with the note that one was there, and puts nothing up', async () => {
  // glm-5 takes text only, as Trae's own list says of it
  const store = imageStore();
  const p = await provider(() => taskAnswer('from the task'), { store });
  expect((await p.chat(auth, { ...sees, model: 'glm-5' })).status).toBe(200);
  expect(store.calls.place).toEqual([]);
  expect(p.tasks).toHaveLength(1);
  expect(p.tasks[0].body.user_input.messages).toEqual([{ type: 'text', text_content: 'User: what colour?\n[an image, which this model can\'t see]' }]);
});

test('TRAE CN puts up the user\'s newest pictures and none of an earlier turn\'s, which the prompt names as sent before', async () => {
  const store = imageStore();
  const p = await provider(() => taskAnswer('from the task'), { store });
  const turn = (text, url) => ({ role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] });
  const answer = await p.chat(auth, { ...sees, messages: [
    turn('first', PIXEL + 'iVBORw0KGgo1'), { role: 'assistant', content: 'an earlier answer' }, turn('and now', PIXEL + 'iVBORw0KGgo2'),
  ] });
  expect(answer.status).toBe(200);
  const prompt = 'User: first\n[历史图片（早前轮次已发过，本轮未重新附上）]\n\nAssistant: an earlier answer\n\nUser: and now\n[Image #1]';
  expect(p.tasks[0].body.user_input.messages).toEqual([{ type: 'text', text_content: prompt }, { type: 'image', image_id: 'store/1' }]);
  expect(store.calls.put.map(c => c.bytes)).toEqual(['iVBORw0KGgo2']);
});

test('TRAE CN asks the agent task for a model named with -max under that name', async () => {
  const p = await provider(() => taskAnswer('from the task'), { models: [{ config_name: 'qwen4-max' }] });
  expect((await p.chat(auth, { model: 'qwen4-max' })).status).toBe(200);
  expect(p.tasks).toHaveLength(1);
  expect(p.tasks[0].body).toMatchObject({ config_name: 'qwen4-max', model_name: 'qwen4-max' });
});

test('Trae Global\'s 4011 is not asked of an agent task', async () => {
  const p = await provider(() => taskAnswer('from the task'), { Plugin: TraeGlobalAuthPlugin });
  const answer = await p.chat();
  // its 4011 goes out as it did before, as a rate limit in Trae's words
  expect(answer.status).toBe(429);
  expect(JSON.parse(answer.text).error.message).toBe('Trae Global: limited');
  expect(p.tasks).toEqual([]);
  expect(p.chats.map(c => c.origin)).toEqual(['https://coresg-normal.trae.ai']);
});

// Upstream 0.2.88 (magpie-plugins#2860): a turn the task answers with several calls to the model
// has a token_usage of its own for each. A later call's prompt is the first's with what the turn has
// written since, so the turn's prompt (and what its cache read) is the first call's, and what it
// wrote and thought is all of theirs together. With the last call's count alone a turn lost most of
// its reply. A count for the same prompt as the one before it is that call's count again.
const counted = (prompt, completion, reasoning, more = {}) => ['token_usage', { name: '', prompt_tokens: prompt,
  completion_tokens: completion, total_tokens: prompt + completion, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
  reasoning_tokens: reasoning, prompt_tokens_total: 0, completion_tokens_total: 0, cluster: 'normal_context', ...more }];
// Trae's books refuse the record of a task's session: nothing is waited for and the count is the
// stream's own
const noRecord = () => Response.json({}, { status: 404 });
const taskCounted = (...counts) => events([['thought', { thought: 'ok' }], ...counts, ['turn_completion', { task_completion: true }]]);
const usageOf = async (...counts) => (await (await provider(() => taskCounted(...counts), { bill: noRecord })).chat()).json.usage;

test('TRAE CN counts a turn the agent task answered with several model calls as all of them, on the first one\'s prompt', async () => {
  // the turn of plugins#2860: 5377 + 10901 = 16278 written, 5332 + 9713 = 15045 of it thought, 198631 + 16278 = 214909 in all
  expect(await usageOf(counted(198631, 5377, 5332), counted(204168, 10901, 9713))).toEqual({
    prompt_tokens: 198631, completion_tokens: 16278, total_tokens: 214909, completion_tokens_details: { reasoning_tokens: 15045 }, magpie_cache_unknown: true,
  });
  // what the cache read is said of the first prompt, so it is no more than it: 900 of 1000, not 1200
  expect(await usageOf(counted(1000, 200, 0, { cache_read_input_tokens: 900 }), counted(1210, 50, 0, { cache_read_input_tokens: 1200 }))).toEqual({
    prompt_tokens: 1000, completion_tokens: 250, total_tokens: 1250, cache_read_input_tokens: 900,
  });
  // one call's count, said once or again under the same prompt, is that call's
  const one = { prompt_tokens: 5480, completion_tokens: 44056, total_tokens: 49536, completion_tokens_details: { reasoning_tokens: 42350 }, magpie_cache_unknown: true };
  expect(await usageOf(counted(5480, 44056, 42350))).toEqual(one);
  expect(await usageOf(counted(5480, 100, 90), counted(5480, 44056, 42350))).toEqual(one);
});

// Upstream 0.2.93 (plugins#2904): Trae books each agent task's turn under the task's own session,
// not the conversation's, so what the turn used is read from that session's record when the answer
// ends, as a llm_utils_chat turn's is from its conversation's: the cache it read and the credits it
// spent go on the usage, and the count no longer says its cache unknown.
// Trae's record of a task's session, as its commercial host gives it
const record = ({ credits, cache, input, output }) => ({ user_usage_group_by_session: {
  credits_by_source: { trae: credits }, extra_info: { cache_read_token: cache, input_token: input, output_token: output } } });

for (const stream of [false, true]) {
  test(`TRAE CN reads an agent task turn's cache read and credits from the record of the task's own session (${stream ? 'streamed' : 'one body'})`, async () => {
    const p = await provider(() => taskCounted(counted(198631, 5377, 5332)), { bill: record({ credits: '302.51', cache: 190000, input: 198631, output: 5377 }) });
    const answer = await p.chat(auth, { stream });
    expect(answer.status).toBe(200);
    expect(answer.signIn).toBe('renewed');
    const usage = stream ? answer.json.findLast(chunk => chunk.usage).usage : answer.json.usage;
    expect(usage).toEqual({
      prompt_tokens: 198631, completion_tokens: 5377, total_tokens: 204008, completion_tokens_details: { reasoning_tokens: 5332 },
      prompt_tokens_details: { cached_tokens: 190000 }, credit: 302.51, credits: 302.51,
    });
    // asked of the billing host for the task's session, with the account's token, once the task answered
    expect(p.bills).toHaveLength(1);
    expect(p.bills[0].origin).toBe(billing);
    expect(p.bills[0].headers.get('Authorization')).toBe('Cloud-IDE-JWT fixture');
    expect(p.bills[0].body).toEqual({ session_id: p.tasks[0].body.session_id });
    expect(p.tasks[0].body.session_id).toMatch(/^[0-9a-f]{24}$/);
    expect(p.order).toEqual([v5Path, chatPath, V3_PATH, billPath]);
  });
}

test('TRAE CN takes an agent task turn of several model calls\' cache read at the first call\'s share of all they sent, and all its credits', async () => {
  // Both calls sent 198631 + 204168 = 402799 prompt tokens, of which the record says 150500 came
  // from the cache. At the first call's 198631 that is 150500 × 198631 / 402799 = 74215.59, so 74216;
  // taken as it is it would read as a cache of more than the turn's own prompt.
  const p = await provider(() => taskCounted(counted(198631, 5377, 5332), counted(204168, 10901, 9713)),
    { bill: record({ credits: '302.51', cache: 150500, input: 402799, output: 16278 }) });
  const usage = (await p.chat()).json.usage;
  expect(usage).toEqual({
    prompt_tokens: 198631, completion_tokens: 16278, total_tokens: 214909, completion_tokens_details: { reasoning_tokens: 15045 },
    prompt_tokens_details: { cached_tokens: 74216 }, credit: 302.51, credits: 302.51,
  });
  expect(p.bills[0].body).toEqual({ session_id: p.tasks[0].body.session_id });
});

test('TRAE CN waits for the task turn\'s record to hold its cache read and credits, and doesn\'t take a half-written one', async () => {
  // the first read has the tokens alone, the record still being written; the next has the rest
  const half = { user_usage_group_by_session: { credits_float: 0, extra_info: { cache_read_token: 0, input_token: 2210, output_token: 250 } } };
  const whole = record({ credits: '0.18', cache: 1800, input: 2210, output: 250 });
  const p = await provider(() => taskCounted(counted(1000, 200, 150), counted(1210, 50, 10)), { bill: (body, reads) => Response.json(reads === 1 ? half : whole) });
  const usage = (await p.chat()).json.usage;
  // 1800 of the 2210 both calls sent, at the first one's 1000: 814.48, so 814
  expect(usage).toEqual({
    prompt_tokens: 1000, completion_tokens: 250, total_tokens: 1250, completion_tokens_details: { reasoning_tokens: 160 },
    prompt_tokens_details: { cached_tokens: 814 }, credit: 0.18, credits: 0.18,
  });
  expect(p.bills).toHaveLength(2);
});

// Upstream 0.2.89: Trae's task is an agent of Trae's own, whose server gives the model Trae's built-in
// tools beside the request's, and the model may call one the request never declared (Task, as dsh's
// prompt has it). So the prompt ends with the tools there are, and a call to another name is read
// back as the declared tool it plainly is.
const tool = (name, description, properties = {}, required = []) => ({ type: 'function', function: { name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false } } });
const said = { type: 'string' };
const WEATHER = tool('weather', 'Get the weather', { city: said }, ['city']);
const SUBAGENT = tool('subagent', 'Delegate a self-contained task to a subagent (a separate agent that works in its own context).',
  { description: said, prompt: said }, ['description', 'prompt']);
const FORK = tool('subagent_fork', 'Delegate a task to a subagent that inherits this conversation: a child agent seeded with all completed turns so far.',
  { description: said, prompt: said }, ['description', 'prompt']);
const BASH = tool('bash', 'Run a bash command.', { command: said }, ['command']);
const TASK_ARGS = { description: 'Find the callers', query: 'List every caller of openai() in packages/trae.', subagent_type: 'search', response_language: 'zh-CN' };
const AS_SUBAGENT = { description: 'Find the callers', prompt: 'List every caller of openai() in packages/trae.' };
const call = (name, args) => events([['tool_call', { toolcall_id: 'c1', tool_name: name, arguments: JSON.stringify(args) }], ['turn_completion', { finish_reason: 'tool_calls' }]]);
const called = answer => answer.json.choices[0].message.tool_calls.map(c => [c.function.name, JSON.parse(c.function.arguments)]);

test('TRAE CN lists the tools the request declares under their own names, and asks the agent task with the conversation alone as its prompt', async () => {
  const p = await provider(() => taskAnswer('sunny'));
  expect((await p.chat(auth, { tools: [WEATHER] })).status).toBe(200);
  const body = p.tasks[0].body;
  // 0.2.94: no note at the end of the prompt; a tool is offered under its own name, and Trae's
  // model finds it by that (0.2.96: the system prompt, when there is one, leads the prompt).
  // 0.2.114: the list is padded to 16 with placeholders, and every name goes to Trae as client_<name>
  expect(body.user_input.messages.map(m => m.text_content)).toEqual(['User: hello']);
  expect(JSON.parse(body.query)).toEqual([{ type: 'text', data: { content: 'User: hello' } }]);
  expect(JSON.parse(body.render_context.variables).input).toBe('User: hello');
  expect(body.raw_rules).toEqual([]);
  expect(body.mcp_tool_name).toEqual({ client: paddedNames('weather') });
  expect(body.mcp_tool_list).toEqual([{ server_name: 'client', defer_loading_server_name: 'client',
    tools: padded({ name: 'weather', full_label: 'weather', description: 'Get the weather', input_schema: JSON.stringify(WEATHER.function.parameters) }) }]);
  expect(body.available_tool_list).toEqual(paddedNames('weather').map(name => `client_${name}`));
  await p.chat(auth, { tools: [WEATHER], messages: [{ role: 'system', content: 'You are terse.' }, { role: 'user', content: 'hello' }] });
  expect(p.tasks[1].body.user_input.messages.map(m => m.text_content)).toEqual(['You are terse.\n\nUser: hello']);
  expect(p.tasks[1].body.raw_rules).toEqual([]);
  // a tool named like one of Trae's own loop tools is the client's, under client_<name>; a client
  // tool already named so keeps its name
  const agent = tool('Agent', 'Launch a subagent', { description: said }, ['description']);
  const clientAgent = tool('client_Agent', 'The client\'s own', { description: said }, ['description']);
  await p.chat(auth, { tools: [WEATHER, agent] });
  expect(p.tasks[2].body.mcp_tool_list[0].tools.map(t => [t.name, t.full_label]))
    .toEqual([['weather', 'weather'], ['Agent', 'client_Agent'], ...SLOTS.slice(0, 14).map(n => [n, `client_${n}`])]);
  await p.chat(auth, { tools: [agent, clientAgent] });
  expect(p.tasks[3].body.mcp_tool_list[0].tools.map(t => [t.name, t.full_label]))
    .toEqual([['Agent', 'client_client_Agent'], ['client_Agent', 'client_Agent'], ...SLOTS.slice(0, 14).map(n => [n, `client_${n}`])]);
  // the tools held back (tool_choice none) are none of the client's: the list holds the placeholders
  // alone, which is still a list the task takes
  await p.chat(auth, { tools: [WEATHER], toolChoice: 'none' });
  expect(p.tasks[4].body).toMatchObject({ mcp_tool_list: [{ server_name: 'client', defer_loading_server_name: 'client', tools: SLOTS.map(slot) }],
    mcp_tool_name: { client: SLOTS }, available_tool_list: SLOTS.map(name => `client_${name}`) });
  expect(p.tasks[4].body.user_input.messages.map(m => m.text_content)).toEqual(['User: hello']);
  // a named choice offers that tool alone
  const calc = tool('calc', 'Calculate', { expression: said }, ['expression']);
  await p.chat(auth, { tools: [WEATHER, calc], toolChoice: { type: 'function', function: { name: 'calc' } } });
  const named = p.tasks[5].body;
  expect(named.mcp_tool_name).toEqual({ client: paddedNames('calc') });
  expect(named.mcp_tool_list[0].tools.map(t => t.name)).toEqual(paddedNames('calc'));
  expect(named.user_input.messages.map(m => m.text_content)).toEqual(['User: hello']);
});

// 0.2.114 (plugins#3140): a placeholder is no tool the client has, so a call to one is dropped, by
// whichever of its names the model called it, and what the task said beside it is the answer rather
// than a call the client can't make. A turn that called one and said nothing counts as a task that
// answered nothing. The client's own call beside it goes on, and a tool the client did declare by
// such a name is its own.
test('TRAE CN drops the agent task\'s call to a placeholder slot, and answers with what the task said', async () => {
  const named = '__trae_client_tool_slot_3';
  const ways = { bare: named, listed: `client_${named}` };
  for (const [way, name] of Object.entries(ways)) {
    for (const tools of [undefined, [WEATHER]]) {
      // the call said beside text: the text is the answer, ended as an answer and not as a call
      const said = events([['output', { response: 'It is sunny.' }], ['tool_call', { toolcall_id: 's1', tool_name: name, arguments: '{}' }],
        ['turn_completion', { finish_reason: 'tool_calls' }]]);
      const a = await (await provider(() => said)).chat(auth, { tools });
      expect([a.status, 'tool_calls' in a.json.choices[0].message, a.json.choices[0].finish_reason, a.json.choices[0].message.content])
        .toEqual([200, false, 'stop', 'It is sunny.']);
      // the call alone: the task answered nothing, so the chat's 4011 is the answer, as for any task
      // that says nothing
      const alone = events([['tool_call', { toolcall_id: 's1', tool_name: name, arguments: '{}' }], ['turn_completion', { finish_reason: 'tool_calls' }]]);
      const b = await (await provider(() => alone)).chat(auth, { tools });
      expect([b.status, b.json, 'choices' in b.json]).toEqual([429, { error: { message: 'Trae CN: limited (code 4011)', type: 'rate_limit_error', code: null } }, false]);
    }
  }
  // the client's own call beside it goes on
  const both = events([['tool_call', { toolcall_id: 's1', tool_name: ways.listed, arguments: '{}' }],
    ['tool_call', { toolcall_id: 'c1', tool_name: 'weather', arguments: '{"city":"Paris"}' }], ['turn_completion', { finish_reason: 'tool_calls' }]]);
  const c = await (await provider(() => both)).chat(auth, { tools: [WEATHER] });
  expect([c.json.choices[0].finish_reason, called(c)]).toEqual(['tool_calls', [['weather', { city: 'Paris' }]]]);
  // a tool the client did declare by such a name is its own
  const own = tool(named, 'The client\'s own', { q: said }, ['q']);
  const d = await (await provider(() => call(named, { q: 'x' }))).chat(auth, { tools: [own] });
  expect(called(d)).toEqual([[named, { q: 'x' }]]);
  // one the model wrote out as text instead of calling is no call either: it stays as the answer's
  // text, since no declared tool goes by that name
  const invoke = '<invoke name="client___trae_client_tool_slot_3"><parameter name="q">x</parameter></invoke>';
  const written = events([['output', { response: `Checking.\n${invoke}\nDone.` }], ['turn_completion', { finish_reason: 'end_turn' }]]);
  const e = await (await provider(() => written)).chat(auth, { tools: [WEATHER] });
  expect([e.json.choices[0].finish_reason, 'tool_calls' in e.json.choices[0].message, e.json.choices[0].message.content])
    .toEqual(['stop', false, `Checking.\n${invoke}\nDone.`]);
});

// 0.2.115: the task takes 256 KiB of user_input, where the prompt counts twice (its message and its
// query), but the model reads none of it: it reads render_context's variables.input alone, which isn't
// held to that (600,000 characters were answered there). So a chat past the 256 KiB, which 0.2.114
// asked of no task and answered as too long off the chat's 4011 alone, goes to the task with the end
// of the prompt in user_input and the query, and the whole of it in variables.input.
test('TRAE CN asks a chat too long for the task\'s user_input of the task, with the end of the prompt there and the whole of it where the model reads', async () => {
  const p = await provider(() => taskAnswer('from the task'));
  // 150,000 letters, counted twice with the task's own framing, are past the 256 KiB it takes
  const long = await p.chat(auth, { content: 'x'.repeat(150000) });
  expect([long.status, long.signIn]).toEqual([200, 'renewed']);
  expect(JSON.parse(long.text).choices[0].message.content).toBe('from the task');
  expect(p.counts()).toEqual([1, 1]);
  const { body } = p.tasks[0];
  expect(v3InputSize(body)).toBeLessThanOrEqual(V3_INPUT_MAX);
  // the last 1,000 letters of the prompt are the task's user_input and its query
  const asked = JSON.stringify([{ type: 'text', data: { content: 'x'.repeat(1000) } }]);
  expect([body.user_input.messages[0].text_content, body.query, body.user_input.query]).toEqual(['x'.repeat(1000), asked, asked]);
  // the whole conversation is where the model reads it
  const variables = JSON.parse(body.render_context.variables);
  expect([variables.input, variables.raw_input]).toEqual([`User: ${'x'.repeat(150000)}`, 'x'.repeat(1000)]);
  // a conversation that fits carries its whole prompt in both; the task answers first, as it answered
  const short = await p.chat(auth, { content: 'y'.repeat(120000) });
  expect([short.status, JSON.parse(short.text).choices[0].message.content]).toEqual([200, 'from the task']);
  const whole = `User: ${'y'.repeat(120000)}`;
  const { input, raw_input } = JSON.parse(p.tasks[1].body.render_context.variables);
  expect([p.tasks[1].body.user_input.messages[0].text_content, input, raw_input]).toEqual([whole, whole, whole]);
  expect(p.counts()).toEqual([1, 2]);
});

// 0.2.116: a prompt past the model's own context comes back from the task as a code 4026 in the stream
// of a 200 ("your context length has exceeded the maximum limit", plugins#3168), or as the 4011 with
// [U001] that others report as the length. Either is the request's length, not the account's: answered
// as too long, in the words and code an agent compacts on, with the sign-in kept and nothing rested.
test('TRAE CN answers the agent task\'s own refusal of a prompt past the model\'s context as too long, keeping the sign-in and resting nothing', async () => {
  const exceeded = 'your context length has exceeded the maximum limit';
  for (const refused of [
    () => events([['error', { code: 4026, message: exceeded }]]),
    () => Response.json({ code: 4026, message: exceeded }, { status: 403 }),
    () => Response.json({ code: 4011, message: 'access_rejected [U001]' }, { status: 403 }),
  ]) {
    // the task refuses the long chat, and answers the one after it
    let asks = 0;
    const p = await provider(() => (++asks === 1 ? refused() : taskAnswer('from the task')));
    const long = await p.chat(auth, { content: 'x'.repeat(400000) });
    // the account is kept: it is the request that was too long
    expect([long.status, long.type, long.signIn]).toEqual([400, 'application/json', 'kept']);
    const { error } = JSON.parse(long.text);
    expect(error).toMatchObject({ type: 'invalid_request_error', code: 'context_length_exceeded' });
    // Trae's own words and code, and where it was asked: the chat's 4011 led to the task
    expect(error.message).toMatch(/^Trae CN: prompt is too long: .+ \(code (4026|4011)\); asked of Trae CN's agent task as glm-5, since llm_utils_chat answers this account 4011 \(limited\)$/);
    // the chat and the task were each asked once: a refusal of the request isn't asked again at once
    expect(p.counts()).toEqual([1, 1]);
    // nothing is rested: a shorter chat after it goes as any chat does, the task first only once it has
    // answered, and the task answers it
    const short = await p.chat(auth, { content: 'y'.repeat(120000) });
    expect([short.status, short.signIn, JSON.parse(short.text).choices[0].message.content]).toEqual([200, 'renewed', 'from the task']);
    expect(p.counts()).toEqual([2, 2]);
  }
});

// Trae's gate on the shape of a request (plugins#2998): from 2026-12-26 Trae CN answers 4011
// access_rejected to a request that doesn't come from its own app. 0.2.97 answers it as a limit that
// waiting won't clear, in a limit's form so a client waits rather than signing in again: the sign-in
// is kept, and the chat's refusal is asked of the agent task as any 4011 is.
test('TRAE CN answers Trae\'s access_rejected, of the chat and of the agent task, as a limit waiting won\'t clear, and keeps the sign-in', async () => {
  const rejected = { code: 4011, message: 'access_rejected [U002]' };
  const said = 'Trae CN: access_rejected [U002] (code 4011): Trae CN answers this to requests that don\'t come from its own app, so it isn\'t a rate limit and waiting won\'t clear it. '
    + 'It has met every account reported since 2026-12-26 (plugins#2998): signing in again or another Trae CN account didn\'t help, and Trae\'s own app still worked. '
    + 'Use another provider\'s model here meanwhile.';
  for (const reply of [() => Response.json(rejected, { status: 403 }), () => events([['error', rejected]])]) {
    for (const stream of [false, true]) {
      const p = await provider(reply, { chatReply: reply });
      const a = await p.chat(auth, { stream });
      // 1800 is REFUSED_REST: half an hour, the answer says so itself
      expect([a.status, a.signIn, a.retryAfter, a.type]).toEqual([429, 'kept', '1800', 'application/json']);
      expect(JSON.parse(a.text)).toEqual({ error: { message: said, type: 'rate_limit_error', code: null } });
      expect(p.counts()).toEqual([1, 1]);
    }
  }
});

// Since plugins#2965 and #2966 Trae's own agent loop stays out of the answer: the discovery step it
// takes before the model sees the client's tools (ToolSearch, then DeferExecuteTool to load them), a
// sub-agent's run, and a tool its cloud runs itself. The thoughts held after a user's step are
// dropped with the ToolSearch step they led to; before a DeferExecuteTool step the thought text
// stays, its reasoning doesn't.
test('TRAE CN keeps Trae\'s own agent loop out of an agent task\'s answer', async () => {
  const step = (role, names) => ['history', { history_data: { messages: { raw_messages: [{ role, tool_calls: names.map(name => ({ function_call: { name } })) }] } } }];
  const thought = (thought, reasoning_content, more = {}) => ['thought', { thought, reasoning_content, ...more }];
  const end = ['turn_completion', { finish_reason: 'end_turn' }];
  const answer = async rows => (await (await provider(() => events(rows))).chat(auth, { tools: [WEATHER] })).json.choices[0];
  expect(await answer([
    step('assistant', ['ToolSearch']), thought('I will look for the tools', 'tools must be found'),
    step('assistant', ['ToolSearch', 'DeferExecuteTool']), thought('Loading the tools', 'deferred loading now'),
    ['tool_call', { toolcall_id: 'x1', tool_name: 'web_search', arguments: '{"query":"weather"}', require_local_execution: false }],
    step('user', []),
    thought('sub-agent thinking', 'sub reasoning', { parent_agent_run_id: 'sub-1' }),
    ['tool_call', { toolcall_id: 'ToolSearch-1', tool_name: 'ToolSearch', arguments: '{"query":"weather"}' }],
    thought('Let me check the weather.'), ['output', { response: 'It is sunny in Paris.' }], end,
  ])).toEqual({ index: 0, message: { role: 'assistant', content: 'I will look for the toolsLoading the toolsLet me check the weather.It is sunny in Paris.',
    reasoning_content: 'tools must be founddeferred loading now' }, finish_reason: 'stop' });
  // held after the user's step, then a discovery step: dropped, with its reasoning
  const dropped = await answer([step('user', []), thought('Let me look that up.', 'thinking about it'), step('assistant', ['ToolSearch']), ['output', { response: 'Hi.' }], end]);
  expect([dropped.message.content, 'reasoning_content' in dropped.message, dropped.finish_reason]).toEqual(['Hi.', false, 'stop']);
  // held, then the answer: kept
  const kept = await answer([step('user', []), thought('Let me look that up.', 'thinking about it'), ['output', { response: 'Hi.' }], end]);
  expect([kept.message.content, kept.message.reasoning_content]).toEqual(['Let me look that up.Hi.', 'thinking about it']);
  // held, then the tools' loading: the thought stays as progress, its reasoning goes
  const loading = await answer([step('user', []), thought('Loading your tools.', 'quiet reasoning'), step('assistant', ['ToolSearch', 'DeferExecuteTool']), ['output', { response: 'Hi.' }], end]);
  expect([loading.message.content, 'reasoning_content' in loading.message]).toEqual(['Loading your tools.Hi.', false]);
});

// plugins#2962 (by 0.2.95): a model may write its call as the answer's text instead of a tool call.
// The chat's own reader takes those out as the text streams, and leaves an example in a code fence
// or backticks as it is. With no tool to call, the text is the answer as it stands.
test('TRAE CN reads a call the agent task wrote as text as the call, and leaves an example in a code fence as text', async () => {
  const invoke = '<invoke name="weather"><parameter name="city">Paris</parameter></invoke>';
  const written = text => events([['output', { response: text }], ['turn_completion', { finish_reason: 'end_turn' }]]);
  const answer = async (text, tools) => (await (await provider(() => written(text))).chat(auth, { tools })).json.choices[0];
  const call = await answer('Checking now.\n' + invoke + '\nThere.', [WEATHER]);
  expect([call.message.content, call.finish_reason]).toEqual(['Checking now.\nThere.', 'tool_calls']);
  expect(call.message.tool_calls).toHaveLength(1);
  expect([call.message.tool_calls[0].type, call.message.tool_calls[0].function]).toEqual(['function', { name: 'weather', arguments: '{"city":"Paris"}' }]);
  const example = 'As:\n```\n' + invoke + '\n```\nDone.';
  const fenced = await answer(example, [WEATHER]);
  expect([fenced.message.content, 'tool_calls' in fenced.message, fenced.finish_reason]).toEqual([example, false, 'stop']);
  const plain = await answer('Checking now.\n' + invoke + '\nThere.');
  expect([plain.message.content, 'tool_calls' in plain.message, plain.finish_reason]).toEqual(['Checking now.\n' + invoke + '\nThere.', false, 'stop']);
});

// plugins#3176 (by 0.2.120): on the agent task the conversation goes as one text, and Kimi K3 sometimes
// goes on writing it: a line "[Assistant called tool weather (call_id=…) with arguments: {…}]", then a
// tool result and a user's turn it made up. For a tool the request has, the line is read as the call,
// and what follows it is dropped; in code it stays text.
test('TRAE CN reads a copied tool call in the task\'s text as the call, and drops the conversation the model made up after it', async () => {
  const line = '[Assistant called tool weather (call_id=call_1) with arguments: {"city":"Paris"}]';
  const made = 'Checking.\n' + line + '\n[Tool result (call_id=call_1): 12 C]\n[User]: and Rome?';
  const answer = async (text, tools) => (await (await provider(() => events([['output', { response: text }], ['turn_completion', { finish_reason: 'end_turn' }]]))).chat(auth, { tools })).json.choices[0];
  const read = await answer(made, [WEATHER]);
  // the text before the line, its line break included; nothing of what the model went on to write
  expect([read.message.content, read.finish_reason]).toEqual(['Checking.\n', 'tool_calls']);
  expect(read.message.tool_calls.map(c => [c.function.name, c.function.arguments])).toEqual([['weather', '{"city":"Paris"}']]);
  // a tool the request doesn't have goes on as written, as any unknown tool does
  const unknown = await answer(made, []);
  expect([unknown.message.content, 'tool_calls' in unknown.message]).toEqual([made, false]);
  // in code it stays text
  const quoted = 'As written:\n```\n' + line + '\n```\nDone.';
  const fenced = await answer(quoted, [WEATHER]);
  expect([fenced.message.content, 'tool_calls' in fenced.message]).toEqual([quoted, false]);
});

// 0.2.95: a declared tool is found under a name that differs in its letters' case and the - and _
// between them, letters of any script, so 读取2 is never 写入2; a name that is no declared tool's
// goes on as called.
test('TRAE CN finds a declared tool under the name a caller gives it, whatever the script of its letters', () => {
  const fn = name => ({ type: 'function', function: { name } });
  expect(trae.toolNamed('Read-File', [fn('读取'), fn('read_file')])).toBe('read_file');
  expect(trae.toolNamed('写入', [fn('读取'), fn('read')])).toBe('写入');
  expect(trae.toolNamed('读取-2', [fn('写入_2'), fn('读取_2')])).toBe('读取_2');
  expect(trae.toolNamed('读取2', [fn('读取_2'), fn('读取2_')])).toBe('读取2');
  // a name of its own: Trae's own loop's, or one nothing declared
  expect(trae.toolNamed('Agent', [fn('client_Agent')])).toBe('Agent');
  expect(trae.toolNamed('client_Agent', [fn('Agent'), fn('client_Agent')])).toBe('client_Agent');
  expect(trae.toolNamed('读取', [fn('写入')])).toBe('读取');
});

test('TRAE CN reads a call the agent task made to an undeclared name back as the declared tool it plainly is', async () => {
  // the task's one call, as the request's tools declare it
  const called = async (reply, tools) => {
    const answer = await (await provider(reply)).chat(auth, { tools });
    expect(answer.status).toBe(200);
    return answer.json.choices[0].message.tool_calls.map(c => [c.function.name, JSON.parse(c.function.arguments)]);
  };
  // dsh says `Read` where the request declared `read`: the same arguments, so that tool
  const read = tool('read', 'Read a UTF-8 text file.', { file_path: said, offset: { type: 'number' } }, ['file_path']);
  expect(await called(() => call('Read', { file_path: 'a.ts' }), [BASH, read])).toEqual([['read', { file_path: 'a.ts' }]]);
  // Trae's own Task: the one declared tool that starts a fresh agent, in that tool's words; never the fork
  const agents = [BASH, FORK, SUBAGENT];
  expect(await called(() => call('Task', TASK_ARGS), agents)).toEqual([['subagent', AS_SUBAGENT]]);
  // and through run_mcp, the task's own way of calling a client tool
  expect(await called(() => call('run_mcp', { server_name: 'client', tool_name: 'task', args: TASK_ARGS }), agents)).toEqual([['subagent', AS_SUBAGENT]]);
  // nothing declared is plainly it: the fork alone, or no tool for an agent: left as called
  for (const tools of [[BASH, FORK], [BASH]]) expect(await called(() => call('Task', TASK_ARGS), tools)).toEqual([['Task', TASK_ARGS]]);
  // a call that isn't a declared tool's in its arguments goes on as called, under the name it plainly is
  expect(await called(() => call('read', { path: 'a.ts' }), [BASH, read])).toEqual([['read', { path: 'a.ts' }]]);
});
