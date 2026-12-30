import { expect, setSystemTime, test } from 'bun:test';
import { InkStoneAuthPlugin } from '../runtime/vendor/plugins/inkstone/index.mjs';
import { createCatalog } from '../runtime/vendor/plugins/inkstone/lib/models.mjs';

const base = 'https://discovery-api.intern-ai.org.cn/v1';
const provider = 'intern-inkstone';
const key = 'sk-synthetic-inkstone';
const chat = base + '/chat/completions', decision = base + '/systemone';
const decider = 'intern-decision-4b';

test('each key discovers its own chat models without requiring intern-s2 or a console session', async () => {
  const original = globalThis.fetch;
  const calls = [];
  try {
    let mode = 'unavailable';
    globalThis.fetch = async (url, options) => {
      calls.push(url);
      if (url === base + '/models') {
        if (mode === 'unavailable') return new Response(key, {status:503});
        const data = mode === 'primary'
          ? [{id:'glm-5.3', input_modalities:[{type:'text'}]},
             {id:'kimi-k3.1-pro', input_modalities:[{type:'text'}, {type:'image'}]}]
          : mode === 'second' ? [{id:'intern-s2', input_modalities:['text','image']}] : [];
        return Response.json({data:[...data,{id:decider}]});
      }
      if (new URL(url).pathname.endsWith('/public/models')) return new Response('', {status:503});
      if ([chat, decision].includes(url)) {
        expect(options.redirect).toBe('error');
        return Response.json(JSON.parse(options.body));
      }
      throw Error('unexpected network request');
    };
    const plugin = await InkStoneAuthPlugin();
    const cfg = {};
    await plugin.config(cfg);
    expect(cfg.provider[provider].models).toEqual({});
    const {auth} = plugin;
    expect(auth.methods.map(m=>m.type)).toEqual(['api']);
    expect(auth.methods[0].prompts[0]).toMatchObject({type:'password',key:'apiKey'});
    expect(auth.checkin).toBeUndefined();
    expect(auth.options).toBeUndefined();
    const sign = apiKey => auth.methods[0].authorize({apiKey});
    for (const failed of ['unavailable','missing']) {
      mode=failed;
      const result = await sign(key + failed);
      expect(result.type).toBe('failed');
      expect(JSON.stringify(result)).not.toContain(key);
    }
    mode='primary';
    const signed = await sign(key);
    expect(signed.type).toBe('success');
    const entry = {...signed,type:'api'}, get = async () => entry;
    mode='second';
    const second = {...await sign(key+'2'),type:'api'};
    const other = await plugin.provider.models({}, {auth:second});
    expect(Object.keys(other)).toEqual(['intern-s2', decider]);
    expect(other['intern-s2'].capabilities.input.image).toBe(true);
    const models = await plugin.provider.models({}, {auth:entry});
    expect(Object.keys(models)).toEqual(['glm-5.3','kimi-k3.1-pro',decider]);
    expect(models['glm-5.3'].capabilities.input.image).toBe(false);
    expect(models['kimi-k3.1-pro'].capabilities.input.image).toBe(true);
    expect(models[decider].decides).toBe(true);
    expect((await auth.usage(get)).windows).toEqual([]);
    const loader = await auth.loader(get);
    const req = model => ({method:'POST',body:JSON.stringify({model,messages:[{role:'user',content:'ok'}]})});
    const reads = calls.length;
    await expect(loader.fetch('https://example.invalid/chat/completions',req('glm-5.3'))).rejects.toThrow();
    for (const id of ['different', 'intern-s2', decider]) {
      await expect(loader.fetch(chat,req(id))).rejects.toThrow();
    }
    await expect(loader.fetch(decision,req('glm-5.3'))).rejects.toThrow();
    expect((await (await loader.fetch(chat,req('glm-5.3'))).json()).model).toBe('glm-5.3');
    const answer = await loader.fetch(decision, {method:'POST', body:JSON.stringify({
      model:provider+'/'+decider, questions:{animal:{type:'choice',choices:['cat','dog']}},
    })});
    expect(await answer.json()).toMatchObject({
      model:decider, questions:{animal:{criteria:{cat:'cat',dog:'dog'}}},
    });
    expect(calls.slice(reads)).toEqual([chat, decision]);
    expect(calls.every(u=>[base+'/models',chat,decision].includes(u)||new URL(u).pathname.endsWith('/public/models'))).toBe(true);
  } finally {
    globalThis.fetch=original;
  }
});

test('an empty result or revoked key clears previously cached permissions', async () => {
  for (const refused of [false, true]) {
    let read = 0;
    const catalog = createCatalog({
      refreshMs:0, fetchMeta:async () => [],
      fetchLive:async () => {
        if (!read++) return [{id:'intern-s2'}];
        if (refused) throw Object.assign(new Error('revoked'), {status:403});
        return [];
      },
    });
    await catalog.forKey(key);
    expect(catalog.permitsChat(key,'intern-s2')).toBe(true);
    if (refused) await expect(catalog.forKey(key)).rejects.toThrow();
    else expect(await catalog.forKey(key)).toEqual([]);
    expect(catalog.permitsChat(key,'intern-s2')).toBe(false);
  }
});

test('the external Chromium switch adds nothing for an API key: one sign-in, no option, no check-in, no debugging connection', async () => {
  // InkStone 0.1.20 can open its browser sign-ins and console renewals in an external Chromium when
  // INKSTONE_BROWSER_CDP names that browser's debugging endpoint. This distribution accepts an
  // existing key and keeps no console session, so the switch changes nothing an API key account does.
  const original = globalThis.fetch, named = process.env.INKSTONE_BROWSER_CDP;
  const cdp = 'http://127.0.0.1:9', cdpKey = key + '-cdp';
  const calls = [];
  process.env.INKSTONE_BROWSER_CDP = cdp;
  try {
    globalThis.fetch = async (url, options) => {
      calls.push(String(url));
      if (url === base + '/models') return Response.json({data:[{id:'glm-5.3', input_modalities:[{type:'text'}]},{id:decider}]});
      if (new URL(url).pathname.endsWith('/public/models')) return new Response('', {status:503});
      if ([chat, decision].includes(url)) {
        expect(options.redirect).toBe('error');
        return Response.json(JSON.parse(options.body));
      }
      throw Error('unexpected network request ' + url);
    };
    const plugin = await InkStoneAuthPlugin();
    const cfg = {};
    await plugin.config(cfg);
    const {auth} = plugin;
    expect(auth.methods.map(m=>m.type)).toEqual(['api']);
    expect(auth.methods[0].prompts.map(p=>p.key)).toEqual(['apiKey']);
    expect(auth.checkin).toBeUndefined();
    expect(auth.options).toBeUndefined();
    const signed = await auth.methods[0].authorize({apiKey:cdpKey});
    expect(signed.type).toBe('success');
    const entry = {...signed,type:'api'}, get = async () => entry;
    expect(Object.keys(await plugin.provider.models({}, {auth:entry}))).toEqual(['glm-5.3',decider]);
    expect((await auth.usage(get)).windows).toEqual([]);
    const loader = await auth.loader(get);
    const answer = await (await loader.fetch(chat, {method:'POST', body:JSON.stringify({model:'glm-5.3',messages:[{role:'user',content:'ok'}]})})).json();
    expect(answer.model).toBe('glm-5.3');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(u=>[base+'/models',chat,decision].includes(u)||new URL(u).pathname.endsWith('/public/models'))).toBe(true);
    expect(calls.some(u=>u.startsWith(cdp))).toBe(false);
  } finally {
    globalThis.fetch=original;
    if (named === undefined) delete process.env.INKSTONE_BROWSER_CDP; else process.env.INKSTONE_BROWSER_CDP = named;
  }
});

test('a key\'s models are free or rated as the console\'s public page prices them, read again after its ten minutes', async () => {
  // InkStone 0.1.23 and 0.1.24 write no price in the plugin: a model is free, or has a rate (1000
  // points = x1, to three significant digits), as the console's public models page prices it, not
  // as any list of the plugin's does. The page is read again after its ten minutes while the key's
  // own list is kept six hours, so a changed price reaches the list within minutes; nothing is free
  // or rated before a read, and a failed read keeps the prices last read. Each later read is eleven
  // minutes on, past the page's ten: the mocked clock goes on from where it is set.
  const original = globalThis.fetch;
  const minute = 60_000;
  const glm = 'glm-5.3', s2 = 'intern-s2';
  let page = null, pages = 0, lists = 0;
  const priced = (free, paid) => ({data:{models:[
    {id:glm, input_uncached_price:free[0], output_price:free[1]},
    {id:s2, input_uncached_price:paid[0], output_price:paid[1]},
    {id:decider, input_uncached_price:80, output_price:160},
  ]}});
  try {
    globalThis.fetch = async url => {
      if (url === base + '/models') {
        lists++;
        return Response.json({data:[{id:glm, input_modalities:[{type:'text'}]},
          {id:s2, input_modalities:[{type:'text'},{type:'image'}]},{id:decider}]});
      }
      if (new URL(url).pathname.endsWith('/public/models')) {
        pages++;
        return page ? Response.json(page()) : new Response('', {status:503});
      }
      throw Error('unexpected network request');
    };
    const plugin = await InkStoneAuthPlugin();
    const entry = {...await plugin.auth.methods[0].authorize({apiKey:key}), type:'api'};
    const prices = async () => {
      const models = await plugin.provider.models({}, {auth:entry});
      expect(Object.keys(models)).toEqual([glm, s2, decider]);
      return Object.fromEntries(Object.entries(models).map(([id, m]) => [id, {free:m.free, rate:m.rate}]));
    };
    // While the page can't be read, no model says free or rated: a failed read keeps no prices.
    expect(await prices()).toEqual({[glm]:{}, [s2]:{}, [decider]:{}});
    // The page answers: its prices are taken at the next read.
    page = () => priced([0, 0], [4000, 8000]);
    expect(await prices()).toEqual({[glm]:{free:true}, [s2]:{rate:4}, [decider]:{rate:0.08}});
    const read = [pages, lists];
    // The page changes its prices: within its ten minutes the list keeps the ones last read.
    page = () => priced([2000, 5000], [0, 0]);
    expect(await prices()).toEqual({[glm]:{free:true}, [s2]:{rate:4}, [decider]:{rate:0.08}});
    expect([pages, lists]).toEqual(read);
    // Past the page's ten minutes it is read again, and the list says the new prices; the key's own
    // list isn't read again.
    setSystemTime(new Date(Date.now() + 11 * minute));
    expect(await prices()).toEqual({[glm]:{rate:2}, [s2]:{free:true}, [decider]:{rate:0.08}});
    expect([pages, lists]).toEqual([read[0] + 1, read[1]]);
    // A page that can't be read then keeps the prices last read.
    setSystemTime(new Date(Date.now() + 11 * minute));
    page = null;
    expect(await prices()).toEqual({[glm]:{rate:2}, [s2]:{free:true}, [decider]:{rate:0.08}});
    expect([pages, lists]).toEqual([read[0] + 2, read[1]]);
    // A record without both prices is neither free nor rated.
    setSystemTime(new Date(Date.now() + 11 * minute));
    page = () => ({data:{models:[{id:glm, input_uncached_price:''}, {id:s2, output_price:0}]}});
    expect(await prices()).toEqual({[glm]:{}, [s2]:{}, [decider]:{}});
    expect([pages, lists]).toEqual([read[0] + 3, read[1]]);
  } finally {
    setSystemTime();
    globalThis.fetch = original;
  }
});

// InkStone 0.1.28 to 0.1.30 (plugins#3049): 端砚's vLLM compiles a tool's schema with xgrammar,
// which takes a regular subset; one `pattern` with a lookaround, a backreference, `\b`, `\p{…}` or
// `(?i)` made the whole tool-carrying request a 400. On LoongPass's chat path (chatFetch →
// rewriteBodyObj → sanitizeToolPatterns) such a pattern is dropped before the request and nothing
// else of the tool is touched; a plain pattern stays, and a body with nothing to drop goes on as
// it was written.
test('a tool schema pattern xgrammar cannot compile is dropped from an InkStone chat before it is sent', async () => {
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url, options) => {
    if (url === base + '/models') return Response.json({data:[{id:'glm-5.3', input_modalities:[{type:'text'}]}]});
    if (new URL(url).pathname.endsWith('/public/models')) return new Response('', {status:503});
    if (url === chat) { bodies.push(options.body); return Response.json(JSON.parse(options.body)); }
    throw Error('unexpected network request');
  };
  try {
    const plugin = await InkStoneAuthPlugin();
    await plugin.config({});
    const entry = {...await plugin.auth.methods[0].authorize({apiKey:key}), type:'api'};
    const loader = await plugin.auth.loader(async () => entry);
    const tool = pattern => ({type:'function', function:{name:'miniapp', description:'Open a mini app',
      parameters:{type:'object', properties:{path:{type:'string', pattern}}, required:['path']}}});
    const ask = tools => loader.fetch(chat, {method:'POST', body:JSON.stringify({model:'glm-5.3', messages:[{role:'user',content:'ok'}], tools})});
    // MiniMax Code's miniapp tool, whose path pattern has a lookaround
    expect((await ask([tool('^(?!/)[a-z]+$')])).status).toBe(200);
    const sent = JSON.parse(bodies[0]);
    expect(sent.tools[0].function.parameters).toEqual({type:'object', properties:{path:{type:'string'}}, required:['path']});
    expect([sent.model, sent.messages]).toEqual(['glm-5.3', [{role:'user', content:'ok'}]]);
    for (const pattern of ['(?i)^[a-z]+$', '^foo\\1$', '\\bword\\b', '^\\p{L}+$']) {
      await ask([tool(pattern)]);
      expect(JSON.parse(bodies.at(-1)).tools[0].function.parameters.properties.path).toEqual({type:'string'});
    }
    // a plain pattern stays, and with it the body as it was written
    await ask([tool('^[a-z]+$')]);
    expect(JSON.parse(bodies.at(-1)).tools[0].function.parameters.properties.path).toEqual({type:'string', pattern:'^[a-z]+$'});
    expect(bodies.at(-1)).toBe(JSON.stringify({model:'glm-5.3', messages:[{role:'user',content:'ok'}], tools:[tool('^[a-z]+$')]}));
    // a request of one schema the cleaner can't read is left alone, not refused
    const odd = JSON.stringify({model:'glm-5.3', messages:[{role:'user',content:'ok'}], tools:[{type:'function', function:{name:'odd', parameters:{type:'object', properties:{when:{type:'string', pattern:42}}}}}]});
    expect((await loader.fetch(chat, {method:'POST', body:odd})).status).toBe(200);
    expect(bodies.at(-1)).toBe(odd);
  } finally {
    globalThis.fetch = original;
  }
});
