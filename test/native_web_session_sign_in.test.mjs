// Loomy's web session (the loomy_web_session cookie its daily check-in runs on) used to be a
// value users had to copy out of a browser by hand. The plugin now says, on the prompt that asks
// for it, where a client with its own web view signs in and which cookie the site sets there, and
// the host passes that on with the prompt. Synthetic plugins only; no network, no account.
import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { LoomyAuthPlugin } from '../runtime/vendor/plugins/loomy/index.mjs';

const webLogin = { url: 'https://loomy.xunfei.cn/login', cookie: 'loomy_web_session' };

test('Loomy declares the website sign-in and its cookie on every prompt that asks for the web session', async () => {
  const hooks = await LoomyAuthPlugin({ client: { auth: { set: async () => {} } } });
  const asking = hooks.auth.methods.filter(m => (m.prompts ?? []).some(p => p.key === 'webSession'));
  expect(asking.map(m => m.label)).toEqual([
    '短信验证码登录（SMS sign-in）', '手动粘贴 session 或 JSON（Paste token / JSON）', '只更新网页会话（Web session only）',
  ]);
  for (const method of asking) expect(method.prompts.find(p => p.key === 'webSession').webLogin).toEqual(webLogin);
  // A prompt that is not the web session names no sign-in page.
  for (const method of hooks.auth.methods)
    for (const prompt of method.prompts ?? [])
      if (prompt.key !== 'webSession') expect(prompt.webLogin).toBeUndefined();
});

test('the host passes a prompt\'s web sign-in to the client and nothing of it to other prompts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-web-login-'));
  const authPath = join(directory, 'plugin-auth.json');
  const fixture = join(directory, 'fixture.mjs');
  await writeFile(fixture, `export const Fixture = async () => ({ auth: {
    provider:'fixture', methods:[
      {type:'oauth',label:'web session',prompts:[
        {type:'text',key:'phone',message:'Phone'},
        {type:'password',key:'webSession',message:'Web session',webLogin:${JSON.stringify(webLogin)}}
      ],authorize:async()=>({type:'failed',error:'not signed in'})},
      {type:'api',label:'key',prompts:[{type:'password',key:'secret',message:'Key'}],authorize:async i=>({type:'success',key:i.secret})}
    ]
  }});`);
  const child = spawn(process.execPath, [resolve('runtime/vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const pending = new Map(); let next = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line), p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id); clearTimeout(p.timer);
    if (message.error) p.reject(new Error(message.error.message)); else p.resolve(message.result);
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout')); }, 4000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  try {
    await rpc('init', { authPath, directory, plugins: [{ spec:'auth-fixture', target:fixture }] });
    const first = await rpc('prompt', {provider:'fixture', method:0, inputs:{}});
    expect(first.prompt).toMatchObject({key:'phone'});
    expect(first.prompt.webLogin).toBeUndefined();
    const second = await rpc('prompt', {provider:'fixture', method:0, inputs:{phone:'13800000000'}});
    expect(second.prompt).toMatchObject({key:'webSession', type:'password', webLogin});
    const other = await rpc('prompt', {provider:'fixture', method:1, inputs:{}});
    expect(other.prompt).toMatchObject({key:'secret'});
    expect(other.prompt.webLogin).toBeUndefined();
    expect(await rpc('prompt', {provider:'fixture', method:0, inputs:{phone:'13800000000', webSession:'typed'}})).toEqual({prompt:null});
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited; clearTimeout(timer); lines.close();
    for (const p of pending.values()) clearTimeout(p.timer);
    await rm(directory, { recursive:true, force:true });
  }
});
