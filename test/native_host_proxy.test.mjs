// Magpie 7edb4a1b6e (2026-12-26): magpie.proxy(url) tells a plugin the proxy a fetch of that url
// takes from the host here and now — an account's own, or the host's — for what a plugin opens past
// fetch (a WebSocket, node:https, an SDK's pool, a CLI it starts), which take a proxy by themselves.
// "" is none; wss and ws go as https and http, a bare host and any other scheme as https; what is no
// address is refused. redact hides a login in it, for a log. In LoongPass the host has no proxy of
// magpie's: Dart (lib/plugin_environment.dart) keeps the ordinary *_PROXY from Bun and hands the
// host the system's or the user's proxy as MAGPIE_*_PROXY, which is what proxy answers. A host on
// the user's own network is reached directly, as the host's own fetches reach it. No packaged plugin
// asks it yet.
import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const runtime = resolve('runtime');
const directories = [], hosts = [];
afterEach(async () => {
  for (const h of hosts.splice(0)) await h.stop();
  for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true });
});

// A native host in `directory` with the environment given over the test's own (its proxy variables
// taken out first, whatever the machine's), spoken to over its stdio RPC.
async function startHost({ directory, env }) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^magpie_(https?_proxy|all_proxy|no_proxy)$/i.test(key)));
  const child = spawn(process.execPath, [join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...base, HOME: directory, USERPROFILE: directory, ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let next = 0;
  child.stderr.on('data', () => {});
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
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out`)); }, 8000);
    pending.set(id, { resolve, reject, timeout });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  let stopped;
  const h = {
    rpc,
    stop: () => stopped ??= (async () => {
      child.stdin.end();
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

const HTTPS = 'http://allen:secret@proxy.example:3128', HTTP = 'http://proxy.example:3128';
// the asks, and what each answers: a host's own proxy by a short name, so the answer stays short
const asks = [
  ['https://192.0.2.1/x', ['https-proxy', '']],
  ['http://192.0.2.1/x', ['http-proxy', '']],
  // ws and wss go as http and https, a bare host as https
  ['wss://192.0.2.1/x', ['https-proxy', '']],
  ['192.0.2.1', ['https-proxy', '']],
  // no url: any host outside the user's own network
  [null, ['https-proxy', '']],
  // loopback, a name NO_PROXY names, and a host on the user's own network go direct
  ['http://127.0.0.1:9/x', ['', '']],
  ['https://api.corp.example/x', ['', '']],
  ['https://192.168.1.2/x', ['', '']],
];
const redacted = ['http://***@proxy.example:3128', ''];

// A host whose plugin asks magpie.proxy for each of the asks (the last with redact) in its usage
// hook, and answers what it was told, an answer per line. withProxy is the environment Dart gives
// a host on a machine with a proxy.
async function asked(withProxy) {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-host-proxy-'));
  directories.push(directory);
  const authPath = join(directory, 'plugin-auth.json'), target = join(directory, 'proxy-fixture.mjs');
  await writeFile(target, `
    const name = (p) => p === ${JSON.stringify(HTTPS)} ? 'https-proxy' : p === ${JSON.stringify(HTTP)} ? 'http-proxy' : p
    export const ProxyFixture = async ({ magpie }) => ({
      auth: {
        provider: 'proxy-fixture', methods: [],
        async usage() {
          const out = []
          for (const url of ${JSON.stringify(asks.map(([url]) => url))}) out.push(name(await magpie.proxy(url)))
          out.push(await magpie.proxy('https://192.0.2.1/x', { redact: true }))
          for (const url of ['not an address', 'ftp://192.0.2.1/x']) {
            try { out.push(name(await magpie.proxy(url))) } catch (e) { out.push('! ' + e.name + ': ' + e.message) }
          }
          return { balance: out.join('\\n'), windows: [] }
        },
      },
    })
  `);
  await writeFile(authPath, JSON.stringify({ 'proxy-fixture#me': { type: 'oauth', access: 'fixture-access', refresh: '', expires: Date.now() + 3600_000 } }));
  const env = withProxy ? { MAGPIE_HTTPS_PROXY: HTTPS, MAGPIE_HTTP_PROXY: HTTP, MAGPIE_NO_PROXY: 'corp.example' } : {};
  const h = await startHost({ directory, env });
  const initialized = await h.rpc('init', { authPath, directory, plugins: [{ spec: 'proxy-fixture', target }] });
  expect(initialized.plugins[0].error).toBeUndefined();
  return (await h.rpc('usage', { provider: 'proxy-fixture', account: 'proxy-fixture#me' })).balance.split('\n');
}

const refused = '! TypeError: magpie.proxy: not an address is no address';

test("a host given no proxy tells a plugin none, and refuses what is no address", async () => {
  expect(await asked(false)).toEqual([
    ...asks.map(([, none]) => none[1]), redacted[1], refused,
    // any other scheme goes as https, so an ftp url names an address
    '',
  ]);
});

test("a host given a proxy as LoongPass's Dart gives it tells a plugin the one each url takes, and hides its login when asked", async () => {
  expect(await asked(true)).toEqual([...asks.map(([, proxy]) => proxy[0]), redacted[0], refused, 'https-proxy']);
});
