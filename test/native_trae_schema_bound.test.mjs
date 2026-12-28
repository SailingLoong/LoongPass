// TRAE 0.2.102 (magpie-plugins bab2d78ed4): a Kimi model's tool schemas are rewritten before a
// Trae chat, a $ref beside a type written out in place (moonshotSchema, nativeTools with moonshot).
// A $def whose fields each name the next one is three of it written out, the next nine, and 2 KB
// of such a schema filled the memory of the plugin host, and with it every agent in that host, for
// the host runs its plugins in one thread. Whoever offers a tool could send one: an MCP server a
// user added, or a holder of a gateway key. Upstream now holds the rewriting to a room, one per
// request and shared by its tools: what a $ref's copy would take is counted, and past the room a
// $ref beside a type loses the type, as one that can't be written out does. A schema within the
// room goes byte for byte as before. LoongPass's patches don't touch this code; the request loop
// they do rewrite is LoongPass's, and a request's tools still go through nativeTools in chatBody,
// on the v3 chat of a host without v5 (native_trae_v5_channel.test.mjs has the path that asks v5).
import { afterEach, expect, test } from 'bun:test';
import { TraeCNAuthPlugin } from '../runtime/vendor/plugins/trae/opencode.mjs';
import { _internal } from '../runtime/vendor/plugins/trae/index.mjs';
import { V3_PATH } from '../runtime/vendor/plugins/trae/agentv3.mjs';
import { V5_PATH } from '../runtime/vendor/plugins/trae/v5bridge.mjs';

const chatPath = '/api/agent/v3/llm_utils_chat';
const limited = { code: 4011, message: 'limited' };
const auth = { type: 'oauth', access: 'fixture', uid: 'test-personal', expires: Date.UTC(2100, 0, 1) };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// chain is $defs d0 … dn, where level(ref) makes each from a $ref to the next
const chain = (n, level, last) =>
  Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => ['d' + i, i === n ? last : level({ $ref: '#/$defs/d' + (i + 1) })]));
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// the tool of a schema, as a request carries it
const tool = (name, parameters) => ({ type: 'function', function: { name, parameters } });
// sent is what a request's tools come to, as they go out: parameters a JSON string
const sent = (tools) => _internal.nativeTools(tools, true).map(t => t.function.parameters);
const parsed = (list) => list.map(p => JSON.parse(p));

// a $def whose three fields each name the next one, eleven deep: written out in full it is 3^11 of it
const branching = () => {
  const last = { type: 'object', properties: { z: { type: 'string' } } };
  const level = r => ({ type: 'object', properties: Object.fromEntries(times(3, i => ['p' + i, { type: 'object', ...r }])) });
  // the last $def first, so each is met with those it names written out
  const defs = Object.fromEntries(Object.entries(chain(11, level, last)).reverse());
  return { type: 'object', $defs: defs, properties: { a: { type: 'object', $ref: '#/$defs/d0' } } };
};
// a tool whose 1,500 fields each name a $def of 30,000 characters
const big = () => ({
  type: 'object', properties: Object.fromEntries(times(1500, i => ['r' + i, { type: 'object', $ref: '#/$defs/big' }])),
  $defs: { big: { type: 'object', description: 'x'.repeat(30000) } },
});
const small = { type: 'object', properties: { a: { type: 'object', $ref: '#/$defs/o' } }, $defs: { o: { type: 'object', description: 'kept' } } };

test("a chain of $defs isn't written out path by path", () => {
  const out = sent([tool('f', branching())]);
  expect(out.join().length).toBeLessThan(1 << 20);
  // what isn't written out stays a $ref, with no type beside it
  expect(out.join()).toContain('{"$ref":"#/$defs/');
  expect(out.join()).not.toMatch(/"type":"object","\$ref"|"\$ref":"[^"]*","type"/);
});

test('the tools of one request share what may be written out', () => {
  const tools = times(6, () => tool('f', big()));
  const size = JSON.stringify(tools).length;
  const out = _internal.nativeTools(tools, true);
  expect(out.map(t => t.function.parameters).join().length).toBeLessThan((16 << 20) + 6 * size);
  expect(out.length).toBe(6);
  // a small tool after them still has its own
  const last = JSON.parse(_internal.nativeTools([...tools, tool('g', small)], true).at(-1).function.parameters);
  expect(last.properties.a).toEqual({ type: 'object', description: 'kept' });
});

test("what a schema says of its type is read once, however many branches name it", () => {
  // The room is sized by the schema written out once, which reads an own property once per name
  // of it; leaf's type sits on its prototype, so only the rewriting reads it.
  const seen = { reads: 0 };
  const leaf = Object.create({ get type() {
    if (++seen.reads > 10) throw new Error('type read more than 10 times');
    return 'string';
  } });
  // a $ref's target is a oneOf of a thousand names of the same schema; reading it for each name
  // is what took 6^n before what each schema says was kept
  const schema = { type: 'object', properties: { a: { $ref: '#/$defs/t' } }, $defs: { t: { oneOf: times(1000, () => leaf) } } };
  expect(_internal.moonshotSchema(schema)).toBe(true);
  // the target gets the one type its branches have; the $ref alone stays a $ref
  expect([schema.$defs.t.type, schema.$defs.t.oneOf.length, schema.properties.a]).toEqual(['string', 1000, { $ref: '#/$defs/t' }]);
  expect(seen.reads).toBeGreaterThan(0);
  expect(seen.reads).toBeLessThan(10);
});

test('a schema within the room goes as before: a $ref beside a type is written out, the rest kept', () => {
  const [out] = parsed(sent([tool('f', { ...small, properties: { ...small.properties, b: { $ref: '#/$defs/o' } } })]));
  // a type is written out where it stands; a $ref alone stays a $ref
  expect(out.properties.a).toEqual({ type: 'object', description: 'kept' });
  expect(out.properties.b).toEqual({ $ref: '#/$defs/o' });
});

test("a Kimi model's chat on a host without v5 carries tools rewritten within one room", async () => {
  const chats = [];
  globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(input);
    if (pathname === V5_PATH) return new Response(null, { status: 404 });
    if (String(input).endsWith(V3_PATH)) return events([['error', limited]]);
    if (pathname === chatPath) {
      chats.push(JSON.parse(init.body));
      return events([['output', { response: 'from the chat' }], ['done', {}]]);
    }
    // the plan read with the list (a personal account's: no pack), then the list
    if (pathname === '/trae/api/v2/pay/ide_user_ent_usage') return Response.json({ user_entitlement_pack_list: [] });
    if (pathname === '/api/ide/v1/batch_get_detail_param') return Response.json({ function_configs: [{ function: 'chat_v3', config_info_list: [{ config_name: 'kimi-k2' }] }] });
    throw new Error(`Unexpected request ${pathname}`);
  };
  const hooks = await TraeCNAuthPlugin({ client: { auth: { set: async () => {} } } });
  await hooks.provider.models({ models: {} }, { auth });
  const loader = await hooks.auth.loader(async () => auth);
  const response = await loader.fetch(loader.baseURL + '/chat/completions', { method: 'POST', body: JSON.stringify({
    model: 'kimi-k2', messages: [{ role: 'user', content: 'hello' }], tools: [tool('f', big()), tool('g', small)],
  }) });
  expect(response.status).toBe(200);
  expect(JSON.parse(await response.text()).choices[0].message.content).toBe('from the chat');
  // the tools went to the v3 chat as Trae names them, each within the room the two share
  const tools = chats[0].tools;
  expect(tools.map(t => t.function.name)).toEqual(['f', 'g']);
  expect(tools[0].function.parameters.length).toBeLessThan((16 << 20) + 6 * JSON.stringify(big()).length);
  expect(JSON.parse(tools[1].function.parameters).properties.a).toEqual({ type: 'object', description: 'kept' });
});

// Trae's own stream, as the v3 chat answers text and as the agent task turns an account away
function events(rows) {
  const body = rows.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
