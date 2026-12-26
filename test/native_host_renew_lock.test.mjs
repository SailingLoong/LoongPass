// Magpie 9484360ea8 (2026-12-26): a renewal's lock names its holder's start (born), and a renewal
// that can't get its account's lock in 35 s isn't made a second time: the token there goes on, the
// vendor isn't asked, and the sign-in is asked about again in half a minute. A lock whose holder is
// gone is taken over at once. The start of another process is magpie's to tell: LoongPass's Dart
// gives its host no start of its own and answers no ask for another's, so a lock of LoongPass's names
// none, and one that names a start is left to the live process it names. Also from this host:
// x-magpie-caller-api is for the plugin to read, and a quiet host gives its memory back only when
// init asks (LoongPass's doesn't).
import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const runtime = resolve('runtime');
const PROVIDER = 'lock-fixture', ACCOUNT = 'lock-fixture#due';
const BUSY = "the sign-in is being renewed by another process of magpie's; not renewed a second time";
const directories = [], hosts = [];
// every host is stopped at the end of its test, a test that failed midway too: one left running
// waits a lock out for 35 seconds and keeps SIGTERM out
afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what) {
  for (let i = 0; i < 300; i++) {
    if (await what()) return true;
    await sleep(20);
  }
  return false;
}
const lines = async (file) => (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean);
const lockOf = (authPath, key) => `${authPath}.renew-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.lock`;

// A native host in `directory`, its network and memory under `preload` when there is one, spoken to
// over its stdio RPC. The preload is written before the host starts. events are the lines the host
// sends on its own (renewing, log, born); an answer goes to the call that asked.
async function startHost({ directory, preload }) {
  const child = spawn(process.execPath, [...(preload ? ['--preload', preload] : []), join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map(), events = [];
  let next = 0;
  child.stderr.on('data', () => {});
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    const message = JSON.parse(line), finish = pending.get(message.id);
    if (message.event) { events.push(message); return; }
    if (!finish) return;
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(new Error(message.error.message)); else finish.resolve(message.result);
  });
  const exited = once(child, 'exit');
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 8000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  let stopped;
  const h = {
    pid: child.pid,
    rpc,
    events,
    stop: () => stopped ??= (async () => {
      child.stdin.end();
      // killed in the end: a host holding a renewal keeps SIGTERM out
      const kill = setTimeout(() => child.kill('SIGKILL'), 1500);
      const [code] = await exited;
      clearTimeout(kill);
      lines.close();
      for (const p of pending.values()) clearTimeout(p.timeout);
      return code;
    })(),
  };
  hosts.push(h);
  return h;
}

// A host in a fresh directory with one fixture plugin: a due account whose first renewal waits for
// its release file (so that it holds the lock until the test lets it go), and a usage read that
// sends the caller's headers on to the vendor. holder is written as the account's lock first.
// preload is the source of the host's preload, given the paths it may write to.
async function fixture({ holder = null, hold = false, init = {}, preload = null, due = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-lock-'));
  directories.push(directory);
  const authPath = join(directory, 'plugin-auth.json'), ran = join(directory, 'ran'), release = join(directory, 'release'), shrunk = join(directory, 'shrunk');
  const target = join(directory, 'lock-fixture.mjs');
  await writeFile(target, `
    import { appendFileSync, existsSync } from 'node:fs'
    let given = 0
    export const LockFixture = async () => ({
      auth: {
        provider: ${JSON.stringify(PROVIDER)}, methods: [], rotating: true, refreshLead: 3600_000,
        async refresh() {
          const n = ++given
          appendFileSync(${JSON.stringify(ran)}, 'refresh\\n')
          if (n === 1) while (!existsSync(${JSON.stringify(release)})) await new Promise((ok) => setTimeout(ok, 20))
          return { access: 'renewed-' + n, refresh: 'renewed-refresh-' + n, expires: Date.now() + 7200_000 }
        },
        async usage() {
          const r = await fetch('https://vendor.example/usage', { headers: { 'x-magpie-caller-api': 'a', 'x-magpie-caller-agent': 'b', 'x-magpie-caller-elsewhere': 'c', 'x-other': 'kept' } })
          return { balance: r.headers.get('x-seen'), windows: [] }
        },
      },
    })
  `);
  await writeFile(authPath, JSON.stringify({ [ACCOUNT]: { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', expires: Date.now() + (due ? -60_000 : 2 * 3600_000) } }));
  if (holder) await writeFile(lockOf(authPath, ACCOUNT), JSON.stringify(holder));
  if (!hold) await writeFile(release, '');
  const preloadPath = preload ? join(directory, 'preload.mjs') : null;
  if (preload) await writeFile(preloadPath, preload({ shrunk }));
  const h = await startHost({ directory, preload: preloadPath });
  await h.rpc('init', { authPath, directory, plugins: [{ spec: PROVIDER, target }], ...init });
  return { ...h, authPath, ran, release, shrunk, lock: lockOf(authPath, ACCOUNT), asked: async () => (await lines(ran)).length };
}

test('a renewal\'s lock names its holder: pid, place and time, and the start init gave (LoongPass\'s init gives none)', async () => {
  for (const born of [undefined, 'stamp-1']) {
    const f = await fixture({ hold: true, init: born ? { born } : {} });
    const asking = f.rpc('keepSignedIn', { provider: PROVIDER, account: ACCOUNT });
    try {
      expect(await until(async () => { try { await access(f.lock); return true; } catch { return false; } })).toBe(true);
      const holder = JSON.parse(await readFile(f.lock, 'utf8'));
      expect([holder.pid, holder.host]).toEqual([f.pid, hostname()]);
      expect(Object.keys(holder).sort()).toEqual(born ? ['at', 'born', 'host', 'n', 'pid'] : ['at', 'host', 'n', 'pid']);
      if (born) expect(holder.born).toBe('stamp-1');
      expect(Math.abs(Date.now() - holder.at)).toBeLessThan(60_000);
      expect(typeof holder.n).toBe('string');
    } finally {
      await writeFile(f.release, '');
    }
    expect(await asking).toEqual({ due: true, renewed: true, waiting: false, gone: false, error: '' });
    // let go with the renewal
    expect(await until(async () => { try { await access(f.lock); return false; } catch { return true; } })).toBe(true);
    expect(await f.stop()).toBe(0);
  }
});

test('a renewal whose lock a live process of this place holds isn\'t made a second time: the vendor isn\'t asked, the sign-in stays, and it is asked about again once the lock is gone', async () => {
  const f = await fixture({ holder: { pid: process.pid, host: hostname(), at: Date.now(), n: 'peer' }, init: { lockMillis: 400, lockTickMillis: 100 } });
  const stored = await readFile(f.authPath, 'utf8');
  const started = Date.now();
  expect(await f.rpc('keepSignedIn', { provider: PROVIDER, account: ACCOUNT })).toEqual({ due: true, renewed: false, waiting: false, gone: false, error: BUSY });
  // it waited lockMillis for the lock first
  expect(Date.now() - started).toBeGreaterThanOrEqual(400);
  expect(await f.asked()).toBe(0);
  expect(await readFile(f.authPath, 'utf8')).toBe(stored);
  expect(f.events.filter((e) => e.event === 'log')).toEqual([{ event: 'log', level: 'warn', message: `${PROVIDER}: auth.refresh: ${BUSY}` }]);
  // the lock is the other's still: left in place
  expect(JSON.parse(await readFile(f.lock, 'utf8'))).toMatchObject({ pid: process.pid, n: 'peer' });
  // the lock gone: within the retry window the sign-in is only said to be waiting
  await rm(f.lock);
  expect(await f.rpc('keepSignedIn', { provider: PROVIDER, account: ACCOUNT })).toEqual({ due: true, renewed: false, waiting: true, gone: false, error: BUSY });
  expect(await f.asked()).toBe(0);
  expect(await f.stop()).toBe(0);
});

test('a lock whose holder is gone, or one a minute and a half old, is taken over at once', async () => {
  const gone = spawn(process.execPath, ['-e', 'process.exit(0)']);
  const [code] = await once(gone, 'exit');
  expect(code).toBe(0);
  for (const holder of [
    { pid: gone.pid, host: hostname(), at: Date.now(), n: 'peer' },
    { pid: gone.pid, host: hostname(), born: 'a-start-of-its-own', at: Date.now(), n: 'peer' },
    { pid: process.pid, host: '', at: Date.now() - 90_000, n: 'peer' },
  ]) {
    const f = await fixture({ holder });
    const started = Date.now();
    expect(await f.rpc('keepSignedIn', { provider: PROVIDER, account: ACCOUNT })).toEqual({ due: true, renewed: true, waiting: false, gone: false, error: '' });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await f.asked()).toBe(1);
    expect(JSON.parse(await readFile(f.authPath, 'utf8'))[ACCOUNT].access).toBe('renewed-1');
    expect(await f.stop()).toBe(0);
  }
});

test('x-magpie-caller-api, with the headers beside it, is for the plugin to read: one that sends its headers on sends them nowhere', async () => {
  // the vendor's side of the network, answering with the names of the headers that reached it
  const f = await fixture({ due: false, preload: () => `
    globalThis.fetch = async (_input, init) => new Response('{}', { headers: { 'x-seen': [...new Headers(init?.headers ?? {}).keys()].sort().join(',') } })
  ` });
  expect(await f.rpc('usage', { provider: PROVIDER, account: ACCOUNT })).toMatchObject({ balance: 'x-other', windows: [] });
  expect(await f.stop()).toBe(0);
});

test('a quiet host gives its memory back only when init asks: LoongPass\'s init doesn\'t', async () => {
  for (const rest of [undefined, { quietMillis: 80, everyMillis: 0 }]) {
    const f = await fixture({ due: false, init: rest ? { rest } : {}, preload: ({ shrunk }) => `
      import { appendFileSync } from 'node:fs'
      Bun.shrink = () => appendFileSync(${JSON.stringify(shrunk)}, 'shrink\\n')
    ` });
    // an answer to a call (a sign-in not due is asked about and left alone), then the quiet
    await f.rpc('keepSignedIn', { provider: PROVIDER, account: ACCOUNT });
    await sleep(400);
    expect(await lines(f.shrunk)).toEqual(rest ? ['shrink'] : []);
    expect(await f.stop()).toBe(0);
  }
});
