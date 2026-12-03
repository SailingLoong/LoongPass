import { afterEach, expect, test } from 'bun:test'
import { AStudio, Bailu, CodeArts, DuMate, Lingxi, MonkeyCode, QuWork } from '../runtime/providers/community/index.mjs'

const savedFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = savedFetch })
const host = { directory: '/fixture' }
const web = { type: 'oauth', source: 'web', browserProfile: 'profile-only', access: 'profile-only', uid: 'person' }

test('model access describes the credential or upstream connection needed by each app', async () => {
  for (const entry of [AStudio, CodeArts, Bailu]) {
    const plugin = await entry(host)
    const access = plugin.auth.modelAccess
    expect(access.type).toBe('credential')
    expect(plugin.auth.methods[access.method].type).toBe('api')
  }
  for (const entry of [DuMate, Lingxi, QuWork]) {
    expect((await entry(host)).auth.modelAccess.type).toBe('wallet')
  }
  expect((await MonkeyCode(host)).auth.modelAccess).toEqual({ type: 'external', plugin: 'Providers Hub', url: 'https://github.com/Gyl1219/magpie-providers-hub' })
})

test('account-only browser profiles publish no model and send no inference credentials', async () => {
  globalThis.fetch = () => { throw new Error('unexpected request') }
  for (const factory of [AStudio, CodeArts, Bailu]) {
    const plugin = await factory(host)
    expect(await plugin.provider.models({ models: { seed: {} } }, { auth: web })).toEqual({})
    await expect(plugin.auth.loader(async () => web)).rejects.toThrow()
    expect(plugin.auth.methods.some(m => m.label === '官方网页登录')).toBe(true)
  }
})

test('AStudio lists only available Responses models and preserves upstream image and free flags', async () => {
  const auth = { type: 'api', key:'issued-model-token' }
  globalThis.fetch = async (url, init) => {
    expect(String(url)).toBe('https://astronstudio-api-volces-prod.xf-yun.com/api/v1/model-manager/models')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer issued-model-token')
    return Response.json({ data: { models: [
      { slug:'spark-x2.5', display_name:'Spark X2.5', input_modalities:['text','image'], badge:{text:{en:'Free'}} },
      { slug:'hidden', visibility:'hidden' }, { slug:'desktop-only', supported_in_api:false },
    ] } })
  }
  const plugin = await AStudio(host)
  const rows = await plugin.provider.models({models:{}}, { auth })
  expect(Object.keys(rows)).toEqual(['spark-x2.5'])
  expect(rows['spark-x2.5']).toMatchObject({ free:true, api:{id:'spark-x2.5',npm:'@ai-sdk/openai'}, capabilities:{input:{image:true}} })
})

test('BAILU retains the authenticated model catalog and sends the original image request only to the official gateway', async () => {
  const plugin = await Bailu(host)
  const auth = { type:'api', key:'synthetic-model-key' }
  const media = JSON.stringify({model:'bailu-2.8',messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,AAEC/w=='}}]}]})
  const seen = []
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init)
    expect(req.headers.get('authorization')).toBe('Bearer synthetic-model-key')
    seen.push(req.url)
    if (req.method === 'GET') return Response.json({data:[{id:'bailu-2.8'},{id:'bailu-2.7'}]})
    expect(await req.text()).toBe(media)
    return Response.json({choices:[]})
  }
  const catalog = await plugin.provider.models({models:{}}, {auth})
  expect(catalog['bailu-2.8'].capabilities.input.image).toBe(true)
  expect(catalog['bailu-2.7'].capabilities.input.image).toBe(false)
  const loader = await plugin.auth.loader(async () => auth)
  await expect(loader.fetch('https://example.invalid/chat/completions',{method:'POST',body:media})).rejects.toThrow()
  await loader.fetch('https://bailucode.com/openapi/v1/chat/completions',{method:'POST',body:media})
  expect(seen).toEqual(['https://bailucode.com/openapi/v1/models','https://bailucode.com/openapi/v1/chat/completions'])
})

test('CodeArts uses the signed account catalog, its exact model and image body, and honors a refused request', async () => {
  const plugin = await CodeArts(host)
  const method = plugin.auth.methods.find(m => m.type === 'api')
  const inputs = { accessKey: 'fixture-ak', secretKey: 'fixture-sk', securityToken: 'fixture-session' }
  const base = 'https://snap-access.cn-north-4.myhuaweicloud.com'
  const body = JSON.stringify({model:'glm-5.3-flash', messages:[{role:'user',
    content:[{type:'image_url', image_url:{url:'data:image/png;base64,AAEC/w=='}}]}]})
  const urls = []
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init)
    urls.push(req.url)
    expect(req.headers.get('authorization')).toMatch(/^SDK-HMAC-SHA256 Access=fixture-ak,/)
    expect(req.headers.get('x-security-token')).toBe('fixture-session')
    expect(req.headers.has('cookie')).toBe(false)
    if (req.method === 'GET') {
      expect(req.url).toBe(base + '/v1/model/builtin')
      return Response.json({builtinModels:[{model_id:'glm-5.3-flash', max_tokens:4096},
        {model_id:'glm-5.2'}, {model_id:'kimi-k2.6-vl'}]})
    }
    expect(req.url).toBe(base + '/api/v2/chat/completions')
    expect(await req.text()).toBe(body)
    return new Response('', {status:403})
  }
  const grant = await method.authorize(inputs)
  expect(grant.type).toBe('success')
  const auth = {type:'api',key:grant.key}
  const catalog = await plugin.provider.models({}, {auth})
  expect(Object.keys(catalog)).toEqual(['glm-5.3-flash', 'glm-5.2'])
  expect(catalog['glm-5.3-flash']).toMatchObject({capabilities:{input:{image:true}}, limit:{output:4096}})
  expect(catalog['glm-5.2'].capabilities.input.image).toBe(false)
  const loader = await plugin.auth.loader(async () => auth)
  await expect(loader.fetch(base + '/v1/model/builtin', {method:'POST',body})).rejects.toThrow()
  expect((await loader.fetch(base + '/api/v2/chat/completions', {method:'POST',headers:{cookie:'unrelated'},body})).status).toBe(403)
  expect(urls.length).toBe(3)
})

test('new model grants require an accepted credential and a nonempty live catalog', async () => {
  const fixtures = [[AStudio,{modelKey:'fixture'}],[Bailu,{modelKey:'fixture'}],
    [CodeArts,{accessKey:'fixture-ak', secretKey:'fixture-sk',securityToken:'fixture-session'}]]
  for (const [factory, inputs] of fixtures) {
    const plugin = await factory(host)
    const method = plugin.auth.methods.find(m => m.type === 'api')
    expect(method.prompts.every(prompt => prompt.type === 'password')).toBe(true)
    for (const status of [401,403,503]) {
      globalThis.fetch = async () => new Response('',{status})
      expect((await method.authorize(inputs)).type).toBe('failed')
    }
    globalThis.fetch = async () => Response.json({ data:{models:[]}, builtinModels:[] })
    expect((await method.authorize(inputs)).type).toBe('failed')
  }
})

test('AStudio forwards Responses input_image and the streaming answer intact', async () => {
  const plugin = await AStudio(host)
  const loader = await plugin.auth.loader(async () => ({type:'api',key:'fixture-token'}))
  const body = JSON.stringify({model:'spark-x2.5',stream:true,input:[{role:'user',content:[
    {type:'input_text',text:'Read the card'}, {type:'input_image',image_url:'data:image/png;base64,AAEC/w=='}]}]})
  globalThis.fetch = async request => {
    expect(request.url).toBe('https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1/responses')
    expect(request.headers.get('authorization')).toBe('Bearer fixture-token')
    expect(request.headers.has('x-api-key')).toBe(false)
    expect(request.redirect).toBe('error')
    expect(await request.text()).toBe(body)
    return new Response('data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})
  }
  const response = await loader.fetch('https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1/responses',
    {method:'POST',headers:{'x-api-key':'unrelated'},body})
  expect(await response.text()).toBe('data: [DONE]\n\n')
})
