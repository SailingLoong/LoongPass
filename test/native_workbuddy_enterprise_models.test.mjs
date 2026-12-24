// WorkBuddy 0.2.75 (plugins#2551): an enterprise's own models ("custom:<name>|<name>") are not in
// /v3/config for every enterprise. WorkBuddy's client reads them from the console's
// GET /console/enterprises/<enterpriseId>/config/models; the plugin asks that list for an
// enterprise account too and appends its "custom:" entries after the plan's models. A failure
// there leaves the plan's models as they are, and a personal account is never asked for one.
import { afterEach, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { _internal } from '../runtime/vendor/plugins/workbuddy/index.mjs'

const runtime = resolve('runtime')
const real = globalThis.fetch
afterEach(() => { globalThis.fetch = real })

const plan = { code: 0, data: { agents: [{ name: 'cli', models: ['auto', 'glm-5.3-flash'] }], models: [
  { id: 'auto', name: 'Auto', maxInputTokens: 256000, maxOutputTokens: 32000 },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', maxInputTokens: 1000000, maxOutputTokens: 131072 },
] } }
// The console's list, with the shape read from WorkBuddy on 2026-12-16 (fields trimmed).
const qwen = {
  id: 'custom:team/qwen|qwen-plus', name: 'qwen-plus', maxInputTokens: 128000, maxOutputTokens: 8192, supportsImages: true,
  reasoning: { defaultEffort: 'high', supportedEfforts: ['low', 'high'], canDisableThinking: true },
}
const air = { id: 'custom:team/glm|glm-air', name: 'glm-air', maxInputTokens: 64000, maxOutputTokens: 4096 }
const consoleList = { code: 0, msg: 'OK', data: [qwen, { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash' }, { id: 'team-local', name: 'Local' }, air] }
const planIds = ['auto', 'glm-5.3-flash']
const ownIds = [qwen.id, air.id]
const CONSOLE = '/console/enterprises/ent-1/config/models'
const sites = { workbuddy: 'copilot.tencent.com', 'workbuddy-ai': 'www.workbuddy.ai' }
const account = over => ({ access: 'fake-ent', uid: 'u', enterpriseId: 'ent-1', ...over })

function serve({ config = plan, console: list = consoleList } = {}) {
  const sent = []
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    sent.push({ host: url.host, path: url.pathname, method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body ?? null })
    if (url.pathname === '/v3/config') return typeof config === 'function' ? config() : Response.json(config)
    if (url.pathname.endsWith('/config/models')) return typeof list === 'function' ? list() : Response.json(list)
    throw Error('Unexpected request: ' + url.pathname)
  }
  return sent
}

for (const [site, host] of Object.entries(sites)) {
  test(`${site}: an enterprise account's custom: models come from the console's list too, after the plan's`, async () => {
    const sent = serve()
    // The enterprise id is cut before it goes into the console's path.
    const out = await _internal.liveModels(_internal.SITES[site], account({ enterpriseId: ' ent-1 ' }))
    expect(sent.map(c => [c.host, c.method, c.path])).toEqual([[host, 'GET', '/v3/config'], [host, 'GET', CONSOLE]])
    // The console's list is a read, asked on the build's own site with the account's own sign-in.
    const asked = sent[1].headers
    expect([asked.get('authorization'), asked.get('x-user-id'), asked.get('x-enterprise-id'), asked.get('x-tenant-id'), asked.get('accept')])
      .toEqual(['Bearer fake-ent', 'u', 'ent-1', 'ent-1', 'application/json'])
    expect(sent[1].body).toBeNull()
    expect(out.map(m => m.id)).toEqual([...planIds, ...ownIds])
    // What the console says of a model goes with it. An entry that is not the enterprise's own is
    // not the console's to add, and one the plan already lists is not listed twice.
    expect(out[0]).toEqual({ id: 'auto', name: 'Auto', context: 256000, output: 32000, images: false })
    expect(out[2]).toEqual({ id: qwen.id, name: 'qwen-plus', context: 128000, output: 8192, images: true, efforts: ['none', 'low', 'high'], effort: 'high' })
    expect(out[3]).toEqual({ id: air.id, name: 'glm-air', context: 64000, output: 4096, images: false })
  })
}

test('a console list that fails, says a code, or is not a list leaves the plan\'s models', async () => {
  for (const answer of [
    () => new Response('oops', { status: 500 }),
    () => new Response('<html>sign in</html>', { status: 403 }),
    () => new Response('not json', { status: 200 }),
    () => { throw new TypeError('network down') },
    () => Response.json({ code: 11166, msg: 'nope' }),
    () => Response.json({ code: 0, data: {} }),
    () => Response.json({ code: 0, data: [{ name: 'no id' }, null] }),
  ]) {
    const sent = serve({ console: answer })
    const out = await _internal.liveModels(_internal.SITES.workbuddy, account())
    expect(out.map(m => m.id)).toEqual(planIds)
    expect(sent.map(c => c.path)).toEqual(['/v3/config', CONSOLE])
  }
})

test('a personal account never asks the console', async () => {
  for (const enterpriseId of [undefined, '', '   ']) {
    const sent = serve()
    const out = await _internal.liveModels(_internal.SITES.workbuddy, account({ enterpriseId }))
    expect(sent.map(c => c.path)).toEqual(['/v3/config'])
    expect(out.map(m => m.id)).toEqual(planIds)
  }
})

// WorkBuddy 0.2.85 (plugins#2915): a cloud-hosted enterprise's /v3/config can hold its switches
// alone, neither agents nor models, while the console lists its custom: ones. So the console's list
// is asked of every enterprise account, and with no cli agent in the config the plugin's own list of
// the plan's models is put before the console's. Before 0.2.85 the list was asked only when the
// config had a cli agent, and such an enterprise's models were none.
const noAgent = { code: 0, data: { models: plan.data.models } }

test('a config without the cli agent asks a personal account no console list, and lists nothing', async () => {
  const sent = serve({ config: noAgent })
  expect(await _internal.liveModels(_internal.SITES.workbuddy, account({ enterpriseId: undefined }))).toEqual([])
  expect(sent.map(c => c.path)).toEqual(['/v3/config'])
})

const ownModels = site => _internal.SITES[site].models.map(([id, name, context, efforts, output]) => ({
  id, name, context, output, images: !_internal.textOnly(_internal.SITES[site], id), ...(efforts ? { efforts } : {}),
}))

for (const [site, host] of Object.entries(sites)) {
  test(`${site}: an enterprise account's config without the cli agent lists the plan's own models before the console's`, async () => {
    const sent = serve({ config: noAgent })
    const out = await _internal.liveModels(_internal.SITES[site], account())
    expect(sent.map(c => [c.host, c.method, c.path])).toEqual([[host, 'GET', '/v3/config'], [host, 'GET', CONSOLE]])
    // The console's own models come as ever, after the plan's; the plan's are the plugin's list of
    // them, which before 0.2.85 stood in for the config's alone and so was shown by itself.
    expect(out.slice(-2)).toEqual([
      { id: qwen.id, name: 'qwen-plus', context: 128000, output: 8192, images: true, efforts: ['none', 'low', 'high'], effort: 'high' },
      { id: air.id, name: 'glm-air', context: 64000, output: 4096, images: false },
    ])
    expect(out.slice(0, -2)).toEqual(ownModels(site))
    if (site === 'workbuddy') {
      // The plan's current Kimi (2026-12-24) is in WorkBuddy's own list, for an enterprise whose
      // config names no models; WorkBuddy AI's list doesn't name it.
      expect(out.filter(m => m.id.startsWith('kimi-k3.1-pro'))).toEqual([
        { id: 'kimi-k3.1-pro', name: 'Kimi-K3.1-Pro', context: 1000000, output: 32000, images: true, efforts: ['low', 'high', 'max'] },
        { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi-K3.1-Pro-Highspeed', context: 1000000, output: 32000, images: true, efforts: ['low', 'high', 'max'] },
      ])
    } else expect(out.filter(m => m.id.startsWith('kimi-k3.1-pro'))).toEqual([])
  })
}

test('an enterprise account\'s config without the cli agent lists its image models too, after the rest', async () => {
  // LoongPass's own listing of WorkBuddy's image models (from the product config's tags) follows
  // upstream's list of the plan's models, in a config that names no agent.
  const id = 'hunyuan-image-alpha'
  const sent = serve({ config: { code: 0, data: { models: [{ id, tags: ['text-to-image'] }, { id: id + '-edit', tags: ['image-to-image'] }] } } })
  const out = await _internal.liveModels(_internal.SITES.workbuddy, account())
  expect(sent.map(c => c.path)).toEqual(['/v3/config', CONSOLE])
  expect(out.slice(0, -1).map(m => m.id)).toEqual([...ownModels('workbuddy').map(m => m.id), qwen.id, air.id])
  expect(out.at(-1)).toMatchObject({ id, name: id, draws: true, images: true, editor: id + '-edit', free: false })
})

test('a custom: model the plan already lists stays where the plan put it, once', async () => {
  const queued = structuredClone(plan)
  queued.data.agents[0].models.push(qwen.id)
  queued.data.models.push(qwen)
  serve({ config: queued })
  const out = await _internal.liveModels(_internal.SITES.workbuddy, account())
  expect(out.map(m => m.id)).toEqual(['auto', 'glm-5.3-flash', qwen.id, air.id])
})

test('through the native host, a scheduled enterprise account lists its console models and a personal account asks none', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-models-'))
  const authPath = join(directory, 'plugin-auth.json')
  const preload = join(directory, 'fixture.mjs')
  const grant = uid => ({ type: 'oauth', uid, access: 'fake-' + uid, refresh: '', expires: 4102444800000 })
  await writeFile(authPath, JSON.stringify({
    'workbuddy#enterprise': { ...grant('ent'), enterpriseId: 'ent-1' },
    'workbuddy#personal': grant('personal'),
  }))
  await writeFile(preload, `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input))
      appendFileSync('calls', JSON.stringify([new Headers(init.headers).get('authorization'), url.host, url.pathname]) + '\\n')
      if (url.pathname === '/v3/config') return Response.json(${JSON.stringify(plan)})
      if (url.pathname === ${JSON.stringify(CONSOLE)}) return Response.json(${JSON.stringify(consoleList)})
      throw Error('Unexpected synthetic request: ' + url.pathname)
    }
  `)
  const child = spawn(process.execPath, ['--preload', preload, join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let sequence = 0
  async function rpc(method, params) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    for (;;) {
      const line = await output.next()
      if (line.done) throw Error('Native host exited before its reply')
      const reply = JSON.parse(line.value)
      if (reply.id !== id) continue
      if (reply.error) throw Error(reply.error.message)
      return reply.result
    }
  }
  try {
    const initialized = await rpc('init', {
      authPath, directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }],
    })
    expect(initialized.plugins[0].error).toBeUndefined()
    const [row] = await rpc('providers', { account: 'workbuddy#enterprise' })
    expect(row.accounts.map(a => a.key)).toEqual(['workbuddy#enterprise'])
    // The enterprise's own models are the account's, after the plan's, with what the console said.
    expect(row.models.map(m => m.id).slice(0, 4)).toEqual([...planIds, ...ownIds])
    expect(row.models.find(m => m.id === qwen.id)).toMatchObject({
      name: 'qwen-plus', apiId: qwen.id, context: 128000, output: 8192, image: true, inputs: ['text', 'image'],
      npm: '@ai-sdk/openai-compatible', url: 'https://copilot.tencent.com/v2',
    })
    const [personal] = await rpc('providers', { account: 'workbuddy#personal' })
    expect(personal.accounts.map(a => a.key)).toEqual(['workbuddy#personal'])
    expect(personal.models.map(m => m.id).slice(0, 2)).toEqual(planIds)
    expect(personal.models.filter(m => m.id.startsWith('custom:'))).toEqual([])
    // One listing asks the plan's config for the account and, for the enterprise account only, its console list.
    expect((await readFile(join(directory, 'calls'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))).toEqual([
      ['Bearer fake-ent', 'copilot.tencent.com', '/v3/config'],
      ['Bearer fake-ent', 'copilot.tencent.com', CONSOLE],
      ['Bearer fake-personal', 'copilot.tencent.com', '/v3/config'],
    ])
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await exited
    clearTimeout(timer)
    await rm(directory, { recursive: true, force: true })
  }
})
