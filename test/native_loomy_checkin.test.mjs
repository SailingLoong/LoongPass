// Loomy 0.1.19 (plugins#2489): the day's grant is credited by the website's check-in, asked with
// the website session cookie (loomy_web_session) an account keeps beside its gateway session. The
// gateway's first-login call, which answered success on every call and credited nothing, is no
// longer sent. The reply names the day's state, so a confirmed day is "done", never a new claim.
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { LoomyAuthPlugin, _internal } from '../runtime/vendor/plugins/loomy/index.mjs'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const WEB = 'https://loomy.xunfei.cn/api/workspace/points/daily-check-in'
const GATEWAY = 'https://loomyad.xunfei.cn'
const account = over => ({ type: 'oauth', access: 'gateway-session-1', expires: 0, accountId: 'uid-1', uid: 'uid-1', source: 'sms', ...over })
const confirmed = (date, amount = 5000) => Response.json({
  success: true, data: { dailyCheckIn: { status: 'claimed', amount, businessDate: date, resetsAt: `${date}T16:00:00Z` } },
})

function serve(reply) {
  const seen = []
  globalThis.fetch = async (input, init = {}) => {
    const call = { url: String(input), method: init.method, headers: [...new Headers(init.headers)], body: init.body }
    seen.push(call)
    return reply(call)
  }
  return seen
}
async function plugin() {
  return LoomyAuthPlugin({ client: { auth: { set: async () => {} } } })
}

test('Loomy checks in for the day on the website, with the web session and Beijing\'s date', async () => {
  // 17:30 UTC is the next day in Beijing: the vendor's business day is Beijing's, not the machine's.
  // The machine is put on UTC here, wherever the suite runs, so a machine-local date would differ.
  const zone = process.env.TZ
  process.env.TZ = 'UTC'
  setSystemTime(new Date('2026-12-15T17:30:00Z'))
  try {
    const seen = serve(() => confirmed('2026-12-16'))
    const hooks = await plugin()
    const result = await hooks.auth.checkin(async () => account({ webSession: 'loomy_web_session=web-sess-1; other=x' }))
    expect(seen).toHaveLength(1)
    const [call] = seen
    expect([call.url, call.method]).toEqual([WEB, 'POST'])
    expect(call.headers.find(([name]) => name === 'cookie')).toEqual(['cookie', 'loomy_web_session=web-sess-1'])
    // the gateway session is the gateway's: it never goes to the website
    expect(JSON.stringify(call.headers)).not.toContain('gateway-session-1')
    expect(JSON.parse(call.body)).toEqual({ businessDate: '2026-12-16' })
    // Confirmed for the day with what the vendor said it grants. This call cannot be shown to have
    // given anything, so it is no new claim.
    expect(result).toEqual({
      outcome: 'done', message: '今日（2026-12-16）签到已确认：每日赠送 5000 积分', until: '2026-12-16T16:00:00Z',
    })
    expect(result.credit).toBeUndefined()
    expect(result.signIn).toBeUndefined()
    // A repeat confirms the same day again.
    expect(await hooks.auth.checkin(async () => account({ webSession: 'web-sess-1' }))).toEqual(result)
    expect(seen.map(c => c.url)).toEqual([WEB, WEB])
  } finally {
    setSystemTime()
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone
  }
})

test('without a web session the assisted check-in fails, says what it lacks, and sends nothing', async () => {
  const seen = serve(() => { throw Error('nothing may be sent') })
  const hooks = await plugin()
  for (const webSession of [undefined, '', '   ', 'a b; c']) {
    const result = await hooks.auth.checkin(async () => account({ webSession }))
    expect(result.outcome).toBe('failed')
    expect(result.message).toContain('loomy_web_session')
    expect(result.message).not.toContain('已签到')
    expect(result.signIn).toBeUndefined()
  }
  expect(seen).toEqual([])
})

test('a website that refuses the cookie fails, and the gateway sign-in stands', async () => {
  const hooks = await plugin()
  const getAuth = async () => account({ webSession: 'stale' })
  const refused = serve(() => new Response('', { status: 401 }))
  const result = await hooks.auth.checkin(getAuth)
  expect(result.outcome).toBe('failed')
  expect(result.message).toContain('HTTP 401')
  expect(result.message).toContain('loomy_web_session')
  expect(result.signIn).toBeUndefined()
  // A login page's redirect is an answer, not a check-in: the browser is not followed.
  serve(() => new Response('', { status: 302, headers: { location: 'https://loomy.xunfei.cn/login' } }))
  expect((await hooks.auth.checkin(getAuth)).message).toContain('HTTP 302')
  expect(refused).toHaveLength(1)
})

test('an answer that does not confirm today is not a done day', async () => {
  const hooks = await plugin()
  const getAuth = async () => account({ webSession: 'web-sess-1' })
  const today = _internal.businessDate()
  const replies = [
    { success: false, data: { dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: today } } },
    { success: true },
    { success: true, data: { dailyCheckIn: { status: 'available', amount: 5000, businessDate: today } } },
    { success: true, data: { dailyCheckIn: { status: 'claimed', amount: 5000, businessDate: '2026-12-13' } } },
    { code: '000000', desc: 'ok', data: { dailyBalance: 5000 } },
  ]
  for (const body of replies) {
    serve(() => Response.json(body))
    const result = await hooks.auth.checkin(getAuth)
    expect(result.outcome).toBe('failed')
    expect(result.message).toContain('未确认')
  }
  serve(() => Response.json({ success: false, error: { code: 'INVALID_REQUEST' } }, { status: 400 }))
  const refused = await hooks.auth.checkin(getAuth)
  expect(refused.outcome).toBe('failed')
  expect(refused.message).toContain('HTTP 400')
  expect(refused.message).toContain('INVALID_REQUEST')
})

test('the web session is the check-in\'s alone: the balance read and a chat carry the gateway session', async () => {
  const stream = 'data: ' + JSON.stringify({
    id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
  }) + '\n\ndata: [DONE]\n\n'
  const seen = serve(({ url }) => {
    const { origin, pathname } = new URL(url)
    if (origin !== GATEWAY) throw Error('unexpected origin ' + origin)
    if (pathname === '/api/v2/points/records')
      return Response.json({ code: '000000', data: { data: { balance: '10.0625', dailyLimitPoints: '50.125', dailyRemainingPoints: '37.59375' } } })
    if (pathname === '/api/v1/points/records')
      return Response.json({ code: '000000', data: { data: { list: [], pageNo: 1, pageSize: 100, total: 0 } } })
    if (pathname === '/api/v1/chat/completions')
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    throw Error('unexpected request ' + pathname)
  })
  const hooks = await plugin()
  const getAuth = async () => account({ webSession: 'web-sess-1' })
  const usage = await hooks.auth.usage(getAuth)
  expect(usage.error).toBeUndefined()
  const loader = await hooks.auth.loader(getAuth)
  const answer = await loader.fetch(loader.baseURL + '/chat/completions', {
    method: 'POST', body: JSON.stringify({ model: 'glm-5.3', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  expect(answer.status).toBe(200)
  await answer.text()
  expect(seen.map(c => new URL(c.url).pathname).sort()).toEqual([
    '/api/v1/chat/completions', '/api/v1/points/records', '/api/v2/points/records',
  ])
  for (const call of seen) {
    expect(call.headers.find(([name]) => name === 'token')).toEqual(['token', 'gateway-session-1'])
    expect(call.headers.find(([name]) => name === 'cookie')).toBeUndefined()
    expect(JSON.stringify(call.headers)).not.toContain('web-sess-1')
  }
})

test('the SMS sign-in keeps the optional web session, cut to its value; a pasted session still cannot sign in', async () => {
  const seen = serve(({ url }) => {
    if (url.endsWith('/login/phone/sendMsgCode')) return Response.json({ code: '000000', data: { msgid: 'm1' } })
    if (url.endsWith('/login/phone/checkCode')) return Response.json({ code: '000000', data: { session: 'sess-1', userid: '261014155255771375' } })
    throw Error('unexpected request ' + url)
  })
  const hooks = await plugin()
  const [sms, paste] = hooks.auth.methods
  expect(sms.prompts.map(p => [p.type, p.key, p.required])).toEqual([['text', 'phone', undefined], ['password', 'webSession', false]])
  const flow = await sms.authorize({ phone: '138 0013 8000', webSession: 'x=1; loomy_web_session=w1; y=2' })
  expect(await flow.callback('123456')).toMatchObject({
    type: 'success', access: 'sess-1', accountId: '261014155255771375', uid: '261014155255771375', webSession: 'w1',
  })
  const bare = await (await sms.authorize({ phone: '13800138000' })).callback('123456')
  expect(bare.type).toBe('success')
  expect('webSession' in bare).toBe(false)
  expect(await sms.authorize({ phone: '13800138000', webSession: 'a b; c' })).toMatchObject({ type: 'failed' })
  // LoongPass's own rule: a pasted session's user ID cannot be verified, with or without a web session.
  expect(await paste.authorize({ session: 's', webSession: 'w2' })).toMatchObject({
    type: 'failed', error: expect.stringContaining('请使用短信验证码登录'),
  })
  expect(seen).toHaveLength(4)
})
