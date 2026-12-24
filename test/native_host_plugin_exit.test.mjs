// Magpie 8d460b9d (2026-12-24): every plugin runs in the one host process, so a plugin that called
// process.exit ended them all, and with them the sign-in of every account. The host now refuses a
// plugin's process.exit, process.reallyExit, process.abort, process.execve and a process.kill that
// would end or stop the process: the call throws in the plugin's own code, a plugin that asks while
// it loads is left out with the reason in its init result (which LoongPass fails the start on), and
// the host goes on with the other plugins, ending as ever when its input closes.
import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const hostEntry = resolve('runtime/vendor/magpie/host.js');
const directories = [];
afterEach(async () => { for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true }); });

// A native host with its plugins in a temporary directory, spoken to over its stdio RPC.
async function startHost(plugins) {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-exit-'));
  directories.push(directory);
  const child = spawn(process.execPath, [hostEntry], { cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const logs = [];
  let next = 0, errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const message = JSON.parse(line), finish = pending.get(message.id);
    if (!finish) {
      if (message.event) logs.push(message);
      return;
    }
    pending.delete(message.id);
    clearTimeout(finish.timeout);
    if (message.error) finish.reject(Object.assign(new Error(message.error.message), { code: message.error.code })); else finish.resolve(message.result);
  });
  const exited = once(child, 'exit');
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 4000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  return {
    directory,
    rpc,
    logs: () => logs,
    stop: async () => {
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 1500);
      const [code] = await exited;
      clearTimeout(kill);
      lines.close();
      for (const p of pending.values()) clearTimeout(p.timeout);
      return code;
    },
    errors: () => errors,
  };
}

// the plugins of the cases: one whose module ends the process as it is imported, one whose usage
// hook does, and one that is a plugin and nothing more
const pluginOf = (id, body) => `
  export default async () => ({
    config: async c => { c.provider ??= {}; c.provider[${JSON.stringify(id)}] = { name: ${JSON.stringify(id)}, models: { one: { name: 'One' } } }; },
    auth: { provider: ${JSON.stringify(id)}, methods: [], usage: async () => { ${body} } },
  });
`;
// what the host tells the user of a plugin that asked to end the process
const ADVICE = 'If it keeps doing that, switch it off or remove it on Plugins › Installed.';

test('a plugin that ends the process as it loads is left out with the reason, and the host goes on with its other plugins', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-exit-plugins-'));
  directories.push(directory);
  const ender = join(directory, 'ender.mjs'), keeper = join(directory, 'keeper.mjs');
  await writeFile(ender, 'process.exit(1);\nexport default async () => ({});\n');
  await writeFile(keeper, pluginOf('keeper', 'return { plan: \'Free\', windows: [] };'));
  const h = await startHost();
  try {
    const initialized = await h.rpc('init', { directory: h.directory, authPath: join(h.directory, 'plugin-auth.json'), plugins: [
      { spec: 'ender', target: ender }, { spec: 'keeper', target: keeper, options: { id: 'keeper' } },
    ] });
    const bySpec = Object.fromEntries(initialized.plugins.map(p => [p.spec, p]));
    // what LoongPass fails its start on: an error in the plugin's result, here with what it asked for
    expect(bySpec.ender).toEqual({
      spec: 'ender', ended: 'process.exit(1)',
      error: 'ender called process.exit(1) while loading, which would end every plugin, so it was left out. Switch it off or remove it on Plugins › Installed.',
    });
    expect(bySpec.keeper).toEqual({ spec: 'keeper', provides: ['keeper'] });
    // the host is still there for the plugins that loaded, and for its next call
    await h.rpc('import', { provider: 'keeper', key: 'keeper#synthetic', auth: { type: 'oauth', uid: 'synthetic', access: 'fake', refresh: '', expires: 0 } });
    expect(await h.rpc('usage', { provider: 'keeper', account: 'keeper#synthetic' })).toMatchObject({ plan: 'Free', windows: [] });
    // the refusal is logged as the plugin's own, once
    const said = h.logs().filter(m => m.event === 'log' && m.level === 'error');
    expect(said).toHaveLength(1);
    expect(said[0].message.split('\n')[0]).toBe(`ender called process.exit(1), which would end every plugin, so it was stopped there. ${ADVICE}`);
  } finally {
    expect(await h.stop()).toBe(0);
  }
});

// the two ways a plugin has of ending the host that exist on every platform LoongPass runs on
for (const [how, call] of [
  ['process.exit(2)', 'process.exit(2)'],
  ['process.kill(process.pid, "SIGTERM")', 'process.kill(process.pid, "SIGTERM")'],
]) {
  test(`a plugin's hook that calls ${how} fails alone: the host answers its next call, and ends as ever`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-exit-hook-'));
    directories.push(directory);
    const hooker = join(directory, 'hooker.mjs'), keeper = join(directory, 'keeper.mjs');
    await writeFile(hooker, pluginOf('hooker', call));
    await writeFile(keeper, pluginOf('keeper', 'return { plan: \'Free\', windows: [] };'));
    const h = await startHost();
    try {
      const initialized = await h.rpc('init', { directory: h.directory, authPath: join(h.directory, 'plugin-auth.json'), plugins: [
        { spec: 'hooker', target: hooker, options: { id: 'hooker' } }, { spec: 'keeper', target: keeper, options: { id: 'keeper' } },
      ] });
      expect(initialized.plugins).toEqual([{ spec: 'hooker', provides: ['hooker'] }, { spec: 'keeper', provides: ['keeper'] }]);
      await h.rpc('import', { provider: 'hooker', key: 'hooker#synthetic', auth: { type: 'oauth', uid: 'synthetic', access: 'fake', refresh: '', expires: 0 } });
      await h.rpc('import', { provider: 'keeper', key: 'keeper#synthetic', auth: { type: 'oauth', uid: 'synthetic', access: 'fake', refresh: '', expires: 0 } });
      // the refusal is the hook's failure, in the plugin's own words, not the end of anything
      const refusal = await h.rpc('usage', { provider: 'hooker', account: 'hooker#synthetic' }).then(() => null, error => error);
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal.message).toBe(`hooker called ${how}, which would end every plugin, so it was stopped there. ${ADVICE}`);
      // the other plugin's hook still answers, through the same process
      expect(await h.rpc('usage', { provider: 'keeper', account: 'keeper#synthetic' })).toMatchObject({ plan: 'Free', windows: [] });
      expect(h.logs().filter(m => m.event === 'log' && m.level === 'error')).toHaveLength(1);
    } finally {
      expect(await h.stop()).toBe(0);
    }
  });
}
