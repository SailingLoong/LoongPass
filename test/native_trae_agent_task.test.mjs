// From 2026-12-21 Trae CN answers 4011 to every llm_utils_chat of some accounts, on every model and
// device, while its own client chats on as a SOLO agent. Upstream 0.2.83 asks such an account's chat
// of Trae CN's agent task (create_agent_task) as the client does (magpie-plugins#2204); 0.2.84 asks
// a model named with -max under that name; 0.2.85 lets the task's refusal of a request go out as
// Trae's answer instead of the chat's 4011. The task is asked in agentv3.mjs.
import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { TraeCNAuthPlugin, TraeGlobalAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { _internal as trae } from '../runtime/vendor/plugins/trae/index.mjs';
import { unseal, V3_PATH } from '../runtime/vendor/plugins/trae/agentv3.mjs';

const chatPath = '/api/agent/v3/llm_utils_chat';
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
const taskAnswer = text => events([['output', { response: text }], ['turn_completion', { finish_reason: 'end_turn' }]]);

// The chat answers chatReply (4011 unless said) and the agent task taskReply; every request of
// either is kept, the task's body unsealed.
async function provider(taskReply, { chatReply = refusedByChat, models, Plugin = TraeCNAuthPlugin } = {}) {
  const chats = [], tasks = [], others = [];
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith(V3_PATH)) {
      // recorded whatever its host: Trae Global has no billing host to ask it on
      let origin;
      try { origin = new URL(input).origin; } catch { origin = String(input); }
      const headers = new Headers(init.headers);
      const pin = headers.get('x-request-pin'), at = headers.get('x-requested-at');
      tasks.push({ origin, headers, body: JSON.parse(unseal(init.body, pin, at)) });
      return taskReply();
    }
    const { origin, pathname } = new URL(input);
    if (pathname === '/api/ide/v1/batch_get_detail_param') {
      return Response.json({ function_configs: [{ function: 'chat_v3', config_info_list: models ?? [{ config_name: 'glm-5' }] }] });
    }
    if (pathname === chatPath) {
      chats.push({ origin, device: new Headers(init.headers).get('x-device-id') });
      return chatReply();
    }
    others.push(pathname);
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await Plugin({ client: { auth: { set: async () => {} } } });
  async function chat(record = auth, { model = 'glm-5', content = 'hello' } = {}) {
    const loader = await hooks.auth.loader(async () => record);
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', body: JSON.stringify({ model, messages: [{ role: 'user', content }] }),
    });
    return { status: response.status, signIn: response.headers.get('X-Magpie-Sign-In'), text: await response.text() };
  }
  const counts = () => [chats.length, tasks.length];
  return { hooks, chat, chats, tasks, others, counts };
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
  // the sealed task carries the account's own token and device, the chat as one prompt, and the model
  expect(body).toMatchObject({
    agent_version: 'v3', config_name: 'glm-5', model_name: 'glm-5', config_source: 1,
    user_id: 'test-personal', device_id: device.deviceId, extra: { auth_token: 'fixture' },
    mcp_tool_list: [], mcp_tool_name: {}, raw_rules: [],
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

test('TRAE CN leaves a turn carrying an image to the chat: the agent task is asked of none', async () => {
  const p = await provider(() => taskAnswer('from the task'));
  const answer = await p.chat(auth, { content: [{ type: 'text', text: 'hello' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] });
  expect(answer.status).toBe(429);
  expect(p.tasks).toEqual([]);
  expect(p.chats).toHaveLength(1);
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
