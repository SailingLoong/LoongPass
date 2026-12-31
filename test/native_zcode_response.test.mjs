// Native grant routing and reply transforms, based on the upstream dual-account
// and ToolSearch contracts. Network and account data are entirely synthetic.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const runtime = process.env.LOONGPASS_RESPONSE_RUNTIME ?? resolve('runtime');
const realFetch = globalThis.fetch;
const now = Math.trunc(Date.now() / 1000);
const jwt = 'e30.' + Buffer.from(JSON.stringify({exp:now+3600})).toString('base64url') + '.fake';
const auth = { type:'oauth', uid:'official-a', access:'dual.secret', expires:0,
  refresh:JSON.stringify({site:'zai',base:'https://api.z.ai/api/anthropic',key:'dual.secret',jwt,device:'11111111-2222-4333-8444-555555555555',plan:'GLM Coding Pro'}) };
const balance = {
  server_time:now,
  plans:[{plan_id:'zai-start-plan',user_plan_id:'up1',name:'Start Plan',status:'active',ends_at:now+604800,entitlements:[{entitlement_id:'e1',period:'daily'}]}],
  balances:[{plan_id:'zai-start-plan',user_plan_id:'up1',entitlement_id:'e1',show_name:'Trust Build',unit_type:'token',capabilities:['model:glm-5.3-flash'],total_units:1000,used_units:250,remaining_units:750,expires_at:now+3600}],
};
let directory, plugin, native;
const sent = [];
let stream, fallback, hold, empty, giftDown;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'loongpass-zcode-response-'));
  await cp(join(runtime, 'vendor/plugins/zcode'), join(directory, 'zcode'), {recursive:true});
  ({ZCodeAuthPlugin:plugin,_internal:native} = await import(pathToFileURL(join(directory,'zcode/index.mjs')).href));
});
beforeEach(() => {
  for (const name of ['routes','blocked','sidelined']) native[name].clear();
  native.edge.until = 0;
  native.busyHold.until = 0; native.busyHold.hits.length = 0;
  native.startGate.lanes.clear(); native.startGate.narrow?.clear();
  sent.length = 0; hold = false; empty = false; giftDown = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const path = url.pathname;
    if (path === '/api/biz/subscription/list') return Response.json({code:0,data:[{productName:'GLM Coding Pro',status:'VALID'}]});
    if (path === '/api/v1/zcode-plan/billing/balance') return giftDown ? new Response('', {status:500}) : Response.json({code:0,data:balance});
    if (!path.endsWith('/messages')) throw new Error('Unexpected synthetic endpoint: '+path);
    sent.push({path, headers:new Headers(init.headers), body:JSON.parse(init.body)});
    // zcode.z.ai's answer to a client version it no longer serves: an empty 200 envelope
    if (empty && path === '/api/v1/zcode-plan/anthropic/v1/messages') return new Response('{"code":0,"msg":"","logid":"20261212043251a91fb48ef8cf0bdfc704"}', {headers:{'content-type':'application/json'}});
    if (fallback && path === '/api/v1/zcode-plan/anthropic/v1/messages') return new Response('unavailable',{status:500});
    if (hold) return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"model\":\"glm-5.3-flash\"}}\n\n'));}}),{headers:{'content-type':'text/event-stream'}});
    const tool = {type:'tool_use',id:'toolu_probe',name:'ToolSearchTool',input:{query:'select:Read'}};
    if (!stream) return Response.json({type:'message',model:'glm-5.3-flash',content:[tool],stop_reason:'tool_use'});
    return new Response([
      {type:'message_start',message:{type:'message',model:'glm-5.3-flash',content:[]}},
      {type:'content_block_start',index:0,content_block:tool},
      {type:'content_block_stop',index:0}, {type:'message_stop'},
    ].map(value=>`event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`).join(''), {headers:{'content-type':'text/event-stream'}});
  };
});
afterEach(() => {globalThis.fetch = realFetch;});
afterAll(async () => {await rm(directory,{recursive:true,force:true});});

test('an observed empty gift balance is a successful usage read, with no claim or inferred units', async () => {
  const hooks = await plugin();
  const getAuth = async () => ({
    type: 'oauth', uid: 'gift-user', access: '', expires: 0,
    refresh: JSON.stringify({ site: 'bigmodel', jwt, device: '22222222-2222-4333-8444-555555555555' }),
  });
  let response = { code: 0, data: { server_time: now, plans: [], balances: [] } };
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push([init.method, new URL(url).pathname]);
    return Response.json(response);
  };
  const empty = await hooks.auth.usage(getAuth);
  expect(empty.error).toBeUndefined();
  expect(empty).toMatchObject({ signIn: 'kept', windows: [] });
  expect(empty.balance).toBeUndefined();
  expect(requests).toEqual([['GET', '/api/v1/zcode-plan/billing/balance']]);
  response = { code: 0, data: {} };
  expect((await hooks.auth.usage(getAuth)).error).toBeTruthy();
  response = { code: 401 };
  expect((await hooks.auth.usage(getAuth)).error).toBeTruthy();
});

// ZCode 0.1.94 keeps the sign-in of an account that has no plan yet (no coding plan, and a Start Plan
// not started on the site), where it asked to sign in again. A chat of it is answered 403 "No plan
// yet" from its own balance, and goes to neither of ZCode's hosts; its card is the one LoongPass gives
// an observed empty Start Plan balance (no windows, the sign-in kept), not a failed read.
test('a sign-in kept with no plan yet is answered 403 "No plan yet" from its own balance, sent to no host, and reads as a card with no windows', async () => {
  const hooks = await plugin();
  const bare = { ...auth, access: '', refresh: JSON.stringify({ site: 'bigmodel', base: 'https://open.bigmodel.cn/api/anthropic', jwt,
    device: '11111111-2222-4333-8444-555555555555', plan: 'No plan yet' }) };
  let live = false;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/v1/zcode-plan/billing/balance') return Response.json({ code: 0, data: live ? balance : { server_time: now, plans: [], balances: [] } });
    sent.push({ path });
    return Response.json({ type: 'message', model: 'glm-5.3-flash', content: [{ type: 'text', text: 'from the Start Plan' }], stop_reason: 'end_turn' });
  };
  const loader = await hooks.auth.loader(async () => bare, { id: 'zcode' });
  const ask = () => loader.fetch('https://open.bigmodel.cn/api/anthropic/v1/messages', {
    method: 'POST', body: JSON.stringify({ model: 'glm-5.3-flash', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }) });
  const response = await ask();
  expect([response.status, response.headers.get('X-Magpie-Sign-In')]).toEqual([403, 'kept']);
  expect(JSON.parse(await response.text()).error).toMatchObject({ type: 'invalid_request_error', message: 'No plan yet' });
  // only the balance was read: nothing went to either of ZCode's hosts
  expect(sent).toEqual([]);
  expect(await hooks.auth.usage(async () => bare)).toMatchObject({ signIn: 'kept', windows: [] });
  expect(sent).toEqual([]);
  // a Start Plan started on the site since is served without signing in again: the answer that no
  // plan is there is kept a minute, then the balance is read again
  live = true;
  try {
    setSystemTime(new Date(Date.now() + 61_000));
    const served = await ask();
    expect([served.status, JSON.parse(await served.text()).content[0].text]).toEqual([200, 'from the Start Plan']);
    expect(sent.map(s => s.path)).toEqual(['/api/v1/zcode-plan/anthropic/v1/messages']);
  } finally { setSystemTime(); }
});

test('gift quota exposes the remaining batch expiry for model routing', async () => {
  const gift = await native.giftOf(native.stateOf(auth));
  expect(gift.windows[0].runsOutAt).toBe(new Date((now + 3600) * 1000).toISOString());
  expect(gift.windows[0]).toMatchObject({ amount: 250, limit: 1000, balance: 750, unit: 'token', runsOut: 750 });
  expect(gift.windows[0].models).toEqual(['glm-5.3-flash']);
  const state = native.stateOf(auth);
  const standalone = await native.startUsage(state);
  const alongsideCoding = await native.dualUsage(state, { plan:'GLM Coding Pro', windows:[] });
  for (const result of [standalone, alongsideCoding]) {
    expect(result.windows.find(w => w.plan === 'Start Plan')).toMatchObject({balance:750, unit:'token'});
  }
});

test('a gift with only a grant ceiling has no verified remaining amount', async () => {
  const onlyGrant = { ...balance, balances: [{ ...balance.balances[0], used_units: null, remaining_units: null }] };
  globalThis.fetch = async () => Response.json({code: 0, data: onlyGrant});
  const gift = await native.giftOf(native.stateOf(auth));
  expect(gift.windows[0].limit).toBe(1000);
  expect(gift.windows[0].amount).toBeUndefined();
  expect(gift.windows[0].balance).toBeUndefined();
  expect(gift.windows[0].runsOut).toBeUndefined();
});

test('a refused explicit trial never debits the coding subscription', async () => {
  stream = false; fallback = true;
  const hooks = await plugin();
  const loader = await hooks.auth.loader(async () => auth, {id:'zcode'});
  const response = await loader.fetch('https://api.z.ai/api/anthropic/v1/messages', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({model:'GLM-5.3-Flash-Trial',max_tokens:1,messages:[{role:'user',content:'test'}]}),
  });
  expect(response.status).toBe(500);
  await response.text();
  expect(sent.map(r => r.path)).toEqual(['/api/v1/zcode-plan/anthropic/v1/messages']);
});

for (const mode of ['freeFirst','trial','plan fallback']) {
  for (const streamed of [false,true]) {
    test(`ZCode ${mode} ${streamed ? 'SSE' : 'JSON'} preserves model identity and ToolSearch replies together`, async () => {
      stream = streamed; fallback = mode === 'plan fallback';
      const hooks = await plugin({client:{auth:{set:async()=>{}}}}, {freeFirst:mode !== 'trial'});
      const loader = await hooks.auth.loader(async()=>auth,{id:'zcode'});
      const response = await loader.fetch('https://api.z.ai/api/anthropic/v1/messages', {
        method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({
          model:'GLM-5.3-Flash'+(mode === 'trial' ? '-Trial' : ''), max_tokens:100, stream,
          messages:[{role:'user',content:'hi'}],tools:[{name:'ToolSearch',input_schema:{type:'object',properties:{query:{type:'string'}}}}],
        }),
      });
      expect(response.status).toBe(200);
      expect(sent.at(-1).body.tools[0].name).toBe('ToolSearchTool');
      const expected = mode === 'plan fallback' ? 'glm-5.3-flash' : 'GLM-5.3-Flash-Trial';
      if (!stream) {
        const result = await response.json();
        expect(result.model).toBe(expected);
        expect(result.content[0].name).toBe('ToolSearch');
      } else {
        const frames = (await response.text()).split('\n').filter(line=>line.startsWith('data: ')).map(line=>JSON.parse(line.slice(6)));
        expect(frames.find(frame=>frame.type === 'message_start').message.model).toBe(expected);
        expect(frames.find(frame=>frame.type === 'content_block_start').content_block.name).toBe('ToolSearch');
      }
      expect(sent.at(-1).path).toBe(mode === 'plan fallback' ? '/api/anthropic/v1/messages' : '/api/v1/zcode-plan/anthropic/v1/messages');
    });
  }
}

// ZCode 0.1.81: zcode.z.ai stopped serving the 4.0.0 client version with an
// empty 200 envelope, which went on as a reply with nothing in it.
const envelopeAsk = (loader, model) => loader.fetch('https://api.z.ai/api/anthropic/v1/messages', {
  method:'POST', headers:{'content-type':'application/json'},
  body:JSON.stringify({model,max_tokens:16,messages:[{role:'user',content:'hi'}]}),
});

test('ZCode answers an empty 200 envelope on an explicit Trial pick as the version refused, and blocks no model', async () => {
  stream = false; empty = true; fallback = false;
  const hooks = await plugin({client:{auth:{set:async()=>{}}}}, {freeFirst:false});
  const loader = await hooks.auth.loader(async()=>auth,{id:'zcode'});
  const response = await envelopeAsk(loader, 'GLM-5.3-Flash-Trial');
  expect(response.status).toBe(400);
  const out = await response.json();
  expect(out.error.type).toBe('invalid_request_error');
  expect(out.error.message).toContain('ZCODE_APP_VERSION');
  expect(sent.map(r => r.path)).toEqual(['/api/v1/zcode-plan/anthropic/v1/messages']);
  expect(native.blocked.size).toBe(0);
});

test('ZCode gift-first sidelines the gift model on an empty 200 envelope and answers on the coding plan', async () => {
  stream = false; empty = true; fallback = false;
  const hooks = await plugin({client:{auth:{set:async()=>{}}}}, {freeFirst:true});
  const loader = await hooks.auth.loader(async()=>auth,{id:'zcode'});
  expect((await envelopeAsk(loader, 'GLM-5.3-Flash')).status).toBe(200);
  // the gift was asked once, then the coding plan answered
  expect(sent.map(r => r.path)).toEqual(['/api/v1/zcode-plan/anthropic/v1/messages', '/api/anthropic/v1/messages']);
  expect(native.blocked.size).toBe(0);
  expect(native.sidelined.size).toBe(1);
  expect((await envelopeAsk(loader, 'GLM-5.3-Flash')).status).toBe(200);
  expect(sent.map(r => r.path)).toEqual([
    '/api/v1/zcode-plan/anthropic/v1/messages', '/api/anthropic/v1/messages', '/api/anthropic/v1/messages',
  ]);
  // an explicit Trial pick still asks the gift, and is told the version was refused
  expect((await envelopeAsk(loader, 'GLM-5.3-Flash-Trial')).status).toBe(400);
  expect(sent.at(-1).path).toBe('/api/v1/zcode-plan/anthropic/v1/messages');
  expect(native.blocked.size).toBe(0);
});

// ZCode 0.1.92 (plugins#3028): an explicit Trial pick reads the account's gifts first. A read that
// fails is unknown, not "no quota": told as the 400 that stood in for it, it rested an account for
// 15 minutes while 66% of its pack was left. So it is a 503 naming the model and the reason,
// resting nothing, and an expired sign-in is a 401 asking to sign in again.
test('ZCode answers a Trial pick whose gift read failed as one to ask again, and rests nothing', async () => {
  stream = false; fallback = false; giftDown = true;
  const hooks = await plugin({client:{auth:{set:async()=>{}}}}, {freeFirst:false});
  const loader = await hooks.auth.loader(async()=>auth,{id:'zcode'});
  const fixture = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async (input, init) => {
    if (new URL(input instanceof Request ? input.url : String(input)).pathname === '/api/v1/zcode-plan/billing/balance') reads++;
    return fixture(input, init);
  };
  for (const pick of [1, 2]) {
    const before = reads;
    const response = await envelopeAsk(loader, 'GLM-5.3-Flash-Trial');
    expect(response.status).toBe(503);
    const out = await response.json();
    expect(out.error.type).toBe('server_error');
    expect(out.error.message).toContain('ZCode could not read this account\'s gifts (');
    expect(out.error.message).toContain('), so whether GLM-5.3-Flash-Trial has any left is unknown');
    expect(out.error.message).not.toContain('no active limited quota');
    // nothing was asked of the model, and the pick reads the gifts again rather than standing on
    // the last answer
    expect(sent.length).toBe(0);
    expect(reads).toBeGreaterThan(before);
  }
  expect(native.blocked.size).toBe(0);
  // the read answering once more, the pick goes to the gift as any Trial pick does
  const before = reads;
  giftDown = false;
  expect((await envelopeAsk(loader, 'GLM-5.3-Flash-Trial')).status).toBe(200);
  expect([reads > before, sent.map(r => r.path)]).toEqual([true, ['/api/v1/zcode-plan/anthropic/v1/messages']]);
  // a sign-in that ran out is a 401 in its own words, the account kept as ZCode's always are
  const expired = 'e30.' + Buffer.from(JSON.stringify({exp:now-60})).toString('base64url') + '.fake';
  const stale = {...auth, refresh:JSON.stringify({...JSON.parse(auth.refresh), jwt:expired})};
  const signedOut = await hooks.auth.loader(async()=>stale,{id:'zcode'});
  const response = await envelopeAsk(signedOut, 'GLM-5.3-Flash-Trial');
  expect([response.status, response.headers.get('X-Magpie-Sign-In')]).toEqual([401, 'kept']);
  const out = await response.json();
  expect([out.error.type, out.error.message]).toEqual(['invalid_request_error',
    "ZCode's sign-in has expired; sign in to ZCode again (or add the account again in magpie)"]);
  expect(sent).toHaveLength(1);
  // an account with a key alone has no ZCode sign-in, so no gifts ever to read: that is none there,
  // the 400 as before, and the balance isn't asked
  giftDown = true;
  const keyed = {...auth, refresh:JSON.stringify({...JSON.parse(auth.refresh), jwt:undefined})};
  const beforeKeyed = reads;
  const keyOnly = await hooks.auth.loader(async()=>keyed,{id:'zcode'});
  const none = await envelopeAsk(keyOnly, 'GLM-5.3-Flash-Trial');
  expect([none.status, (await none.json()).error.message, reads]).toEqual([400, 'ZCode has no active limited quota for GLM-5.3-Flash-Trial', beforeKeyed]);
});


test('a Start Plan request names the bound device and carries ZCode 4.x turns', async () => {
  // ZCode 0.1.78: the environment, the desktop text and the model line ride in the first user turn
  // and the system keeps three blocks; the request names the sign-in's device, as its others do.
  stream = false; fallback = false;
  const hooks = await plugin({client:{auth:{set:async()=>{}}}});
  const loader = await hooks.auth.loader(async()=>auth,{id:'zcode'});
  const response = await loader.fetch('https://api.z.ai/api/anthropic/v1/messages', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({model:'GLM-5.3-Flash-Trial',max_tokens:16,messages:[{role:'user',content:'hi'}]}),
  });
  expect(response.status).toBe(200);
  await response.json();
  const request = sent.at(-1);
  expect(request.path).toBe('/api/v1/zcode-plan/anthropic/v1/messages');
  expect(request.headers.get('x-device-mid')).toBe(JSON.parse(auth.refresh).device);
  expect(request.body.model).toBe('GLM-5.3-Flash');
  expect(request.body.system).toHaveLength(3);
  const [first, ...rest] = request.body.messages;
  expect(rest).toEqual([{role:'user',content:[{type:'text',text:'hi',cache_control:{type:'ephemeral'}}]}]);
  expect(first.role).toBe('user');
  for (const part of ['# Environment', '# ZCode Desktop Context', 'account:zai-start-plan/GLM-5.3-Flash', "Today's date is "]) {
    expect(first.content[0].text).toContain(part);
  }
});

test('ZCode Start Plan slots separate regions and share one regional UID across profiles', async () => {
  hold = true; fallback = false; stream = true;
  const responses = [];
  try {
    for (const [site, team] of [['bigmodel',false], ['zai',false], ['bigmodel',true]]) {
      const state = {...JSON.parse(auth.refresh), site, base: site === 'bigmodel' ? 'https://open.bigmodel.cn/api/anthropic' : 'https://api.z.ai/api/anthropic', ...(team ? {org:'org',project:'project'} : {})};
      const grant = {...auth,accountId:`${site}:official-a${team ? ' (team)' : ''}`,refresh:JSON.stringify(state)};
      const hooks = await plugin({client:{auth:{set:async()=>{}}}});
      const loader = await hooks.auth.loader(async()=>grant,{id:'zcode'});
      responses.push(await loader.fetch(state.base+'/v1/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'GLM-5.3-Flash-Trial',stream:true,max_tokens:16,messages:[{role:'user',content:'hi'}]})}));
    }
    expect(responses.map(r=>r.status)).toEqual([200,200,200]);
    const lanes = native.startGate.lanes;
    expect(lanes.get('bigmodel:official-a')?.busy).toBe(2);
    expect(lanes.get('zai:official-a')?.busy).toBe(1);
    expect([...lanes.values()].map(lane => lane.busy).sort()).toEqual([1, 2, 3]);
  } finally {
    for (const response of responses) await response.body?.cancel();
  }
});

test('ZCode expired reset cards are not counted even when the vendor flags them available', async () => {
  const list = {code:200,data:{
    fiveHourResets:[{available:true,expireTime:'2020-01-01 00:00:00'}],
    weekResets:[{available:true,expireTime:'2020-01-01 00:00:00'}],
  }};
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname;
    if(path === '/api/biz/subscription/list') return Response.json({code:0,data:[]});
    if(path === '/api/monitor/usage/quota/limit') return Response.json({code:0,data:{level:'pro',limits:[]}});
    if(path === '/api/biz/customer-package-reset/list') return Response.json(list);
    throw new Error('Unexpected fixture endpoint '+path);
  };
  const hooks = await plugin();
  const getAuth = async()=>({type:'api',key:'glm-key',metadata:{site:'bigmodel'}});
  expect((await hooks.auth.usage(getAuth)).resets).toBeUndefined();
  list.data.weekResets.push({available:true,expireTime:'2099-01-01 23:59:59'});
  expect((await hooks.auth.usage(getAuth)).resets).toMatchObject({count:1,fiveHour:0,weekly:1});
});
