// Magpie 448656ebfd (2026-12-25): a usage read magpie makes by itself (the menu bar, an alert,
// routing, the open page) says so with timed, and a plugin that keeps lists for a while (WorkBuddy
// since 0.2.88) asks for what seldom changes less often. Any other read, LoongPass's among them
// (its Dart names none of these options), hands the hook what it always did: the read's signal.
import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const runtime = resolve('runtime');
const directories = [];
afterEach(async () => { for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true }); });

// A fresh directory for a host's own files: its sign-in store, its plugins and what a test's
// preload writes.
async function newDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-timed-'));
  directories.push(directory);
  return directory;
}

// A native host in `directory`, its clock and network under `preload` when there is one, spoken to
// over its stdio RPC. The preload is written before the host starts: without it a plugin asks the
// vendor itself.
async function startHost({ directory, preload }) {
  const child = spawn(process.execPath, [...(preload ? ['--preload', preload] : []), join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let next = 0, errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line), finish = pending.get(message.id);
    if (!finish) return;
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(new Error(message.error.message)); else finish.resolve(message.result);
  });
  const exited = once(child, 'exit');
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 6000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  return {
    directory,
    rpc,
    stop: async () => {
      child.stdin.end();
      // killed in the end: a host holding a renewal keeps SIGTERM out
      const kill = setTimeout(() => child.kill('SIGKILL'), 1500);
      const [code] = await exited;
      clearTimeout(kill);
      lines.close();
      for (const p of pending.values()) clearTimeout(p.timeout);
      return code;
    },
  };
}

test('the host hands a usage hook the options its read names: timed only when the RPC says so', async () => {
  const directory = await newDirectory();
  const h = await startHost({ directory });
  const authPath = join(h.directory, 'plugin-auth.json');
  const fixture = join(h.directory, 'timed-fixture.mjs');
  // the hook says what it was handed, as the names of its options' keys
  await writeFile(fixture, `
    export const TimedFixture = async () => ({
      auth: {
        provider: 'timed-fixture', methods: [],
        async usage(_getAuth, _info, options) {
          const named = options ? Object.keys(options).filter((key) => key !== 'signal').sort() : []
          return { balance: options ? named.join(',') || 'signal alone' : 'none', windows: [] }
        },
      },
    });
  `);
  await writeFile(authPath, JSON.stringify({ 'timed-fixture#me': { type: 'oauth', access: 'timed-access', refresh: '', expires: Date.now() + 3600_000 } }));
  try {
    const initialized = await h.rpc('init', { authPath, directory: h.directory, plugins: [{ spec: 'timed-fixture', target: fixture }] });
    expect(initialized.plugins[0].error).toBeUndefined();
    const read = params => h.rpc('usage', { provider: 'timed-fixture', account: 'timed-fixture#me', ...params });
    // LoongPass's own read names none of the options: the read's signal alone, as before any was
    expect(await read({})).toMatchObject({ balance: 'signal alone' });
    // a read magpie makes by itself says so, alone or with what else it is
    expect(await read({ timed: true })).toMatchObject({ balance: 'timed' });
    expect(await read({ timed: true, asked: true })).toMatchObject({ balance: 'asked,timed' });
    // only the word itself: a value of another kind says nothing
    expect(await read({ timed: 'yes' })).toMatchObject({ balance: 'signal alone' });
    expect(await read({})).toMatchObject({ balance: 'signal alone' });
  } finally {
    expect(await h.stop()).toBe(0);
  }
});

// WorkBuddy 0.2.88: the card's lists (the paid and free packages and the model list) stand for half
// an hour for a timed read, which then asks for the resource summary alone; any other read asks for
// the packages. The card's dated packages (creditBatches, LoongPass's credit ledger) come from the
// lists as last read for a timed one.
test('a timed read of WorkBuddy through the host asks for the summary alone while its lists are under half an hour old, and keeps its dated packages', async () => {
  const account = 'workbuddy-ai#timed';
  const SUMMARY = '/billing/meter/get-user-resource-summary', PAID = '/billing/meter/get-user-resource-paid-packages';
  const FREE = '/billing/meter/get-user-resource-free-packages', CONFIG = '/v3/config';
  const PLAN = 'TCACA_code_002_AkiJS3ZHF5';
  const now = Date.parse('2026-12-26T12:00:00+08:00'), ends = Date.parse('2027-01-15T00:00:00+08:00');
  const directory = await newDirectory();
  const authPath = join(directory, 'plugin-auth.json');
  const preload = join(directory, 'fixture.mjs');
  // the meter and the model list, as WorkBuddy answers them, under a clock stopped at 12:00 in
  // Beijing: 100 of the plan's 560 credits used
  await writeFile(preload, `
    Date.now = () => ${now}
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async input => {
      const path = new URL(String(input instanceof Request ? input.url : input)).pathname
      appendFileSync('calls.jsonl', path + '\\n')
      const ok = data => Response.json({ code: 0, msg: 'OK', data })
      if (path === ${JSON.stringify(SUMMARY)}) return ok({ IsPaidUser: false, Packages: [{ PackageCode: ${JSON.stringify(PLAN)}, CycleTotalCapacity: '560', CycleUsedCapacity: '100' }] })
      if (path === ${JSON.stringify(PAID)}) return ok({ TotalCount: 1, Accounts: [{ PackageCode: ${JSON.stringify(PLAN)}, CycleCapacitySizePrecise: '560', CycleCapacityRemainPrecise: '460',
        Status: 0, ResourceId: 'pack-1', DeductionEndTime: ${ends} }] })
      if (path === ${JSON.stringify(FREE)}) return ok({ TotalCount: 0, Accounts: [] })
      if (path === ${JSON.stringify(CONFIG)}) return ok({ agents: [{ name: 'cli', models: ['deepseek-v4.1-flash'] }], models: [{ id: 'deepseek-v4.1-flash', credits: 'x0.00' }] })
      throw Error('Unexpected request: ' + path)
    }
  `);
  await writeFile(authPath, JSON.stringify({
    [account]: { type: 'oauth', access: 'timed-access', refresh: 'timed-refresh', expires: Date.parse('2100-01-01T00:00:00Z'), uid: 'uid-timed', domain: 'www.workbuddy.ai' },
  }));
  const h = await startHost({ directory, preload });
  const paths = async () => (await readFile(join(h.directory, 'calls.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
  try {
    const initialized = await h.rpc('init', { authPath, directory: h.directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }] });
    expect(initialized.plugins[0].error).toBeUndefined();
    const read = async (params) => {
      const from = (await paths()).length;
      const out = await h.rpc('usage', { provider: 'workbuddy-ai', account, ...params });
      return { out, asked: (await paths()).slice(from) };
    };
    // the package as the card dates it: 560 issued, 460 left, lost at 2027-01-15T00:00:00+08:00
    const dated = [{ id: 'pack-1', at: '2027-01-14T16:00:00.000Z', unit: 'credits', issued: 560, remaining: 460, unused: null }];
    // LoongPass's read names no timed: the summary and both package lists (the model list is the
    // host's account info before it)
    const plain = await read({});
    expect(plain.asked).toEqual(expect.arrayContaining([SUMMARY, PAID, FREE, CONFIG]));
    expect(plain.out.windows[0]).toMatchObject({ name: 'Credits', amount: 100, limit: 560 });
    expect(plain.out.creditBatches).toEqual(dated);
    // a read magpie makes by itself within the half hour: the summary alone, the card as it was
    const timed = await read({ timed: true });
    expect(timed.asked).toEqual([SUMMARY]);
    expect(timed.out.windows[0]).toMatchObject({ name: 'Credits', amount: 100, limit: 560 });
    expect(timed.out.creditBatches).toEqual(dated);
    // LoongPass's next read asks for the packages again
    expect((await read({})).asked).toEqual(expect.arrayContaining([SUMMARY, PAID, FREE]));
  } finally {
    expect(await h.stop()).toBe(0);
  }
});
