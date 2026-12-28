import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { TraeCNAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { _internal as trae } from '../runtime/vendor/plugins/trae/index.mjs';

const enterprise = 'https://console.enterprise.trae.cn';
const personal = 'https://trae-api-cn.mchost.guru';
// an enterprise custom model's own endpoint, as an enterprise list names it
const ownEndpoint = 'https://gateway.example.test/erp/v1/chat/completions';
const ownModel = {
  config_name: 'AI/seat-model', config_source: 2, is_custom_model: true, status: true,
  display_config: { display_name: 'seat-model', is_custom_model: true },
  model_detail_list: [{ model_name: 'seat-model', provider: 'custom_openai_compatible', max_tokens: 4096,
    custom_config: { base_url: ownEndpoint, ak: 'seat-ak', auth_type: 0, status: true } }],
};
const auth = { type: 'oauth', access: 'fixture', uid: 'test-seat', expires: Date.UTC(2100, 0, 1) };
const seat = { ...auth, access: 'seat-access-token', host: enterprise, api: enterprise };
const refusal = { code: 4245, message: 'seat permission denied' };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function events(rows) {
  const body = rows.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

function accepted() {
  return events([['output', { response: 'accepted' }], ['done', {}]]);
}

// an OpenAI chat completion stream, as an enterprise endpoint answers
function completion(text) {
  const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  return new Response(chunk({ role: 'assistant', content: '' }) + chunk({ content: text }) + chunk({}, 'stop') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}

// v5Reply answers /api/agent/v5/generate (v5bridge.mjs, 0.2.98): 404, a host without v5, unless said
async function provider(enterpriseReply, { models, endpointReply, v5Reply = () => new Response(null, { status: 404 }) } = {}) {
  const chats = [], catalogs = [], saves = [], endpoints = [], endpointHeaders = [], devices = [], asks = [], tasks = [], v5s = [];
  globalThis.fetch = async (input, init) => {
    const { origin, pathname } = new URL(input);
    // Trae CN's agent task (0.2.83) is asked of a personal sign-in only; an enterprise seat's stays unasked
    if (pathname === '/api/agent/v3/create_agent_task') tasks.push(origin);
    if (pathname === '/api/agent/v5/generate') {
      v5s.push({ origin, body: init.body });
      return v5Reply();
    }
    if (String(input) === ownEndpoint) {
      endpoints.push(init.body);
      endpointHeaders.push(init.headers);
      return endpointReply();
    }
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      catalogs.push(origin);
      return Response.json({ function_configs: [
        { function: 'chat_v3', config_info_list: models ?? [{ config_name: 'glm-5' }] },
      ] });
    }
    if (pathname !== '/api/agent/v3/llm_utils_chat') throw new Error(`Unexpected request ${pathname}`);
    chats.push(origin);
    devices.push(new Headers(init.headers).get('x-device-id'));
    asks.push({ origin, device: devices.at(-1), body: init.body });
    if (origin === enterprise) return enterpriseReply(devices.at(-1));
    if (origin === personal) return accepted();
    throw new Error(`Unexpected chat origin ${origin}`);
  };
  const client = { auth: { set: async ({ body }) => { saves.push(body); } } };
  const hooks = await TraeCNAuthPlugin({ client });
  async function chat(record, model = 'glm-5') {
    const loader = await hooks.auth.loader(async () => record);
    return loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }] }),
    });
  }
  return { hooks, chat, chats, devices, asks, catalogs, saves, endpoints, endpointHeaders, tasks, v5s };
}

for (const [name, reject, status] of [
  ['HTTP error', () => Response.json(refusal, { status: 400 }), 400],
  ['business error', () => Response.json(refusal), 502],
  ['stream error', () => events([['error', refusal]]), 502],
]) {
  test(`TRAE CN keeps enterprise billing after a 4245 ${name}`, async () => {
    const p = await provider(reject);
    const record = { ...auth, host: enterprise, api: enterprise };
    for (let i = 0; i < 2; i++) {
      const response = await p.chat(record);
      expect(response.status).toBe(status);
      expect(await response.text()).toContain('4245');
    }
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
  });
}

test('TRAE CN names what Trae put in its extra when an enterprise chat refuses with no message', async () => {
  // TRAE 0.2.77 reads a chat's refusal with chatError (magpie-plugins#2701): one with no words of
  // its own names Trae's extra. Here the request loop is LoongPass's, and reads it the same way.
  const extra = { title: 'Model is busy', reason: 'seat quota' };
  const record = { ...auth, host: enterprise, api: enterprise };
  for (const [reply, said] of [
    [() => Response.json({ code: 4227, message: '', extra }), 'no message, extra: {"title":"Model is busy","reason":"seat quota"}'],
    [() => Response.json({ code: 4227, message: '', extra: 'busy' }), 'no message, extra: busy'],
    [() => events([['error', { code: 4227, message: '', extra }]]), 'no message, extra: {"title":"Model is busy","reason":"seat quota"}'],
    // nothing in extra leaves the message as it was
    [() => Response.json({ code: 4227, message: '', extra: null }), null],
    [() => Response.json({ code: 4227, message: '', extra: {} }), null],
    // a refusal with words of its own keeps them
    [() => Response.json({ code: 4227, message: 'seat says no', extra }), 'seat says no'],
  ]) {
    const p = await provider(reply);
    const response = await p.chat(record);
    expect(response.status).toBe(502);
    const { error } = await response.json();
    expect(error.message).toContain('4227');
    if (said) expect(error.message).toContain(said);
    else expect(error.message).not.toContain('no message');
    expect(p.chats).toEqual([enterprise]);
  }
});

test('TRAE CN counts an enterprise seat\'s 4011s on the enterprise console: half an hour of them is no short limit', async () => {
  // Upstream 0.2.72 times each account's run of Trae CN's 4011s (magpie-plugins#2409); here
  // the request loop is LoongPass's, which keeps an enterprise seat on its console.
  const said = 'We\'re sorry, your requests have exceeded the rate limit. Please wait and try again later.';
  const refuse = () => events([['error', { code: 4011, message: said }]]);
  let reply = refuse;
  const p = await provider(() => reply());
  const record = { ...auth, host: enterprise, api: enterprise };
  const ask = async () => {
    const response = await p.chat(record);
    return { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json() };
  };
  const minute = 60_000, t0 = Date.now();
  try {
    // The first refusal, and those within the half hour: Trae's words, a short rest.
    for (const at of [0, 1, 29]) {
      setSystemTime(new Date(t0 + at * minute));
      const { status, retryAfter, body } = await ask();
      expect(status).toBe(429);
      expect(retryAfter).toBeNull();
      expect(body.error.message).toBe(`Trae CN: ${said} (code 4011)`);
    }
    setSystemTime(new Date(t0 + 31 * minute));
    const long = await ask();
    expect(long.status).toBe(429);
    expect(long.retryAfter).toBe('1800');
    expect(long.body.error.message).toStartWith('Trae CN: every request from this account for 31 minutes was answered 4011');
    expect(long.body.error.message).toContain("isn't a short rate limit");
    // An answer starts the count again: the next refusal gets a short limit's answer.
    reply = accepted; setSystemTime(new Date(t0 + 32 * minute));
    expect((await ask()).status).toBe(200);
    reply = refuse; setSystemTime(new Date(t0 + 33 * minute));
    expect((await ask()).body.error.message).toBe(`Trae CN: ${said} (code 4011)`);
    // The first refusal after half an hour with nothing asked says so at once.
    reply = accepted; setSystemTime(new Date(t0 + 34 * minute));
    expect((await ask()).status).toBe(200);
    reply = refuse; setSystemTime(new Date(t0 + 79 * minute));
    const idle = await ask();
    expect(idle.retryAfter).toBe('1800');
    expect(idle.body.error.message).toStartWith("Trae CN: this account's first request in 45 minutes, and every one since, was answered 4011");
  } finally {
    setSystemTime();
  }
  // Every request stayed on the enterprise console: no fallback to the personal gateway, nor to
  // the agent task a personal sign-in's 4011 is asked of (0.2.83).
  expect(p.chats).toEqual(Array(8).fill(enterprise));
  expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
  expect(p.saves).toEqual([]);
  expect(p.tasks).toEqual([]);
});

// A seat signed in before 0.2.71 keeps its 16-digit device id and 32-hex machine id. Upstream 0.2.73 asks
// such a seat's chat once more as the stable 15/64 device made from them once a 4011 answers the stored
// one, and stays on that device when it answers (magpie-plugins#2437). The retry is LoongPass's loop's,
// so it has to stay on the seat's console too.
const stored = { ...auth, host: enterprise, api: enterprise, deviceId: '1234567890123456', machineId: 'ab'.repeat(16) };
// resolved inside each case: on a runtime without the switch every case names its own failure
const derivedDevice = () => trae.chatDevice(stored, trae.SITES['trae-cn']);
const limited = { code: 4011, message: 'limited' };

for (const [name, refuse] of [
  ['HTTP error', () => Response.json(limited, { status: 400 })],
  ['business error', () => Response.json(limited)],
  ['stream error', () => events([['error', limited]])],
]) {
  test(`TRAE CN asks an old-shape seat's 4011 ${name} once more as its derived device, on the seat's console`, async () => {
    const derived = derivedDevice();
    let refusing = true;
    const p = await provider((device) => (refusing && device === stored.deviceId ? refuse() : accepted()));
    expect(derived.deviceId).toMatch(/^[1-9]\d{14}$/);
    expect(derived.machineId).toMatch(/^[0-9a-f]{64}$/);
    const first = await p.chat(stored);
    expect(first.status).toBe(200);
    expect((await first.json()).choices[0].message.content).toBe('accepted');
    refusing = false;
    expect((await p.chat(stored)).status).toBe(200);
    expect(p.devices).toEqual([stored.deviceId, derived.deviceId, derived.deviceId]);
    expect(p.chats).toEqual([enterprise, enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
    // the retry never rewrites the sign-in
    expect(stored.deviceId).toBe('1234567890123456');
    expect(stored.machineId).toBe('ab'.repeat(16));
  });
}

test('TRAE CN answers a 1001 on the derived device as the stored 4011, and stops asking that device', async () => {
  const derived = derivedDevice();
  const p = await provider((device) => events([['error', device === stored.deviceId ? limited : { code: 1001, message: 'not signed in' }]]));
  const refusal = await p.chat(stored);
  expect(refusal.status).toBe(429);
  expect(refusal.headers.get('X-Magpie-Sign-In')).toBe('kept');
  expect((await refusal.json()).error.message).toBe('Trae CN: limited (code 4011)');
  expect(p.devices).toEqual([stored.deviceId, derived.deviceId]);
  // The next chat asks the stored device first and takes its 4011 at once.
  const again = await p.chat(stored);
  expect(again.status).toBe(429);
  expect(again.headers.get('X-Magpie-Sign-In')).toBe('kept');
  expect((await again.json()).error.message).toBe('Trae CN: limited (code 4011)');
  expect(p.devices).toEqual([stored.deviceId, derived.deviceId, stored.deviceId]);
  expect(p.chats).toEqual([enterprise, enterprise, enterprise]);
  expect(p.saves).toEqual([]);
});

// Only a 4011 switches device, and only for the old shape.
const current = { ...auth, host: enterprise, api: enterprise, deviceId: '123456789012345', machineId: 'cd'.repeat(32) };
test('TRAE CN\'s derived device leaves a current-shape seat\'s sign-in as it is', () => {
  expect(trae.chatDevice(current, trae.SITES['trae-cn'])).toBe(current);
  expect(trae.chatDevice(current, trae.SITES['trae-global'])).toBe(current);
});
for (const [name, record, refuse] of [
  ['a current-shape seat after a 4011', current, () => events([['error', limited]])],
  ['an old-shape seat after a 4008', stored, () => events([['error', { code: 4008, message: 'quota exhausted' }]])],
  ['an old-shape seat after a server error', stored, () => new Response('down', { status: 500 })],
]) {
  test(`TRAE CN keeps ${name} on the device it signed in with`, async () => {
    const p = await provider(refuse);
    for (let i = 0; i < 2; i++) expect((await p.chat(record)).status).not.toBe(200);
    expect(p.devices).toEqual([record.deviceId, record.deviceId]);
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.saves).toEqual([]);
  });
}

for (const [name, fields] of [
  ['stored console', { host: enterprise, api: enterprise }],
  ['older host-only record', { host: enterprise }],
]) {
  test(`TRAE CN reads and uses the ${name} despite a legacy fallback marker`, async () => {
    const p = await provider(accepted);
    const record = { ...auth, ...fields, consoleChat: false };
    await p.hooks.provider.models({ models: {} }, { auth: record });
    expect(p.catalogs).toEqual([enterprise]);
    const response = await p.chat(record);
    expect(response.status).toBe(200);
    expect((await response.json()).choices[0].message.content).toBe('accepted');
    expect(p.chats).toEqual([enterprise]);
    expect(p.saves).toEqual([]);
  });
}

test('TRAE CN serves a personal sign-in through its personal gateway', async () => {
  const p = await provider(() => { throw new Error('Unexpected enterprise request'); });
  const response = await p.chat(auth);
  expect(response.status).toBe(200);
  expect((await response.json()).choices[0].message.content).toBe('accepted');
  expect(p.chats).toEqual([personal]);
});

// plugins#2967 (upstream dates it from 0.2.94): an enterprise seat is told by its token (the
// sign-in's uid or name, the token's own id, user id or email), and one whose token says nothing by
// its device. Two seats on one device had shared a conversation id, a renewal and a billing
// baseline.
test('TRAE CN keeps two enterprise seats on one device apart: each its own conversation', async () => {
  const p = await provider(accepted);
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = claims => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ data: claims }) + '.sig';
  const seat = (access, deviceId, more = {}) => ({ type: 'oauth', uid: '', expires: Date.UTC(2100, 0, 1), host: enterprise, api: enterprise, access, deviceId, ...more });
  const sessions = async (...records) => {
    const ids = [];
    for (const record of records) {
      expect((await p.chat(record)).status).toBe(200);
      ids.push(JSON.parse(p.asks.at(-1).body).session_id);
    }
    return ids;
  };
  const shared = '111111111111111111';
  const [a, b, again, third, fourth] = await sessions(
    seat(token({ id: 101, email: 'a@example.com' }), shared),
    seat(token({ id: 202, email: 'b@example.com' }), shared),
    // the first seat with a new token, on the same device
    seat(token({ id: 101, issued: 'later' }), shared),
    // tokens that say nothing: the device tells them apart
    seat('opaque-token', '333333333333333333'),
    seat('opaque-token', '44444444444444444'));
  // the ids are salted per machine (trae-session-salt), so what they are isn't pinned: which are
  // the same is
  expect(a).not.toBe(b);
  expect(again).toBe(a);
  expect(third).not.toBe(fourth);
  // a token that says nothing but for the sign-in's uid: that tells the seat
  const [known, unknown] = await sessions(seat('opaque-token', shared, { uid: 'u-9' }), seat('opaque-token', shared));
  expect(new Set([a, known, unknown]).size).toBe(3);
  expect(third).not.toBe(unknown);
});

test('TRAE CN asks an enterprise model at its own endpoint, with its key and not the sign-in', async () => {
  const p = await provider(() => { throw new Error('Unexpected llm_utils_chat request'); }, { models: [ownModel], endpointReply: () => completion('own endpoint') });
  await p.hooks.provider.models({ models: {} }, { auth: seat });
  const response = await p.chat(seat, ownModel.config_name);
  expect(response.status).toBe(200);
  expect((await response.json()).choices[0].message.content).toBe('own endpoint');
  expect(p.endpoints.length).toBe(1);
  expect(p.endpointHeaders[0].Authorization).toBe('Bearer seat-ak');
  expect(JSON.stringify(p.endpointHeaders)).not.toContain('seat-access-token');
  expect(p.chats).toEqual([]);
  expect(p.catalogs).toEqual([enterprise]);
});

for (const [name, reply] of [
  ['an error', () => new Response('unavailable', { status: 500 })],
  ['a refusal', () => new Response('denied', { status: 403 })],
]) {
  test(`TRAE CN answers an enterprise model through the enterprise console after ${name} from its endpoint`, async () => {
    const p = await provider(accepted, { models: [ownModel], endpointReply: reply });
    await p.hooks.provider.models({ models: {} }, { auth: seat });
    for (let i = 0; i < 2; i++) {
      const response = await p.chat(seat, ownModel.config_name);
      expect(response.status).toBe(200);
      expect((await response.json()).choices[0].message.content).toBe('accepted');
    }
    expect(p.chats).toEqual([enterprise, enterprise]);
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
    // a refused key is not asked again until the seat's list gives another
    expect(p.endpoints.length).toBe(name === 'a refusal' ? 1 : 2);
  });
}

test('the free plan sees advertised models separately from callable models', async () => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const route = new URL(input).pathname;
    // a personal account's list is asked as the site's own client and as the 3.4.x IDE (plugins#2241)
    requests.push(init?.headers?.['x-app-version'] === '3.4.30' ? `${route} as the IDE` : route);
    if (route === '/trae/api/v2/pay/ide_user_ent_usage') {
      return Response.json({user_entitlement_pack_list: []});
    }
    if (route !== '/api/ide/v1/batch_get_detail_param') throw new Error('Unexpected request');
    return Response.json({function_configs:[{function:'chat_v3',config_info_list:[
      {config_name:'deepseek-v4.1-flash',display_config:{display_name:'DeepSeek-V4.1-Flash'}},
      {config_name:'glm-5.4',display_config:{display_name:'GLM-5.4'},display_contact_config:{access:{data:{identity_list:[2]}}}},
    ]}]});
  };
  const hooks = await TraeCNAuthPlugin({client:{}});
  const models = await hooks.provider.models({models:{}},{auth});
  expect(Object.keys(models)).toContain('deepseek-v4.1-flash');
  expect(Object.keys(models)).not.toContain('glm-5.4');
  expect(models[Symbol.for('loongpass.planRestrictedModels')]).toEqual([{id:'glm-5.4',name:'GLM-5.4'}]);
  expect(requests.sort()).toEqual(['/api/ide/v1/batch_get_detail_param','/api/ide/v1/batch_get_detail_param as the IDE','/trae/api/v2/pay/ide_user_ent_usage']);
});

test('TRAE CN keeps its plan restriction on a model only the IDE lists, and asks an IDE-only model as that IDE', async () => {
  const ideOnly = {config_name:'kuka-t',display_config:{display_name:'Kuka-T'}};
  const ideRestricted = {config_name:'glm-5.4',display_config:{display_name:'GLM-5.4'},display_contact_config:{access:{data:{identity_list:[2]}}}};
  const catalogs = [], chats = [], v5s = [];
  globalThis.fetch = async (input, init) => {
    const {pathname} = new URL(input);
    const version = init?.headers?.['x-app-version'];
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage') return Response.json({user_entitlement_pack_list: []});
    // a host without v5: 404 there, the v3 chat after
    if (pathname === '/api/agent/v5/generate') {v5s.push(init?.headers?.['x-app-version']); return new Response(null,{status:404});}
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      catalogs.push(version);
      return Response.json({function_configs:[{function:'solo_agent',config_info_list:[
        {config_name:'glm-5'}, ...(version === '3.4.30' ? [ideOnly, ideRestricted] : []),
      ]}]});
    }
    if (pathname !== '/api/agent/v3/llm_utils_chat') throw new Error(`Unexpected request ${pathname}`);
    chats.push([JSON.parse(init.body).model, version]);
    return accepted();
  };
  const hooks = await TraeCNAuthPlugin({client:{}});
  const models = await hooks.provider.models({models:{}},{auth});
  expect(Object.keys(models).sort()).toEqual(['glm-5','kuka-t']);
  expect(models[Symbol.for('loongpass.planRestrictedModels')]).toEqual([{id:'glm-5.4',name:'GLM-5.4'}]);
  expect(catalogs.sort()).toEqual(['0.1.69','3.4.30']);
  const loader = await hooks.auth.loader(async () => auth);
  for (const model of ['glm-5','kuka-t']) {
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', body: JSON.stringify({model, messages: [{role: 'user', content: 'hello'}]}),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).choices[0].message.content).toBe('accepted');
  }
  // a model the IDE's list alone names is asked as that IDE; Trae answers it 4001 as SOLO
  expect(chats).toEqual([['glm-5','0.1.69'],['kuka-t','3.4.30']]);
  // v5 (0.2.98) is asked first for each, once, as the 3.4.44 app: it answers 404 here
  expect(v5s).toEqual(['3.4.44','3.4.44']);
});

test('TRAE CN keeps the last list and its plan restrictions when a later list read fails', async () => {
  const fellBack = Symbol.for('magpie.fellBack');
  let failing = false;
  globalThis.fetch = async (input) => {
    const {pathname} = new URL(input);
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage')
      // a Pro account (product_type 1); only a Pro+ (2) may use the second model
      return Response.json({user_entitlement_pack_list: [{entitlement_base_info: {product_type: 1, start_time: 1}}]});
    if (pathname === '/api/ide/v1/batch_get_detail_param')
      return Response.json({function_configs: failing ? [] : [{function: 'chat_v3', config_info_list: [
        {config_name: 'glm-5'},
        {config_name: 'kimi-k9', display_name: 'Kimi K9', display_contact_config: {access: {data: {identity_list: [2]}}}},
      ]}]});
    if (pathname === '/api/ide/v1/get_detail_param') return Response.json({config_info_list: []});
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await TraeCNAuthPlugin({client: {auth: {set: async () => {}}}});
  const list = () => hooks.provider.models({models: {}}, {auth});
  const restricted = [{id: 'kimi-k9', name: 'Kimi K9'}];

  const first = await list();
  expect(Object.keys(first)).toEqual(['glm-5']);
  expect(first[fellBack]).toBeUndefined();
  expect(first[Symbol.for('loongpass.planRestrictedModels')]).toEqual(restricted);

  // the list is read again five minutes on; this time Trae gives none
  failing = true;
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60 * 1000;
  try {
    const second = await list();
    expect(Object.keys(second)).toEqual(['glm-5']);
    expect(second[fellBack]).toBe(true);
    expect(second[Symbol.for('loongpass.planRestrictedModels')]).toEqual(restricted);
  } finally {
    Date.now = realNow;
  }
});

// Upstream 0.2.74 asks an ask again, up to three asks, when it never became an answer: the request
// did not reach Trae, Trae's own edge answered 502/503/504, or the stream stayed quiet before its
// first event. The retried ask is the same request, so Trae reads the attempts as one conversation.
// Here the request loop is LoongPass's: every ask of an enterprise seat stays on the enterprise
// console, as the same device.
const seatRecord = { ...auth, access: 'seat-access-token', host: enterprise, api: enterprise };
for (const [name, fail] of [
  ["Trae's edge answering 503", () => new Response('service unavailable', { status: 503 })],
  ['the way to Trae failing', () => { throw new TypeError('fetch failed'); }],
]) {
  test(`TRAE CN asks an enterprise seat's unanswered ask again when ${name}`, async () => {
    let left = 2;
    const p = await provider(() => (left-- > 0 ? fail() : accepted()));
    const response = await p.chat(seatRecord);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('accepted');
    expect(p.asks).toHaveLength(3);
    for (const ask of p.asks) {
      expect(ask.origin).toBe(enterprise);
      expect(ask.device).toBe(p.asks[0].device);
      expect(ask.body).toBe(p.asks[0].body);
    }
    expect(p.catalogs.every(origin => origin === enterprise)).toBe(true);
    expect(p.saves).toEqual([]);
  }, 10_000);
}

test('TRAE CN asks an enterprise seat\'s 429 no further: it is the account\'s own rate limit', async () => {
  const p = await provider(() => events([['error', { code: 4011, message: 'slow down' }]]));
  const response = await p.chat(seatRecord);
  expect(response.status).toBe(429);
  expect(p.asks).toHaveLength(1);
  expect(p.saves).toEqual([]);
  // nor of the agent task, whose answer a personal sign-in's 4011 may take
  expect(p.tasks).toEqual([]);
});

test('TRAE CN stops asking after three unanswered asks and passes Trae\'s last answer on', async () => {
  const p = await provider(() => new Response('service unavailable', { status: 503 }));
  const response = await p.chat(seatRecord);
  expect(p.asks).toHaveLength(3);
  expect(response.status).toBeGreaterThanOrEqual(500);
  expect(await response.text()).toBeTruthy();
  expect(p.asks.every(ask => ask.origin === enterprise)).toBe(true);
  expect(p.saves).toEqual([]);
}, 10_000);

// Upstream 0.2.87 (magpie-plugins#2874, #2823): enterprise seats on the migrated DoubaoTeam (420)
// and DoubaoFlagship (430) plans are refused when the console's authorization page is opened with
// auth_from=solo ("TraeWork 已升级为全新的 TRAE"); the IDE's own channel, "trae", completes the
// callback. A personal sign-in still opens Trae CN's page with "solo". The page is only read here:
// each sign-in is ended without one, as a user closing the tab does.
test('TRAE CN opens the enterprise console\'s authorization page with the IDE\'s auth_from, and the personal page with solo', async () => {
  const hooks = await TraeCNAuthPlugin({ client: { auth: { set: async () => {} } } });
  const { web, console } = trae.SITES['trae-cn'].hosts;
  const ended = [];
  for (const [method, origin, from] of [[hooks.auth.methods[0], web, 'solo'], [hooks.auth.methods[1], console, 'trae']]) {
    const started = await method.authorize();
    const u = new URL(started.url);
    expect(u.origin).toBe(origin);
    expect(u.pathname).toBe('/authorization');
    // what the page checks before it calls back
    expect(u.searchParams.get('auth_from')).toBe(from);
    for (const k of ['login_trace_id', 'device_id', 'auth_callback_url']) expect(u.searchParams.get(k)).toBeTruthy();
    const callback = new URL(u.searchParams.get('auth_callback_url'));
    expect(callback.hostname).toBe('127.0.0.1');
    await fetch(callback.href + '?error=x');
    ended.push(await started.callback());
  }
  expect(ended).toEqual([{ type: 'failed', error: 'x' }, { type: 'failed', error: 'x' }]);
});
