import { expect, test } from 'bun:test';
import { InkStoneAuthPlugin } from '../runtime/vendor/plugins/inkstone/index.mjs';

const base = 'https://discovery-api.intern-ai.org.cn/v1';
const provider = 'intern-inkstone', model = 'intern-s2';
const key = 'sk-synthetic-inkstone';
const chat = base + '/chat/completions';

test('InkStone only accepts a key with access to the verified model, without browser or reward actions', async () => {
  const original = globalThis.fetch;
  const calls = [];
  try {
    let mode = 'unavailable';
    globalThis.fetch = async (url, options) => {
      calls.push(url);
      if (url === base + '/models') {
        if (mode === 'unavailable') return new Response(key,{status:503});
        return Response.json({data:[{id:'different'},...(mode==='valid' ? [{id:model,input_modalities:['text','image']}] : [])]});
      }
      if (new URL(url).pathname.endsWith('/public/models')) return Response.json({data:[]});
      if (url === chat) return Response.json({ok:true,model:JSON.parse(options.body).model});
      throw Error('unexpected network request');
    };
    const plugin = await InkStoneAuthPlugin();
    const cfg = {};
    await plugin.config(cfg);
    expect(Object.keys(cfg.provider[provider].models)).toEqual([model]);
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
    mode='valid';
    const signed = await sign(key);
    expect(signed.type).toBe('success');
    const entry = {...signed,type:'api'}, get = async () => entry;
    const models = await plugin.provider.models({}, {auth:entry});
    expect(Object.keys(models)).toEqual([model]);
    expect(models[model].capabilities.input.image).toBe(true);
    expect((await auth.usage(get)).windows).toEqual([]);
    const loader = await auth.loader(get);
    const req = id => ({method:'POST',body:JSON.stringify({model:id,messages:[{role:'user',content:'ok'}]})});
    await expect(loader.fetch('https://example.invalid/chat/completions',req(model))).rejects.toThrow();
    await expect(loader.fetch(chat,req('different'))).rejects.toThrow();
    await expect(loader.fetch(base+'/systemone',req(model))).rejects.toThrow();
    expect((await (await loader.fetch(chat,req(model))).json()).model).toBe(model);
    expect(calls.filter(u=>u===chat)).toHaveLength(1);
    expect(calls.every(u=>[base+'/models',chat].includes(u)||new URL(u).pathname.endsWith('/public/models'))).toBe(true);
  } finally {
    globalThis.fetch=original;
  }
});
