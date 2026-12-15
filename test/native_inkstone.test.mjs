import { expect, test } from 'bun:test';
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
