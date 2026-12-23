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
  async function chat(record = auth, { model = 'glm-5', content = 'hello', tools, toolChoice } = {}) {
    const loader = await hooks.auth.loader(async () => record);
    const response = await loader.fetch(loader.baseURL + '/chat/completions', {
      method: 'POST', body: JSON.stringify({ model, messages: [{ role: 'user', content }],
        ...(tools ? { tools } : {}), ...(toolChoice !== undefined ? { tool_choice: toolChoice } : {}) }),
    });
    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch {}
    return { status: response.status, signIn: response.headers.get('X-Magpie-Sign-In'), text, json };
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

// Upstream 0.2.88 (magpie-plugins#2860): a turn the task answers with several calls to the model
// has a token_usage of its own for each. A later call's prompt is the first's with what the turn has
// written since, so the turn's prompt (and what its cache read) is the first call's, and what it
// wrote and thought is all of theirs together. With the last call's count alone a turn lost most of
// its reply. A count for the same prompt as the one before it is that call's count again.
const counted = (prompt, completion, reasoning, more = {}) => ['token_usage', { name: '', prompt_tokens: prompt,
  completion_tokens: completion, total_tokens: prompt + completion, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
  reasoning_tokens: reasoning, prompt_tokens_total: 0, completion_tokens_total: 0, cluster: 'normal_context', ...more }];
const usageOf = async (...counts) => (await (await provider(() => events([['thought', { thought: 'ok' }], ...counts, ['turn_completion', { task_completion: true }]]))).chat()).json.usage;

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

test('TRAE CN ends the agent task\'s prompt with the tools the request declares, and lists them as its client\'s', async () => {
  const p = await provider(() => taskAnswer('sunny'));
  const note = 'Available tools: weather.\nOnly these can be run in this conversation. Call one through run_mcp, with server_name "client" and tool_name exactly as written here. A call to any other name fails, even if an earlier turn made one.';
  expect((await p.chat(auth, { tools: [WEATHER] })).status).toBe(200);
  const body = p.tasks[0].body;
  expect(body.user_input.messages.map(m => m.text_content)).toEqual(['User: hello\n\n' + note]);
  expect(JSON.parse(body.query)).toEqual([{ type: 'text', data: { content: 'User: hello\n\n' + note } }]);
  expect(JSON.parse(body.render_context.variables).input).toBe('User: hello\n\n' + note);
  expect(body.mcp_tool_name).toEqual({ client: ['weather'] });
  expect(body.mcp_tool_list).toEqual([{ server_name: 'client', defer_loading_server_name: 'client',
    tools: [{ name: 'weather', full_label: 'client_weather', description: 'Get the weather', input_schema: JSON.stringify(WEATHER.function.parameters) }] }]);
  // the tools held back (tool_choice none) are none: no list, no note
  await p.chat(auth, { tools: [WEATHER], toolChoice: 'none' });
  expect(p.tasks[1].body).toMatchObject({ mcp_tool_list: [], mcp_tool_name: {} });
  expect(p.tasks[1].body.user_input.messages.map(m => m.text_content)).toEqual(['User: hello']);
  // a named choice offers that tool alone
  const calc = tool('calc', 'Calculate', { expression: said }, ['expression']);
  await p.chat(auth, { tools: [WEATHER, calc], toolChoice: { type: 'function', function: { name: 'calc' } } });
  const named = p.tasks[2].body;
  expect(named.mcp_tool_name).toEqual({ client: ['calc'] });
  expect(named.mcp_tool_list[0].tools.map(t => t.name)).toEqual(['calc']);
  expect(named.user_input.messages.map(m => m.text_content)).toEqual(['User: hello\n\n' + note.replace('Available tools: weather.', 'Available tools: calc.')]);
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
