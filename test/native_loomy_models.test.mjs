import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { LoomyAuthPlugin, _internal } from '../runtime/vendor/plugins/loomy/index.mjs';

const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

test('Loomy keeps the original image bytes and selects the vision purpose only for a Qwen image turn', async () => {
  const sent = [];
  globalThis.fetch = async (endpoint, init) => {
    sent.push({url:String(endpoint), body:JSON.parse(init.body), purpose:new Headers(init.headers).get('x-loomy-request-purpose')});
    return Response.json({model:'qwen3.8-flash', choices:[{message:{content:'fixture'}}]});
  };
  const hooks = await LoomyAuthPlugin();
  const loader = await hooks.auth.loader(async () => ({type:'oauth', access:'fixture'}));
  const send = body => loader.fetch('https://fixture.invalid/chat/completions', {method:'POST', body:JSON.stringify(body)});
  const image = {type:'image_url', image_url:{url:'data:image/png;base64,AAEC/w==', detail:'high'}};
  const request = {model:'qwen3.8-flash', messages:[
    {role:'user', content:[image, {type:'text', text:'Read both.'},
      {type:'image_url', image_url:{url:'data:image/jpeg;base64,/9j/AA=='}}]},
    {role:'assistant', content:'OK'}, {role:'user', content:'Which one came first?'},
  ]};
  expect((await (await send(request)).json()).model).toBe(request.model);
  expect(sent).toEqual([{url:'https://loomyad.xunfei.cn/api/v1/chat/completions', body:request, purpose:'kb.vision'}]);
  await send({model:request.model, stream:true, messages:[{role:'user',content:[{type:'input_image',image_url:image.image_url.url,detail:'high'}]}]});
  expect(sent.at(-1).purpose).toBe('kb.vision');
  expect(sent.at(-1).body.messages[0].content).toEqual([image]);
  const invalid = await send({model:request.model, messages:[{role:'user',content:[{type:'input_image',image_url:42,detail:'high'}]}]});
  expect(invalid.status).toBe(400);
  const blank = await send({model:request.model, messages:[{role:'user',content:[{type:'image_url',image_url:{url:'  '}}]}]});
  expect(blank.status).toBe(400);
  expect(sent).toHaveLength(2);
  for (const model of [request.model, 'Hy4-Flash', 'GLM-5.3-Flash', 'deepseek-v4.1-flash-1214']) {
    const text = {model, messages:[{role:'user',content:[{type:'text', text:JSON.stringify(image)}]}]};
    await send(text);
    expect(sent.at(-1)).toMatchObject({body:text, purpose:null});
  }
});

test('Loomy declines a picture before dispatch when its vision route would substitute Qwen', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({choices:[]}); };
  const hooks = await LoomyAuthPlugin();
  const loader = await hooks.auth.loader(async () => ({type:'oauth',access:'fixture'}));
  for (const model of ['deepseek-v4.1-flash-1214', 'Hy4-Flash', 'GLM-5.3-Flash']) {
    for (const part of [
      {type:'image_url', image_url:{url:'data:image/png;base64,AQID'}},
      {type:'input_image', image_url:'data:image/jpeg;base64,/9j/AA=='},
    ]) {
      const messages = [{role:'user',content:[{type:'text',text:'Read.'},part]}];
      const response = await loader.fetch('https://fixture.invalid/chat/completions', {
        method:'POST', body:JSON.stringify({model, messages, stream:true}),
      });
      expect(response.status).toBe(422);
      expect(response.headers.get('x-magpie-shape-refused')).toBe('1');
      const message = (await response.json()).error.message;
      expect(message).toContain(model);
      expect(message).toContain('qwen3.8-flash');
    }
  }
  expect(calls).toBe(0);
});

test('Loomy preserves other image parts and marks inline images only for the legacy DeepSeek wire format', async () => {
  const image = 'data:image/png;base64,AAEC/w==';
  const url = 'https://example.invalid/card.png';
  const messages = [{role:'user', content:[
    {type:'text', text:'Read both images.'}, {type:'image_url', image_url:{url:image}},
    {type:'image_url', image_url:{url}},
  ]}];
  const sent = [];
  globalThis.fetch = async (endpoint, init) => {
    expect(String(endpoint)).toBe('https://loomyad.xunfei.cn/api/v1/chat/completions');
    sent.push(JSON.parse(init.body));
    return Response.json({choices:[{message:{content:'fixture'}}]});
  };
  const hooks = await LoomyAuthPlugin();
  const loader = await hooks.auth.loader(async () => ({type:'oauth', access:'fixture'}));
  const request = model => loader.fetch('https://fixture.invalid/chat/completions', {
    method:'POST', body:JSON.stringify({model, messages}),
  });
  for (const model of ['DeepSeek-V4.1-Flash', 'deepseek-v4.1-flash-1017']) {
    await request(model);
    expect(sent.at(-1).messages).toEqual(messages);
  }
  await request('deepseek-v4-flash-0731');
  expect(sent.at(-1).messages[0].content).toEqual([
    {type:'text', text:`Read both images.\n<image_base64>${image}</image_base64>`},
    {type:'image_url', image_url:{url}},
  ]);
});

test('Loomy marks the authenticated points wallet as individual and retains its absolute balance', async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.pathname).toBe('/api/v2/points/records');
    return Response.json({code:'000000', data:{dailyBalance:40.25, balance:59.75}});
  };
  const hooks = await LoomyAuthPlugin();
  const usage = await hooks.auth.usage(async () => ({type:'oauth',access:'fixture',uid:'user'}));
  expect(usage.walletScope).toBe('account');
  expect(usage.windows.find(w => !w.aside)).toMatchObject({balance:100, unit:'credits'});
});

test('Loomy advertises only remote reasoning tiers and preserves requested xhigh on the wire', async () => {
  const efforts = ['none','low','medium','high','xhigh'];
  const entry = {id:'Future',name:'Future',capabilities:{reasoning:true},reasoning_efforts:efforts,default_reasoning_effort:'low'};
  const sent = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/models') return Response.json({code:'000000',data:[entry]});
    if (url.pathname === '/api/v1/chat/completions') {
      sent.push(JSON.parse(init.body));
      return Response.json({choices:[]});
    }
    throw new Error('Unexpected fixture endpoint '+url.pathname);
  };
  const hooks = await LoomyAuthPlugin();
  const auth = {type:'oauth',access:'synthetic',refresh:'',expires:0};
  const models = await hooks.provider.models({id:'loomy',models:{}},{auth});
  expect(models.Future).toMatchObject({
    id:'Future',providerID:'loomy',api:{id:'Future',npm:'@ai-sdk/openai-compatible',url:'https://loomyad.xunfei.cn/api/v1'},
    capabilities:{reasoning:true},
  });
  expect(Object.keys(models.Future.variants ?? {})).toEqual(efforts);
  expect(models.Future.variants.xhigh).toEqual({reasoningEffort:'xhigh'});
  expect(models.Future.options).toMatchObject({reasoningEffort:'low'});
  expect(_internal.catalogModel({id:'Unknown',capabilities:{reasoning:true}}).config.variants).toBeUndefined();
  const loader = await hooks.auth.loader(async()=>auth);
  for (const reasoning of [{reasoning_effort:'xhigh'},{reasoning:{effort:'xhigh'}}]) {
    const response = await loader.fetch('https://fixture.invalid/chat/completions',{
      method:'POST',body:JSON.stringify({model:'Future',messages:[],...reasoning}),
    });
    expect(response.status).toBe(200);
    expect(sent.at(-1)).toMatchObject(reasoning);
  }
  for (const effort of ['none','xhigh']) {
    await loader.fetch('https://fixture.invalid/chat/completions',{
      method:'POST',headers:{'x-magpie-effort':effort},body:JSON.stringify({model:'Future',messages:[]}),
    });
    expect(sent.at(-1).reasoning_effort).toBe(effort);
  }
  await loader.fetch('https://fixture.invalid/chat/completions',{
    method:'POST',headers:{'x-magpie-effort':'xhigh'},body:JSON.stringify({model:'Future',reasoning_effort:'low',messages:[]}),
  });
  expect(sent.at(-1).reasoning_effort).toBe('low');
  await loader.fetch('https://fixture.invalid/chat/completions',{method:'POST',body:JSON.stringify({model:'Future',messages:[]})});
  expect(sent.at(-1).reasoning_effort).toBeUndefined();
});

test('Loomy live existing and new models retain usable native URLs and capabilities through host RPC', async () => {
  const directory = await mkdtemp(join(tmpdir(),'loongpass-loomy-catalog-'));
  const entry = join(directory,'entry.mjs');
  const entries = ['DeepSeek-V4.1-Flash','Fresh'].map(id=>({id,name:id,capabilities:{reasoning:true,function_calling:true,vision:false},context_window:1048576,max_tokens:384000,reasoning_efforts:['none','xhigh']}));
  await writeFile(entry, `globalThis.fetch = async input => {
    if (new URL(String(input)).pathname !== '/api/v1/models') throw new Error('Network forbidden');
    return Response.json({code:'000000',data:${JSON.stringify(entries)}});
  }; await import(${JSON.stringify(pathToFileURL(resolve('runtime/vendor/magpie/host.js')).href)});`);
  const child = spawn(process.execPath,[entry],{cwd:directory,env:{...process.env,HOME:directory,USERPROFILE:directory},stdio:['pipe','pipe','ignore']});
  const exited = new Promise(resolve=>child.once('exit',resolve));
  const lines = createInterface({input:child.stdout});
  const pending = new Map(); let next = 0;
  lines.on('line',line=>{
    const message = JSON.parse(line),p = pending.get(message.id);
    if (!p) return;
    clearTimeout(p.timer);pending.delete(message.id);
    if(message.error)p.reject(new Error(message.error.message));else p.resolve(message.result);
  });
  const rpc=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++next,timer=setTimeout(()=>reject(new Error('RPC timeout')),4000);
    pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');
  });
  try {
    await rpc('init',{directory,authPath:join(directory,'plugin-auth.json'),plugins:[{spec:'fixture-loomy',target:resolve('runtime/vendor/plugins/loomy/index.mjs')}]});
    await rpc('import',{provider:'loomy',key:'loomy#synthetic',auth:{type:'oauth',uid:'synthetic',accountId:'synthetic',access:'synthetic',refresh:'',expires:0}});
    const rows=await rpc('providers');
    for(const id of ['DeepSeek-V4.1-Flash','Fresh']) {
      expect(rows[0].models.find(m=>m.id===id)).toMatchObject({
        apiId:id,npm:'@ai-sdk/openai-compatible',url:'https://loomyad.xunfei.cn/api/v1',reasoning:true,
        context:1048576,output:384000,variants:['none','xhigh'],image:false,imageSaid:true,
      });
    }
  } finally {
    child.stdin.end();const timer=setTimeout(()=>child.kill(),1500);
    await exited;clearTimeout(timer);lines.close();for(const p of pending.values())clearTimeout(p.timer);
    await rm(directory,{recursive:true,force:true});
  }
});

test('Loomy says what each listed model takes and makes, and lists no static id the account leaves out', async () => {
  // Loomy 0.1.16 reads each /api/v1/models row the way its own client does:
  // a row of type "image" or "video" makes that, the flat input list only adds.
  let entries = [
    {id:'qwen-3.8-max',type:'chat',input_modalities:['text'],context_length:262144,max_output_tokens:32768},
    {id:'seedream-4.0',type:'image',input_modalities:['text','image']},
    {id:'seedance-2.0',type:'video',input_modalities:['text']},
    {id:'Fresh',type:'chat',capabilities:{input_modalities:['text','image'],output_modalities:['text'],reasoning:true},reasoning_efforts:['none','xhigh']},
  ];
  globalThis.fetch = async (input) => {
    expect(new URL(String(input)).pathname).toBe('/api/v1/models');
    return Response.json({code:'000000',data:entries});
  };
  const hooks = await LoomyAuthPlugin();
  const config = {provider:{}};
  await hooks.config(config);
  const table = Object.keys(config.provider.loomy.models);
  expect(table).toContain('GLM-5.3-Flash');
  const auth = {type:'oauth',access:'synthetic',refresh:'',expires:0};
  const models = await hooks.provider.models(config.provider.loomy,{auth});
  expect(Object.keys(models).sort()).toEqual(['Fresh','auto','qwen-3.8-max','seedance-2.0','seedream-4.0'].sort());
  const kinds = list => Object.fromEntries(['text','image','audio','video','pdf'].map(k => [k,list.includes(k)]));
  // A video model used to go as one that answers in text.
  expect(models['seedance-2.0'].capabilities.output).toEqual(kinds(['video']));
  expect(models['seedance-2.0'].capabilities.input).toEqual({text:true});
  expect(models['seedream-4.0'].capabilities).toMatchObject({output:kinds(['image']),input:{text:true,image:true},attachment:true});
  expect(models.Fresh.capabilities).toMatchObject({output:kinds(['text']),input:kinds(['text','image']),attachment:true,reasoning:true});
  // LoongPass's own additions to a listed model are kept: its reasoning levels and native route.
  expect(Object.keys(models.Fresh.variants)).toEqual(['none','xhigh']);
  expect(models.Fresh).toMatchObject({providerID:'loomy',api:{id:'Fresh',npm:'@ai-sdk/openai-compatible',url:'https://loomyad.xunfei.cn/api/v1'}});
  // The flat input list is known to leave image out (qwen-3.8-max): it adds text and takes nothing away.
  expect(models['qwen-3.8-max'].capabilities.input.text).toBe(true);
  expect(models['qwen-3.8-max'].limit).toEqual({context:262144,output:32768});
  // Loomy answers an id it no longer lists with another model and a 200, so an unlisted static id is not given.
  expect(models['GLM-5.3-Flash']).toBeUndefined();
  // An empty list says nothing about the account: the static table stays.
  await hooks.config(config);
  entries = [];
  const kept = await hooks.provider.models(config.provider.loomy,{auth});
  expect(Object.keys(kept).sort()).toEqual([...table,'Fresh','seedance-2.0','seedream-4.0'].sort());
});

test('Loomy video and image models reach the host with what they make, and an unlisted static id is gone', async () => {
  const directory = await mkdtemp(join(tmpdir(),'loongpass-loomy-kinds-'));
  const entry = join(directory,'entry.mjs');
  const entries = [
    {id:'DeepSeek-V4.1-Flash',type:'chat',input_modalities:['text']},
    {id:'seedream-4.0',type:'image',input_modalities:['text','image']},
    {id:'seedance-2.0',type:'video',input_modalities:['text']},
  ];
  await writeFile(entry, `globalThis.fetch = async input => {
    if (new URL(String(input)).pathname !== '/api/v1/models') throw new Error('Network forbidden');
    return Response.json({code:'000000',data:${JSON.stringify(entries)}});
  }; await import(${JSON.stringify(pathToFileURL(resolve('runtime/vendor/magpie/host.js')).href)});`);
  const child = spawn(process.execPath,[entry],{cwd:directory,env:{...process.env,HOME:directory,USERPROFILE:directory},stdio:['pipe','pipe','ignore']});
  const exited = new Promise(resolve=>child.once('exit',resolve));
  const lines = createInterface({input:child.stdout});
  const pending = new Map(); let next = 0;
  lines.on('line',line=>{
    const message = JSON.parse(line),p = pending.get(message.id);
    if (!p) return;
    clearTimeout(p.timer);pending.delete(message.id);
    if(message.error)p.reject(new Error(message.error.message));else p.resolve(message.result);
  });
  const rpc=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++next,timer=setTimeout(()=>reject(new Error('RPC timeout')),4000);
    pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');
  });
  try {
    await rpc('init',{directory,authPath:join(directory,'plugin-auth.json'),plugins:[{spec:'fixture-loomy',target:resolve('runtime/vendor/plugins/loomy/index.mjs')}]});
    await rpc('import',{provider:'loomy',key:'loomy#synthetic',auth:{type:'oauth',uid:'synthetic',accountId:'synthetic',access:'synthetic',refresh:'',expires:0}});
    const rows=await rpc('providers');
    const ids=rows[0].models.map(m=>m.id);
    expect(ids).toContain('DeepSeek-V4.1-Flash');
    expect(ids).toContain('auto');
    expect(ids).not.toContain('GLM-5.3-Flash');
    // the row the desktop reads: a video model gives video, an image model image
    expect(rows[0].models.find(m=>m.id==='seedance-2.0')).toMatchObject({outputs:['video'],outputsSaid:true,apiId:'seedance-2.0'});
    expect(rows[0].models.find(m=>m.id==='seedream-4.0')).toMatchObject({outputs:['image'],outputsSaid:true,image:true,imageSaid:true});
    expect(rows[0].models.find(m=>m.id==='DeepSeek-V4.1-Flash')).toMatchObject({outputs:['text'],outputsSaid:true});
  } finally {
    child.stdin.end();const timer=setTimeout(()=>child.kill(),1500);
    await exited;clearTimeout(timer);lines.close();for(const p of pending.values())clearTimeout(p.timer);
    await rm(directory,{recursive:true,force:true});
  }
});

test('Loomy does not report a response it could not read as an empty one', async () => {
  // Loomy 0.1.20 (magpie-plugins#2342): a read that threw is not a body that arrived empty
  let status = 200;
  globalThis.fetch = async (endpoint, init) => {
    expect(String(endpoint)).toBe('https://loomyad.xunfei.cn/api/workspace/points');
    expect(new Headers(init.headers).get('token')).toBe('synthetic-session');
    return { status, ok: status < 400, text: async () => { throw new Error('stream reset'); } };
  };
  const read = () => _internal.tokenRequest('GET', '/api/workspace/points', 'synthetic-session').then(() => null, error => error);
  for (const [code, said] of [
    [200, 'Loomy 接口返回 HTTP 200，响应读不出来：stream reset'],
    [500, 'Loomy 接口返回 HTTP 500，响应读不出来：stream reset'],
    [403, 'Loomy 网关返回 HTTP 403，不是登录失效（Loomy 的登录失效是 HTTP 200 加业务码 100002），多半是代理或网络拦截了这次请求：响应读不出来：stream reset'],
  ]) {
    status = code;
    const error = await read();
    expect(error?.message).toBe(said);
    // a refusal that could not be read says nothing about the sign-in: it is not a lapsed one
    expect(error?.signIn).toBeUndefined();
  }
  // a body that arrived empty is still the vendor saying nothing
  globalThis.fetch = async () => new Response('', { status: 200 });
  expect((await read())?.message).toBe('Loomy 接口返回了无法解析的内容');
});
