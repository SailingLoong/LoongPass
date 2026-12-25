// Magpie 448656ebfd (2026-12-25): systemd stopping a magpie service sends its SIGTERM to every
// process of the service, the host among them, which ended there and then, in the middle of a
// renewal: the vendor had spent the old refresh token and the new one was never saved. The host now
// listens for SIGTERM itself and ends with 143: at once when no renewal is under way, and once every
// one under way is saved. A renewal only waiting for its lock has asked the vendor nothing: it
// isn't counted in the renewing events, and a host that is stopping starts it none. A SIGTERM a
// plugin sends the process, for a listener of its own, ends nothing. LoongPass sends the host a
// SIGTERM only when its output can't be read, when the host is lost either way.
// Windows has no signal a process hears: what is of SIGTERM's own ending is asserted elsewhere.
import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const runtime = resolve('runtime');
const posix = process.platform !== 'win32';
const directories = [];
afterEach(async () => { for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true }); });

// A fresh directory for a host's own files: its sign-in store, its plugins and what a test's
// plugin writes.
async function newDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-sigterm-'));
  directories.push(directory);
  return directory;
}

// A native host in `directory`, spoken to over its stdio RPC. exited is how it ended ([code,
// signal]); renewing() the counts of the renewing events it sent, in order; term() sends it the
// SIGTERM a stopping service would.
async function startHost(directory) {
  const child = spawn(process.execPath, [join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  const renewing = [];
  let next = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line);
    if (message.event === 'renewing') {
      renewing.push(message.count);
      return;
    }
    const finish = pending.get(message.id);
    if (!finish) return;
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(new Error(message.error.message)); else finish.resolve(message.result);
  });
  const exited = once(child, 'exit');
  let gone = false;
  exited.then(() => { gone = true; });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 8000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  const settle = async () => {
    for (const p of pending.values()) clearTimeout(p.timeout);
    pending.clear();
    lines.close();
  };
  return {
    rpc,
    renewing: () => renewing,
    gone: () => gone,
    exited,
    term: () => child.kill('SIGTERM'),
    // its input closed: the host's own end when SIGTERM wasn't sent. One still holding a
    // renewal (a test that ended before its release) keeps SIGTERM out: killed in the end.
    stop: async () => {
      child.stdin.end();
      const kill = setTimeout(() => child.kill('SIGKILL'), 1500);
      const [code] = await exited;
      clearTimeout(kill);
      await settle();
      return code;
    },
    // what is left of the test's own asks after the host ended
    settle,
  };
}

// A sign-in whose renewal the vendor answers when the test says so (it writes `release`), each
// time with another token, numbered as they come; the vendor's asks are noted in `ran`. The first
// renewal asked waits for the release, the others answer at once.
const stopFixture = (ran, release) => `
  import { appendFileSync, existsSync } from 'node:fs';
  let given = 0;
  export const StopFixture = async () => ({
    auth: {
      provider: 'stop-fixture', methods: [], rotating: true, refreshLead: 3600_000,
      async refresh() {
        const n = ++given;
        appendFileSync(${JSON.stringify(ran)}, 'refresh\\n');
        if (n === 1) while (!existsSync(${JSON.stringify(release)})) await new Promise((ok) => setTimeout(ok, 20));
        return { access: 'renewed-access-' + n, refresh: 'renewed-refresh-' + n, expires: Date.now() + 3600_000 };
      },
    },
  });
`;
const DUE = 'stop-fixture#due';
// A token minted to live an hour and ended a minute ago: due.
const dueRecord = () => ({ type: 'oauth', access: 'due-access', refresh: 'due-refresh', expires: Date.now() - 60_000 });
const init = (h, directory, spec, target) => h.rpc('init', { authPath: join(directory, 'plugin-auth.json'), directory, plugins: [{ spec, target }] });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
async function until(what) {
  for (let i = 0; i < 200; i++) {
    if (await what()) return;
    await sleep(20);
  }
  throw Error('not come to pass');
}
const lines = async path => (await readFile(path, 'utf8').catch(() => '')).split('\n').filter(Boolean);
const stored = async (directory) => JSON.parse(await readFile(join(directory, 'plugin-auth.json'), 'utf8'))[DUE];

test('SIGTERM ends the host with 143 while its input is still open', async () => {
  const directory = await newDirectory();
  const fixture = join(directory, 'stop-fixture.mjs');
  await writeFile(fixture, stopFixture(join(directory, 'ran'), join(directory, 'release')));
  const h = await startHost(directory);
  try {
    const initialized = await init(h, directory, 'stop-fixture', fixture);
    expect(initialized.plugins[0].error).toBeUndefined();
    h.term();
    const [code, signal] = await h.exited;
    // 143 is 128 + SIGTERM's 15, what a shell reports for a process SIGTERM ended: magpie's stop
    // reads the same whether the signal ended the host or the host did as it asked
    if (posix) expect([code, signal]).toEqual([143, null]);
    await h.settle();
  } finally {
    await h.settle();
  }
});

test('SIGTERM during a renewal ends the host only once the renewed sign-in is saved', async () => {
  const directory = await newDirectory();
  const fixture = join(directory, 'stop-fixture.mjs'), ran = join(directory, 'ran'), release = join(directory, 'release');
  await writeFile(fixture, stopFixture(ran, release));
  await writeFile(join(directory, 'plugin-auth.json'), JSON.stringify({ [DUE]: dueRecord() }));
  const h = await startHost(directory);
  try {
    const initialized = await init(h, directory, 'stop-fixture', fixture);
    expect(initialized.plugins[0].error).toBeUndefined();
    // The sign-in is renewed in the background, as LoongPass's keep-alive asks; the vendor is asked.
    const maintaining = h.rpc('keepSignedIn', { provider: 'stop-fixture', account: DUE }).catch(error => error);
    await until(async () => (await lines(ran)).includes('refresh'));
    h.term();
    await sleep(400);
    // The renewal is under way, and counted: the host goes on until it is saved.
    if (posix) {
      expect(h.gone()).toBe(false);
      expect(h.renewing().at(-1)).toBe(1);
    }
    expect(await stored(directory)).toMatchObject({ access: 'due-access', refresh: 'due-refresh' });
    // The vendor answers: the new tokens are saved, and the host ends then.
    await writeFile(release, '');
    const [code, signal] = await h.exited;
    if (posix) expect([code, signal]).toEqual([143, null]);
    expect(await lines(ran)).toEqual(['refresh']);
    if (posix) expect(await stored(directory)).toMatchObject({ access: 'renewed-access-1', refresh: 'renewed-refresh-1' });
    await h.settle();
  } finally {
    await h.settle();
  }
});

test('a renewal waiting for its lock asks the vendor nothing and is not counted, and a host SIGTERM ended starts it none', async () => {
  const directory = await newDirectory();
  const fixture = join(directory, 'stop-fixture.mjs'), ran = join(directory, 'ran'), release = join(directory, 'release');
  await writeFile(fixture, stopFixture(ran, release));
  await writeFile(join(directory, 'plugin-auth.json'), JSON.stringify({ [DUE]: dueRecord() }));
  await writeFile(release, '');
  const authPath = join(directory, 'plugin-auth.json');
  const lockPath = `${authPath}.renew-${createHash('sha256').update(DUE).digest('hex').slice(0, 16)}.lock`;
  // Another host of this account holds its renewal lock: a live process's, from elsewhere.
  const held = () => writeFileSync(lockPath, JSON.stringify({ pid: process.pid, host: '', at: Date.now(), n: 'peer' }), { mode: 0o600 });
  const h = await startHost(directory);
  try {
    const initialized = await init(h, directory, 'stop-fixture', fixture);
    expect(initialized.plugins[0].error).toBeUndefined();
    // 1. The host's own renewal waits for the lock: it has asked the vendor nothing, and says no
    //    renewal under way.
    held();
    const maintaining = h.rpc('keepSignedIn', { provider: 'stop-fixture', account: DUE }).catch(error => error);
    await sleep(500);
    if (posix) expect(h.renewing()).toEqual([]);
    expect(await lines(ran)).toEqual([]);
    expect(await stored(directory)).toMatchObject({ access: 'due-access', refresh: 'due-refresh' });
    // 2. The lock let go: the renewal runs, is counted while it holds the lock, and is saved.
    unlinkSync(lockPath);
    expect(await maintaining).toEqual({ due: true, renewed: true, waiting: false, gone: false, error: '' });
    expect(h.renewing()).toEqual([1, 0]);
    expect(await lines(ran)).toEqual(['refresh']);
    expect(await stored(directory)).toMatchObject({ access: 'renewed-access-1', refresh: 'renewed-refresh-1' });
    // 3. Due again (the token given lives as long as the lead), waiting for the lock anew when
    //    SIGTERM comes: nothing is under way, so the host ends at once, and the waiting renewal
    //    is started none. The tokens saved stay as they are, and the lock is left to its holder.
    held();
    const later = h.rpc('keepSignedIn', { provider: 'stop-fixture', account: DUE }).catch(error => error);
    await sleep(400);
    h.term();
    const [code, signal] = await h.exited;
    if (posix) expect([code, signal]).toEqual([143, null]);
    expect(h.renewing()).toEqual([1, 0]);
    expect(await lines(ran)).toEqual(['refresh']);
    expect(await stored(directory)).toMatchObject({ access: 'renewed-access-1', refresh: 'renewed-refresh-1' });
    expect(existsSync(lockPath)).toBe(true);
    await h.settle();
  } finally {
    await h.settle();
  }
});

test('a SIGTERM a plugin sends the process for a listener of its own ends nothing', async () => {
  const directory = await newDirectory();
  const fixture = join(directory, 'own-fixture.mjs'), ran = join(directory, 'ran');
  // a plugin with a SIGTERM listener of its own, which sends itself one as it reads a usage
  await writeFile(fixture, `
    import { appendFileSync } from 'node:fs';
    process.on('SIGTERM', () => appendFileSync(${JSON.stringify(ran)}, 'own\\n'));
    export const OwnFixture = async () => ({
      auth: {
        provider: 'own-fixture', methods: [],
        async usage() {
          if (process.platform !== 'win32') process.kill(process.pid, 'SIGTERM');
          return { balance: 'sent', windows: [] };
        },
      },
    });
  `);
  await writeFile(join(directory, 'plugin-auth.json'), JSON.stringify({
    'own-fixture#me': { type: 'oauth', access: 'own-access', refresh: '', expires: Date.now() + 3600_000 },
  }));
  const h = await startHost(directory);
  try {
    const initialized = await init(h, directory, 'own-fixture', fixture);
    expect(initialized.plugins[0].error).toBeUndefined();
    const read = () => h.rpc('usage', { provider: 'own-fixture', account: 'own-fixture#me' });
    expect(await read()).toMatchObject({ balance: 'sent' });
    if (posix) {
      // The plugin's own listener heard it; the host didn't end, and goes on answering.
      await until(async () => (await lines(ran)).includes('own'));
      expect(h.gone()).toBe(false);
      expect(await read()).toMatchObject({ balance: 'sent' });
      expect(h.renewing()).toEqual([]);
    }
    expect(await h.stop()).toBe(0);
  } finally {
    await h.settle();
  }
});

// With several accounts due, the time a stop allows would run out in the middle of a later
// renewal: one only waiting for its lock when the SIGTERM comes is started none, though another's
// was under way.
test('a renewal waiting for its lock when the host is stopping is started none, though another one was under way', async () => {
  const FIRST = 'stop-fixture#first', SECOND = 'stop-fixture#second';
  const directory = await newDirectory();
  const authPath = join(directory, 'plugin-auth.json');
  const fixture = join(directory, 'stop-fixture.mjs'), ran = join(directory, 'ran'), release = join(directory, 'release');
  await writeFile(fixture, stopFixture(ran, release));
  await writeFile(authPath, JSON.stringify({ [FIRST]: dueRecord(), [SECOND]: dueRecord() }));
  const lockPath = `${authPath}.renew-${createHash('sha256').update(SECOND).digest('hex').slice(0, 16)}.lock`;
  const held = () => writeFileSync(lockPath, JSON.stringify({ pid: process.pid, host: '', at: Date.now(), n: 'peer' }), { mode: 0o600 });
  const h = await startHost(directory);
  const maintain = account => h.rpc('keepSignedIn', { provider: 'stop-fixture', account }).catch(error => error);
  try {
    const initialized = await init(h, directory, 'stop-fixture', fixture);
    expect(initialized.plugins[0].error).toBeUndefined();
    // The first account's renewal is under way; the second's waits for a lock another host holds.
    held();
    const first = maintain(FIRST);
    await until(async () => (await lines(ran)).includes('refresh'));
    const second = maintain(SECOND);
    await sleep(300);
    // SIGTERM: a renewal is under way, so the host goes on.
    h.term();
    if (posix) expect(h.gone()).toBe(false);
    // The second's lock is let go while the host is stopping: its renewal is started none. The
    // lock is asked for at most half a second apart.
    unlinkSync(lockPath);
    await sleep(900);
    if (posix) expect(await lines(ran)).toEqual(['refresh']);
    // The first's answer comes: it is saved, and the host ends.
    await writeFile(release, '');
    const [code, signal] = await h.exited;
    if (posix) {
      expect([code, signal]).toEqual([143, null]);
      const saved = JSON.parse(await readFile(authPath, 'utf8'));
      expect(saved[FIRST]).toMatchObject({ access: 'renewed-access-1', refresh: 'renewed-refresh-1' });
      expect(saved[SECOND]).toMatchObject({ access: 'due-access', refresh: 'due-refresh' });
    }
    expect(await lines(ran)).toEqual(['refresh']);
    await h.settle();
  } finally {
    await h.settle();
  }
});
