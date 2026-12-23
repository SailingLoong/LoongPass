import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkBuddyAuthPlugin } from '../runtime/vendor/plugins/workbuddy/index.mjs'
import { LoomyAuthPlugin, _internal as loomy } from '../runtime/vendor/plugins/loomy/index.mjs'

const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original })
const auth = { type: 'oauth', uid: 'fixture', access: 'fixture', expires: Date.now() + 86_400_000, tokenObtainedAt: Date.now() }
const image = 'data:image/png;base64,AQID'
const make = (model, refs = [image]) => ({
  headers: {'content-type':'application/json'}, method:'POST',
  body: JSON.stringify({model, prompt:'redraw', n:1, size:'auto', reference_images:refs})
})
const answer = {data:[{url:'https://fixture.invalid/result.png'}]}

test('Loomy converts an edit to one JSON draw and never drops a missing reference', async () => {
  const calls = []
  globalThis.fetch = async (url,opts) => {
    calls.push([url, JSON.parse(opts.body)])
    return Response.json(answer)
  }
  const hooks = await LoomyAuthPlugin()
  const loader = await hooks.auth.loader(async () => auth)
  const url = 'https://fixture.invalid/v1/images/edits'
  expect((await loader.fetch(url,make('Hy-Image-3.5-preview',[]))).status).toBe(400)
  expect(await (await loader.fetch(url,make('Hy-Image-3.5-preview'))).json()).toEqual(answer)
  expect(calls).toEqual([['https://loomyad.xunfei.cn/api/v1/images/generations',
    {model:'Hy-Image-3.5-preview',prompt:'redraw',n:1,image:[image]}]])
})

test("a Loomy draw names the account's own device, never the installed client's", async () => {
  // Loomy plugin 0.1.25 (magpie-plugins#2779): X-Loomy-Device-ID is always the id the plugin
  // derives per account, the SHA-256 of its user id in a v4 UUID's shape. 0.1.23 and 0.1.24 sent
  // the Loomy install's own ~/.loomy/device-id when that file held a UUID, and for every account:
  // what Loomy held against those requests would have landed on the user's own client too.
  const home = await mkdtemp(join(tmpdir(), 'loongpass-loomy-home-'))
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
  try {
    const deviceOf = async () => {
      let sent
      globalThis.fetch = async (_url, opts) => { sent = new Headers(opts.headers); return Response.json(answer) }
      const loader = await (await LoomyAuthPlugin()).auth.loader(async () => auth)
      expect((await loader.fetch('https://fixture.invalid/v1/images/edits', make('Hy-Image-3.5-preview'))).status).toBe(200)
      return sent.get('x-loomy-device-id')
    }
    process.env.HOME = home
    delete process.env.USERPROFILE
    const h = createHash('sha256').update('loomy-device:fixture').digest('hex')
    const own = `desktop-${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
    expect(await deviceOf()).toBe(own)
    // the installed client's device id is on this computer, in each shape the plugin once took
    await mkdir(join(home, '.loomy'))
    const file = join(home, '.loomy', 'device-id')
    for (const text of [
      'desktop-0F8A6C1E-1B2C-4D3E-8F40-5A6B7C8D9E0F\n', '0f8a6c1e-1b2c-4d3e-8f40-5a6b7c8d9e0f', 'not an id', '',
    ]) {
      await writeFile(file, text)
      expect(await deviceOf()).toBe(own)
    }
    // nothing of that read is left in the plugin
    expect(loomy.installDevice).toBeUndefined()
  } finally {
    for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value }
    await rm(home, { recursive: true, force: true })
  }
})

test('WorkBuddy discovers tagged image pairs independently of the chat list and unwraps its result', async () => {
  const id = 'hunyuan-image-alpha'
  const models = [{ id, tags:['text-to-image'] },{ id:id+'-edit', tags:['image-to-image'] }]
  const sent = []
  let code = 0
  globalThis.fetch = async (url,opts) => {
    if (String(url).endsWith('/v3/config')) return Response.json({code:0,data:{agents:[{name:'cli',models:['hy4std']}], models}})
    sent.push([String(url),JSON.parse(opts.body)])
    return Response.json({ code, data:answer, msg:'fixture' })
  }
  const hooks = await WorkBuddyAuthPlugin({})
  const provider = {id:'workbuddy',models:{}}
  const live = await hooks.provider.models(provider,{auth})
  expect(live[id].capabilities.output).toMatchObject({text:false,image:true})
  expect(live[id].capabilities.input.image).toBe(true)
  expect(live[id+'-edit']).toBeUndefined()
  expect(live.hy4std.capabilities.output.image).toBe(false)
  const loader = await hooks.auth.loader(async () => auth)
  const url = 'https://copilot.tencent.com/v2/images/edits'
  expect(await (await loader.fetch(url, make(id))).json()).toEqual(answer)
  expect(sent).toEqual([[url,{model:id+'-edit',prompt:'redraw',n:1,image:[image]}]])
  code = 14018
  expect((await loader.fetch(url,make(id))).ok).toBe(false)
  models.pop()
  const promptOnly = await hooks.provider.models(provider,{auth})
  expect(promptOnly[id].capabilities.input.image).toBe(false)
  expect((await loader.fetch(url,make(id))).status).toBe(400)
  expect(sent).toHaveLength(2)
})

test('only a Loomy account permission refusal is a forbidden image route', async () => {
  const hooks = await LoomyAuthPlugin()
  const loader = await hooks.auth.loader(async () => auth)
  for (const [type,status] of [['permission_error',403],['invalid_request_error',406]]) {
    globalThis.fetch = async () => Response.json({error:{code:406,type,message:'fixture'}},{status:406})
    const reply = await loader.fetch('https://fixture.invalid/v1/images/edits',make('example'))
    expect(reply.status).toBe(status)
    expect(await reply.text()).toContain('406')
  }
})

test('MiniMax image credit refusals do not become opaque gateway failures', async () => {
  const { handleMediaFetch } = await import('../runtime/vendor/plugins/minimax/native.mjs')
  const request = async (_site, path) => path.endsWith('/list') ? {
    partial:false, provider_failures:[], tools:[{
      provider:'matrix',provider_tool_name:'generate_image',runtime_tool_name:'connector__matrix__generate_image',input_schema_json:'{}'
    }]
  } : { result_json: JSON.stringify({ failed_items:[{err_code:402,error_msg:'hidden detail'}] }) }
  const reply = await handleMediaFetch('https://fixture.invalid/v1/images/generations',
    {method:'POST',body:JSON.stringify({prompt:'test'}),headers:{}},{siteId:'minimax-code',request})
  expect(reply.status).toBe(402)
  const text = await reply.text()
  expect(text).toContain('402')
  expect(text).not.toContain('hidden detail')
})
