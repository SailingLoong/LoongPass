// The adopted native host owns auth persistence. All accounts and hooks here
// are synthetic and isolated; no vendor or installed client's data is read.
import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

test('native auth keeps access-only OAuth, refuses empty success and excludes typed secrets from API metadata', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-auth-'));
  const authPath = join(directory, 'plugin-auth.json');
  const fixture = join(directory, 'fixture.mjs');
  await writeFile(fixture, `export const Fixture = async () => ({ auth: {
    provider:'fixture', methods:[
      {type:'oauth',label:'access only',authorize:async()=>({method:'auto',callback:async()=>({type:'success',access:'synthetic-access',uid:'official-access'})})},
      {type:'oauth',label:'empty',authorize:async()=>({method:'auto',callback:async()=>({type:'success'})})},
      {type:'api',label:'typed key',prompts:[
        {type:'password',key:'secret',message:'Key'},
        {type:'select',key:'site',message:'Site',options:[{label:'CN',value:'cn'}]}
      ],authorize:async inputs=>({type:'success',key:inputs.secret,metadata:{official:'account-a'}})}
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
    const start = await rpc('authorize', {provider:'fixture', method:0});
    expect((await rpc('callback', {session:start.session})).ok).toBe(true);
    expect(Object.values(await rpc('authSnapshot'))).toContainEqual(expect.objectContaining({access:'synthetic-access', refresh:''}));
    let saved = JSON.parse(await readFile(authPath, 'utf8'));
    expect(Object.values(saved)).toContainEqual(expect.objectContaining({access:'synthetic-access', refresh:''}));

    const empty = await rpc('authorize', {provider:'fixture', method:1});
    expect((await rpc('callback', {session:empty.session})).ok).toBe(false);
    expect(JSON.parse(await readFile(authPath, 'utf8'))).toEqual(saved);

    const result = await rpc('apiKey', {provider:'fixture', method:2, inputs:{secret:'synthetic-key',site:'cn'}, accountId:'cn:official'});
    expect(result.ok).toBe(true);
    saved = JSON.parse(await readFile(authPath, 'utf8'));
    expect(saved[result.account]).toMatchObject({type:'api',key:'synthetic-key',accountId:'cn:official',metadata:{site:'cn',official:'account-a'}});
    expect(saved[result.account].metadata.secret).toBeUndefined();
    const catalog = await rpc('providers');
    expect(catalog[0].methods[2]).toMatchObject({keyAsked:true});
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited; clearTimeout(timer); lines.close();
    for (const p of pending.values()) clearTimeout(p.timer);
    await rm(directory, { recursive:true, force:true });
  }
});

test('native host auth.lock serializes renewal, reports renewing count, and MiniMax adopts a concurrent rotation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-lock-'));
  const authPath = join(directory, 'plugin-auth.json');
  const preload = join(directory, 'preload.mjs');
  const fixture = join(directory, 'lock-fixture.mjs');
  const accountKey = 'minimax-code#acct';
  const lockPath = `${authPath}.renew-${createHash('sha256').update(accountKey).digest('hex').slice(0, 16)}.lock`;
  const future = Date.now() + 3600_000;
  const initialAuth = {
    [accountKey]: {
      type: 'oauth',
      access: 'old-mini-access',
      refresh: 'old-mini-refresh',
      expires: future,
      realUserID: 'mini-user-1',
    },
    'lock-fixture#reentrant': {
      type: 'oauth',
      access: 'reentrant-access',
      refresh: 'reentrant-refresh',
      expires: future,
    },
  };
  await writeFile(authPath, JSON.stringify(initialAuth));
  await writeFile(fixture, `
    export const LockFixture = async ({ client }) => ({
      auth: {
        provider: 'lock-fixture',
        methods: [],
        async usage() {
          return client.auth.lock({ path: { id: 'lock-fixture' } }, async (outer) => {
            const inner = await client.auth.lock({ path: { id: 'lock-fixture' } }, async (stored) => stored?.access);
            return { balance: outer?.access === inner ? inner : 'mismatch', windows: [] };
          });
        },
      },
    });
  `);
  await writeFile(preload, `
    import { appendFileSync, unlinkSync, writeFileSync } from 'node:fs';
    const authPath = ${JSON.stringify(authPath)};
    const lockPath = ${JSON.stringify(lockPath)};
    const peerAuth = ${JSON.stringify({
      ...initialAuth,
      [accountKey]: {
        type: 'oauth',
        access: 'peer-mini-access',
        refresh: 'peer-mini-refresh',
        expires: future + 3600_000,
        realUserID: 'mini-user-1',
      },
    })};
    let lockedOnce = false;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const bearer = new Headers(init.headers).get('authorization');
      appendFileSync('calls.jsonl', JSON.stringify({ pathname: url.pathname, bearer }) + '\\n');
      if (url.pathname === '/oauth2/token') {
        throw Error('Refresh token must not be double-spent after peer rotation');
      }
      if (bearer === 'Bearer old-mini-access') {
        if (!lockedOnce) {
          lockedOnce = true;
          writeFileSync(lockPath, JSON.stringify({ pid: process.pid, host: '', at: Date.now(), n: 'peer' }), { mode: 0o600 });
          setTimeout(() => {
            writeFileSync(authPath, JSON.stringify(peerAuth, null, 2) + '\\n');
            try { unlinkSync(lockPath); } catch {}
          }, 60);
        }
        return new Response(JSON.stringify({ statusInfo: { code: 1000048, message: 'unauthorized' } }), { status: 401 });
      }
      if (url.pathname === '/v1/api/user/info') return Response.json({ statusInfo: { code: 0 }, data: { realUserID: 'mini-user-1' } });
      if (url.pathname === '/matrix/api/v1/user/get_user_extra_info') return Response.json({ statusInfo: { code: 0 }, data: {} });
      if (url.pathname === '/matrix/api/v1/commerce/get_membership_info') return Response.json({ statusInfo: { code: 0 }, data: {} });
      if (url.pathname === '/minimax-cloud/api/v1/credit/details') return Response.json({ statusInfo: { code: 0 }, data: { total_amount: '10', credit_list: [] } });
      if (url.pathname.includes('checkin')) return Response.json({ statusInfo: { code: 0 }, data: { canCheckIn: false, checkedInToday: true } });
      return Response.json({ statusInfo: { code: 0 }, data: {} });
    };
  `);
  const child = spawn(process.execPath, ['--preload', preload, resolve('runtime/vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const pending = new Map();
  const renewingCounts = [];
  let next = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line);
    if (message.event === 'renewing') {
      renewingCounts.push(message.count);
      return;
    }
    const p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id); clearTimeout(p.timer);
    if (message.error) p.reject(new Error(message.error.message)); else p.resolve(message.result);
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout')); }, 6000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  try {
    const initialized = await rpc('init', {
      authPath,
      directory,
      plugins: [
        { spec: 'lock-fixture', target: fixture },
        { spec: 'minimax', target: resolve('runtime/vendor/plugins/minimax/index.mjs') },
      ],
    });
    expect(initialized.plugins.every(p => !p.error)).toBe(true);

    // 1. Reentrant client.auth.lock succeeds without deadlocking and balances renewing counts.
    const reentrant = await rpc('usage', { provider: 'lock-fixture', account: 'lock-fixture#reentrant' });
    expect(reentrant.balance).toBe('reentrant-access');

    // 2. MiniMax 401 renewal enters client.auth.lock, waits on peer lock, and adopts the rotated token without calling /oauth2/token.
    const status = await rpc('checkinStatus', { provider: 'minimax-code', account: accountKey });
    expect(status.outcome).not.toBe('failed');
    const seenCalls = (await readFile(join(directory, 'calls.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    expect(seenCalls.some(c => c.pathname === '/oauth2/token')).toBe(false);
    expect(seenCalls.some(c => c.bearer === 'Bearer old-mini-access')).toBe(true);
    expect(seenCalls.some(c => c.bearer === 'Bearer peer-mini-access')).toBe(true);
    expect(renewingCounts).toContain(1);
    expect(renewingCounts.at(-1)).toBe(0);
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited; clearTimeout(timer); lines.close();
    for (const p of pending.values()) clearTimeout(p.timer);
    try { await unlink(lockPath); } catch {}
    await rm(directory, { recursive: true, force: true });
  }
});

test('native host renews nothing while plugin-auth.json can\'t be read, though its .bak holds the sign-in: not under auth.lock, nor as its own renewal', async () => {
  // The host of magpie be52fb84a9 starts a renewal, its own or a plugin's under client.auth.lock, only
  // from plugin-auth.json as it is saved now: the last good read or the .bak can hold a refresh token
  // another host spent since (plugins#2156). A file that can't be read renews nothing; the sign-in is
  // kept and renewed on a later try.
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-unread-'));
  const authPath = join(directory, 'plugin-auth.json');
  const fixture = join(directory, 'unread-fixture.mjs');
  const ran = join(directory, 'ran');
  const held = 'lock-fixture#held', due = 'lock-fixture#due';
  const unreadable = "plugin-auth.json can't be read (it doesn't parse); not renewed now, so no refresh token is spent twice";
  const records = {
    [held]: { type: 'oauth', access: 'held-access', refresh: 'held-refresh', expires: Date.now() + 2 * 86400_000 },
    [due]: { type: 'oauth', access: 'due-access', refresh: 'due-refresh', expires: Date.now() - 60_000 },
  };
  await writeFile(authPath, JSON.stringify(records, null, 2) + '\n');
  await writeFile(authPath + '.bak', JSON.stringify(records, null, 2) + '\n');
  // refresh stands for the vendor's token endpoint: a renewal asks it, and only a renewal does, and
  // each answer is a new token. The token it gives is due again at once (its life is the lead).
  await writeFile(fixture, `
    import { appendFileSync } from 'node:fs';
    const ran = ${JSON.stringify(ran)};
    let given = 0;
    export const UnreadFixture = async ({ client }) => ({
      auth: {
        provider: 'lock-fixture', methods: [], rotating: true, refreshLead: 3600_000,
        async refresh() {
          appendFileSync(ran, 'refresh\\n');
          return { access: 'renewed-access-' + ++given, refresh: 'renewed-refresh-' + given, expires: Date.now() + 3600_000 };
        },
        async usage() {
          return client.auth.lock({ path: { id: 'lock-fixture' } }, async (stored) => {
            appendFileSync(ran, 'lock\\n');
            return { balance: stored?.access ?? 'none', windows: [] };
          });
        },
      },
    });
  `);
  const child = spawn(process.execPath, [resolve('runtime/vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const pending = new Map();
  const events = [];
  let next = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line);
    if (message.id === undefined) {
      events.push(message);
      return;
    }
    const p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id); clearTimeout(p.timer);
    if (message.error) p.reject(new Error(message.error.message)); else p.resolve(message.result);
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('RPC timeout')); }, 6000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  const asked = async () => (await readFile(ran, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  const usage = () => rpc('usage', { provider: 'lock-fixture', account: held });
  const maintain = () => rpc('keepSignedIn', { provider: 'lock-fixture', account: due });
  const warnings = () => events.filter(e => e.event === 'log' && e.level === 'warn').map(e => e.message);
  try {
    const initialized = await rpc('init', { authPath, directory, plugins: [{ spec: 'lock-fixture', target: fixture }] });
    expect(initialized.plugins.every(p => !p.error)).toBe(true);

    // 1. Readable: the lock runs what is asked of it with the sign-in as saved, and a due sign-in is renewed.
    expect(await usage()).toMatchObject({ balance: 'held-access', windows: [] });
    expect(await maintain()).toEqual({ due: true, renewed: true, waiting: false, gone: false, error: '' });
    const restored = await readFile(authPath, 'utf8');
    expect(JSON.parse(restored)[due]).toMatchObject({ access: 'renewed-access-1', refresh: 'renewed-refresh-1' });
    expect(await asked()).toEqual(['lock', 'refresh']);

    // 2. Unreadable: the lock runs nothing and says why; the host's own renewal asks the vendor
    //    nothing, keeps the sign-in, and says so in the log and to keepSignedIn.
    await writeFile(authPath, restored.slice(0, restored.length / 2));
    events.length = 0;
    const refusal = await usage().then(() => null, error => error);
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.message).toBe(unreadable);
    expect(await asked()).toEqual(['lock', 'refresh']);
    expect(await maintain()).toEqual({ due: true, renewed: false, waiting: false, gone: false, error: unreadable });
    // asked again at once, it isn't tried again until half a minute on
    expect(await maintain()).toEqual({ due: true, renewed: false, waiting: true, gone: false, error: unreadable });
    expect(await asked()).toEqual(['lock', 'refresh']);
    expect(warnings()).toEqual([`lock-fixture: auth.refresh: ${unreadable}; the sign-in is kept and renewed on a later try`]);

    // 3. Readable again: the lock runs at once, and the renewal is made at its next ask, of the
    //    sign-in as saved then (not the .bak's the failed one was of).
    await writeFile(authPath, restored);
    expect(await usage()).toMatchObject({ balance: 'held-access', windows: [] });
    expect(await maintain()).toEqual({ due: true, renewed: true, waiting: false, gone: false, error: '' });
    expect(await asked()).toEqual(['lock', 'refresh', 'lock', 'refresh']);
    expect(JSON.parse(await readFile(authPath, 'utf8'))[due]).toMatchObject({ access: 'renewed-access-2', refresh: 'renewed-refresh-2' });
    expect(warnings()).toHaveLength(1);
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited; clearTimeout(timer); lines.close();
    for (const p of pending.values()) clearTimeout(p.timer);
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);
