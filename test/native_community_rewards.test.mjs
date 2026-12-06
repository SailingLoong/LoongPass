import { expect, test } from 'bun:test'
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { astudio } from '../runtime/providers/community/astudio.mjs'
import { dumate } from '../runtime/providers/community/dumate.mjs'
import { lingxi } from '../runtime/providers/community/lingxi.mjs'
import { monkeycode } from '../runtime/providers/community/monkeycode.mjs'
import { codelyPlugin } from '../runtime/providers/community/codely.mjs'
import { codearts } from '../runtime/providers/community/codearts.mjs'
import { quwork } from '../runtime/providers/community/quwork.mjs'
import { meoo } from '../runtime/providers/community/meoo.mjs'
import { qiniuPlugin } from '../runtime/providers/community/qiniu.mjs'
import { accountPlugin } from '../runtime/providers/community/account-plugin.mjs'
import * as community from '../runtime/providers/community/index.mjs'

const day = '2026-11-29'
const amount = v => v == null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v)
const adapter = (factory, request, extra = {}) => factory({ request, amount, today: () => day, ...extra })
const noNetwork = () => { throw Error('Unexpected request') }

test('installed package exposes distinct accounts, personal verification and their model authorization methods', async () => {
  const ids = []
  for (const factory of Object.values(community)) {
    const p = await factory({ directory: '/unused' }), config = {}
    await p.config(config)
    expect(Object.keys(config.provider)).toEqual([p.auth.provider])
    const hasModelGrant = ['astudio', 'bailucode', 'codearts'].includes(p.auth.provider)
    expect(p.auth.methods.map(m => m.type)).toEqual(hasModelGrant ? ['oauth', 'api'] : [p.auth.methods[0].type])
    expect(p.auth.usage).toBeFunction()
    if (p.auth.provider !== 'qiniu') {
      expect(p.auth.checkin).toBeFunction()
      expect(p.auth.checkinStatus).toBeFunction()
      expect(config.provider[p.auth.provider].models).toEqual({})
      if (hasModelGrant) expect(p.auth.loader).toBeFunction()
      else expect(p.auth.loader).toBeUndefined()
    }
    if (['monkeycode', 'monkeycode-global', 'bailucode', 'codearts'].includes(p.auth.provider)) expect(p.auth.checkinInteractive).toBe(true)
    ids.push(p.auth.provider)
  }
  expect(ids.sort()).toEqual(['astudio','bailucode','codearts','codely','dumate','meoo','monkeycode','monkeycode-global','qiniu','quwork','wps-lingxi'])
})

test('AStudio settles the daily ledger entry, ignoring other grants and an empty acknowledgement', async () => {
  let grant, posted = 0, reads = 0, offer = true
  const pauses = []
  const unrelated = { direction: 'CREDIT', operation: 'GRANT', reason: '新手礼包', amount: 1000 }
  const api = adapter(astudio, async (path, opts) => {
    expect(opts.headers.clientType).toBe('23')
    let data
    if (path.includes('/details?')) { reads++; data = { items: [unrelated, ...(grant ? [grant] : [])] } }
    else if (path.endsWith('/plan-config')) data = { dailyLoginEnabled: offer }
    else if (path.endsWith('/pending')) data = [{ componentType: 'DAILY_REWARD_DIALOG', popupId: 12, instanceKey: 'current' }]
    else if (path.endsWith('/complete')) {
      expect(opts.body).toEqual({ popupId: 12, instanceKey: 'current' }); posted++
    } else noNetwork()
    return { code: 0, data }
  }, { pause: async ms => { pauses.push(ms) } })
  const before = await api.observe()
  expect(before.receipt.outcome).toBe('claimable')
  // An empty ledger is read five times, four pauses apart, before the claim is called failed.
  expect((await api.claim(before)).outcome).toBe('failed')
  expect(posted).toBe(1)
  expect(pauses).toEqual([800, 800, 800, 800])
  expect(reads).toBe(6)
  grant = { direction: 'CREDIT', operation: 'GRANT', reason: '每日登录赠送', amount: 100, expireTime: '2026-12-29 23:59:59' }
  expect((await api.observe()).receipt.outcome).toBe('done')
  grant = null; offer = false
  expect((await api.observe()).receipt.outcome).toBe('inactive')
})

test("AStudio keeps reading the day's ledger for a grant that lands after the dialog is completed", async () => {
  let reads = 0, posted = 0
  const pauses = []
  const grant = { direction: 'CREDIT', operation: 'GRANT', reason: '每日登录赠送', amount: 100, expireTime: '2026-12-29 23:59:59' }
  const api = adapter(astudio, async path => {
    let data
    if (path.includes('/details?')) { reads++; data = { items: reads >= 4 ? [grant] : [] } }
    else if (path.endsWith('/plan-config')) data = {}
    else if (path.endsWith('/pending')) data = [{ componentType: 'DAILY_REWARD_DIALOG', popupId: 12, instanceKey: 'current' }]
    else if (path.endsWith('/complete')) { posted++; data = {} }
    else noNetwork()
    return { code: 0, data }
  }, { pause: async ms => { pauses.push(ms) } })
  const before = await api.observe()
  // The grant shows on the third read after the completion, which is sent once.
  const claimed = await api.claim(before)
  expect(claimed).toMatchObject({ outcome: 'claimed', scope: before.receipt.scope, credit: 100, unit: '积分' })
  expect(posted).toBe(1)
  expect(pauses).toEqual([800, 800])
  expect(reads).toBe(4)
})

test('Baidu uses bonus-ledger totals, and quota reads cannot request a bonus', async () => {
  let issued = false
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'cookieStore')
  Object.defineProperty(globalThis, 'cookieStore', { configurable: true, value: { get: async () => ({ value: 'fixture' }) } })
  try {
    const api = adapter(dumate, async (path, opts) => {
      let result
      if (path.endsWith('/user/info')) result = { bceAccountId: 'b', displayName: '账户 B' }
      else if (path.includes('quota_overview')) {
        expect(path).toContain('ignoreLoginBonus=true'); expect(opts?.method).toBeUndefined()
        result = { totalPoints: '1700.25', usedPoints: '199.75' }
      } else if (path.endsWith('/loginBonusInfo')) result = { hasIssued: issued, totalPoints: issued ? 1500 : 1000 }
      else if (path.endsWith('/loginBonus')) { expect(opts.method).toBe('POST'); issued = true }
      else noNetwork()
      return { code: 0, result }
    })
    expect(await api.identity()).toEqual({ id: 'b', name: '账户 B' })
    expect(await api.usage()).toMatchObject({ balance: 1500.5, unit: '积分' })
    expect(issued).toBe(false)
    expect(await api.claim(await api.observe())).toMatchObject({ outcome: 'claimed', credit: 500, unit: '积分' })
    expect((await api.observe()).receipt.outcome).toBe('done')
  } finally {
    if (prev) Object.defineProperty(globalThis, 'cookieStore', prev)
    else delete globalThis.cookieStore
  }
})

test('WPS accepts only the current daily task receipt and skips other available tasks', async () => {
  let done = false
  const calls = []
  const api = adapter(lingxi, async (p, options) => {
    calls.push([p, options?.method ?? 'GET'])
    let data
    if (p.endsWith('tasks')) data = { tasks: [
      { task_key: 'try_expert_mode', status: 'claimable', reward_amount: 200 },
      { task_key: 'daily_check_in', status: done ? 'claimed' : 'incomplete',
        extra: { check_in_days: [{ date: day, status: done ? 'claimed' : 'locked' }] } },
    ] }
    else if (p.endsWith('claim?date=' + day)) { done = true; data = { extra: { today_reward: 100 } } }
    else noNetwork()
    return { result: 'ok', data }
  })
  const before = await api.observe()
  expect(before.receipt.outcome).toBe('claimable')
  expect(await api.claim(before)).toEqual({ outcome: 'claimed', scope: 'daily_check_in/' + day, credit: 100, unit: '智点' })
  expect(calls.filter(row => row[1] === 'POST')).toEqual([['/api/public/v1/tasks/daily_check_in/claim?date=' + day, 'POST']])
})

test('MonkeyCode keeps millipoints separate from daily token quota and observes the official verification', async () => {
  let checked = false
  const api = adapter(monkeycode, async p => ({ code: 0, data: p.endsWith('checkin') ?
    { checked_in: checked } : { balance: 101250, daily_token_balance: 7000 } }))
  expect(await api.usage()).toMatchObject({ balance: 101.25, unit: '积分' })
  expect((await api.observe()).receipt.outcome).toBe('claimable')
  checked = true
  expect((await api.observe()).receipt.outcome).toBe('done')
  expect(api.claim).toBeUndefined()
})

test('Codely accepts decimal string balances and keeps pending receipts unsettled', async () => {
  let result = 'CREDIT_PENDING', submitted = 0, settled = false
  const p = codelyPlugin({}, { fetch: async (url, options) => {
    const path = new URL(url).pathname
    expect(options.headers.Authorization).toBe('Bearer fixture')
    if (path.endsWith('summary')) return Response.json({ remaining_points: '2400' })
    if (path.endsWith('/init')) return Response.json({ activity_status: 'ACTIVE', check_in_status: settled ? 'COMPLETED' : 'READY',
      can_check_in: !settled, check_in_count: settled ? 20 : 19,
      levels: [{ level: 20, status: settled ? 'COMPLETED' : 'CURRENT', reward_summary: '+300' }] })
    if (path.endsWith('/check-in')) { submitted++; settled = result === 'COMPLETED'; return Response.json({ check_in_status: result }) }
    noNetwork()
  } })
  const get = async () => ({ access: 'fixture' })
  expect(await p.auth.usage(get)).toMatchObject({ balance: 2400, unit: '算力积分' })
  const state = await p.auth.checkinStatus(get)
  expect((await p.auth.checkin(get, {}, { expectedScope: 'last-month' })).dispatched).toBe(false)
  expect(submitted).toBe(0)
  expect((await p.auth.checkin(get, {}, { expectedScope: state.scope })).outcome).toBe('failed')
  result = 'COMPLETED'
  expect(await p.auth.checkin(get, {}, { expectedScope: state.scope })).toMatchObject({ outcome: 'claimed', credit: 300, unit: '算力积分' })
})

test('Qiniu admits only Conatus Free and reports used tokens for this key', async () => {
  const p = qiniuPlugin({}, { fetch: async (url, options) => {
    if (url.endsWith('/models')) return Response.json({ data: [
      { id: 'paid-other' }, { id: 'qiniu/conatus-free', context_length: 1_000_000, max_tokens: 128_000 },
    ] })
    expect(options.headers.Authorization).toBe('Bearer fixture')
    return Response.json({ status: true, data: [{ id: 'qiniu/conatus-free', items: [{ name: 'input', unit: 'kToken', total: 1.25 }] }] })
  } })
  const [method] = p.auth.methods
  expect(method.keyless).toBe(true)
  expect(method.prompts[0].type).toBe('password')
  expect(await method.authorize({ apiKey: 'fixture' })).toEqual({ type: 'success', key: 'fixture' })
  const catalog = await p.provider.models({}, { auth: { key: 'fixture' } })
  expect(Object.keys(catalog)).toEqual(['qiniu/conatus-free'])
  expect(catalog['qiniu/conatus-free'].limit).toEqual({ context: 1_000_000, output: 128_000 })
  expect(catalog['qiniu/conatus-free'].capabilities.input).toEqual({ text: true, image: true })
  expect(catalog['qiniu/conatus-free'].capabilities.output).toEqual({ text: true })
  const usage = await p.auth.usage(async () => ({ key: 'fixture' }))
  expect(usage.balance).toBeUndefined()
  expect(usage.windows[0]).toMatchObject({ unit: 'tokens', display: '今日已用 1,250 Tokens' })
  expect(p.auth.checkin).toBeUndefined()
})

test('Qiniu forwards only the selected free chat request, preserving its bytes and stream', async () => {
  const content = [{ type: 'text', text: 'Describe the image.' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAEC/w==' } }]
  const body = JSON.stringify({ model: 'qiniu/conatus-free', stream: true, messages: [{ role: 'user', content }] })
  const endpoint = 'https://api.qnaigc.com/v1/chat/completions'
  let calls = 0
  const plugin = qiniuPlugin({}, { fetch: async request => {
    calls++
    expect(request.url).toBe(endpoint)
    expect(request.redirect).toBe('error')
    expect(request.headers.get('authorization')).toBe('Bearer local-fixture')
    expect(request.headers.has('x-api-key')).toBe(false)
    expect(await request.text()).toBe(body)
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  } })
  const { fetch: forward } = await plugin.auth.loader(async () => ({ key: 'local-fixture' }))
  for (const [url, payload] of [[endpoint, '{}'], [endpoint, '{"model":"other"}'], [endpoint + '?model=other', body],
    ['https://example.test/v1/chat/completions', body], ['https://api.qnaigc.com/v1/responses', body], [endpoint, 'invalid']]) {
    await expect(forward(url, { method: 'POST', body: payload })).rejects.toThrow()
  }
  expect(calls).toBe(0)
  const response = await forward(endpoint, { method: 'POST', body, headers: { 'x-api-key': 'ignored' } })
  expect(await response.text()).toBe('data: [DONE]\n\n')
  expect(calls).toBe(1)
})

test('explicit saved accounts retain their private profiles and never claim after an identity change', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-account-test-')), origin = 'https://example.invalid'
  let uid = 'fixture-a', writes = 0
  const open = async () => ({ navigate: async () => {}, close: async () => {},
    waitFor: async () => ({ uid, origin, name: 'A' }), evaluate: async () => { writes++; return { outcome: 'claimed' } } })
  const config = { id: 'fixture', name: 'test', login: origin, origins: [origin], readPath: '/me', adapter: monkeycode }
  try {
    const first = accountPlugin(config, { directory }, open)
    const session = await first.auth.methods[0].authorize(), saved = await session.callback()
    const root = join(directory, 'browser-accounts', 'fixture')
    expect(await readdir(root)).toEqual([saved.browserProfile])
    const restored = accountPlugin(config, { directory }, open)
    const stray = '00000000-0000-0000-0000-000000000000'
    await mkdir(join(root, stray))
    await restored.auth.retainBrowserProfiles([saved.browserProfile])
    expect(await readdir(root)).toEqual([saved.browserProfile])
    uid = 'fixture-b'
    expect((await restored.auth.checkin(async () => saved, {}, { expectedScope: 'scope' })).outcome).toBe('failed')
    expect(writes).toBe(0)
    await restored.auth.retainBrowserProfiles([])
    expect(await readdir(root)).toEqual([])
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('QuWork reports the granted points for an eligible account and honors the vendor binding requirement', async () => {
  let claimed = false, requires = true, writes = 0
  const api = adapter(quwork, async (path, options) => {
    let data
    if (path.endsWith('self')) data = { id: 79, points_entitlement: { total_points: '1099.60', permanent_points: '999.60', limited_points: '100' }, quota: 0 }
    else if (path.endsWith('status')) data = { can_claim: !claimed, claimed, wechat_required: requires }
    else if (path.endsWith('claim') && options.method === 'POST') { claimed = true; writes++; data = { granted: 100, points: 1199.6 } }
    else noNetwork()
    return { success: true, data }
  })
  expect((await api.observe()).receipt.outcome).toBe('ineligible')
  expect(await api.usage()).toMatchObject({ balance: 1099.6, unit: '积分' })
  expect(writes).toBe(0)
  requires = false
  const before = await api.observe()
  expect(before.receipt.outcome).toBe('claimable')
  expect(await api.claim(before)).toEqual({ outcome: 'claimed', scope: before.receipt.scope, credit: 100, unit: '积分' })
  expect(writes).toBe(1)
})

test('Meoo settles the daily login grant on its points ledger and asks for it only while none is recorded', async () => {
  let granted = false, lag = false, reply, asks = 0
  const login = { ledgerNo: 'L1', gmtCreate: day + ' 09:30:00', type: 'LOGIN_GRANT', typeName: '登录赠送', description: '每日登录', amount: 500 }
  const api = adapter(meoo, async (path, options) => {
    let data
    if (path === '/api/v1/user/me') data = { user_id: 'u-9', username: '账户 M', email: 'm@example.test', edition: 'personal' }
    else if (path === '/api/mc/entitlement/get') data = { userPointInfo: { account: { availableBalance: '2470.5' }, activeGrants: [
      { sourceType: 'DAILY_LOGIN', sourceTypeName: '登录赠送积分', totalRemainingAmount: 1970.5, grantDetails: [
        { remainingAmount: 500, expiresDate: '2026-12-05T23:59:59' }, { remainingAmount: 1470.5, expiresDate: '2026-12-03T00:00:00Z' }] },
      { sourceType: 'SUBSCRIPTION', sourceTypeName: '订阅赠送积分', grantDetails: [{ remainingAmount: 500, expiresDate: '2026-11-30T00:00:00' }] },
      { sourceType: 'OVERDRAFT', sourceTypeName: '欠费积分', grantDetails: [{ remainingAmount: -12, expiresDate: '2026-12-15T23:59:59' }] },
      { sourceType: 'REWARD', sourceTypeName: '活动奖励积分', grantDetails: [{ remainingAmount: 0, expiresDate: '2026-12-15T23:59:59' }] },
    ] } }
    else if (path === '/api/mc/pontos/ledger/list-and-summary') {
      expect(options.method).toBe('POST')
      expect(options.body).toEqual({ direction: 'GRANT', pageNum: 1, pageSize: 20, type: ['LOGIN_GRANT'], startTime: day + 'T00:00:00', endTime: day + 'T23:59:59' })
      // A reward of another type on the same day is not the login grant.
      return { success: true, data: { list: granted ? [{ ...login, type: 'REWARD_GRANT' }, login] : [], total: granted ? 2 : 0 } }
    }
    else if (path === '/api/mc/entitlement/init') { asks++; granted = reply.dailyLoginGranted === true && !lag; data = reply }
    else noNetwork()
    // As on the official page, a reply without the flag is read as long as it carries data.
    return path === '/api/mc/entitlement/get' ? { data } : { success: true, data }
  })
  expect(await api.identity()).toEqual({ id: 'u-9', name: '账户 M', email: 'm@example.test' })
  expect(await api.usage()).toEqual({ balance: 2470.5, unit: '积分', windows: [
    { name: '积分', balance: 2470.5, unit: '积分' },
    { name: '登录赠送', balance: 1970.5, unit: '积分', aside: true },
    { name: '订阅积分', balance: 500, unit: '积分', aside: true },
  ], creditBatches: [
    { id: 'meoo:DAILY_LOGIN:2026-12-05T15:59:59.000Z', at: '2026-12-05T15:59:59.000Z', unit: '积分', remaining: 500 },
    { id: 'meoo:DAILY_LOGIN:2026-12-03T00:00:00.000Z', at: '2026-12-03T00:00:00.000Z', unit: '积分', remaining: 1470.5 },
    { id: 'meoo:SUBSCRIPTION:2026-11-29T16:00:00.000Z', at: '2026-11-29T16:00:00.000Z', unit: '积分', remaining: 500 },
  ] })
  const before = await api.observe()
  expect(before).toEqual({ day, grants: [], receipt: { outcome: 'claimable', scope: 'daily-login/' + day } })
  expect(asks).toBe(0)
  reply = { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 500, dailyLoginBalanceAfter: 2470.5 }
  expect(await api.claim(before)).toEqual({ outcome: 'claimed', scope: before.receipt.scope, credit: 500, unit: '积分' })
  expect((await api.observe()).receipt.outcome).toBe('done')
  // A startup reply that says the day's grant was already made is a receipt of its own.
  granted = false
  reply = { initialized: true, dailyLoginGranted: false, dailyLoginSkipReason: 'ALREADY_GRANTED_TODAY' }
  expect(await api.claim(await api.observe())).toEqual({ outcome: 'done', scope: before.receipt.scope })
  // Neither a ledger row nor a granting reply stays an unsettled claim.
  reply = { initialized: true, dailyLoginGranted: false }
  expect(await api.claim(await api.observe())).toEqual({ outcome: 'failed' })
  // The ledger may lag behind the grant; the reply then names the amount.
  granted = false; lag = true
  reply = { initialized: true, dailyLoginGranted: true, dailyLoginGrantAmount: 1000 }
  expect(await api.claim(await api.observe())).toEqual({ outcome: 'claimed', scope: before.receipt.scope, credit: 1000, unit: '积分' })
  expect(asks).toBe(4)
})

test('Meoo treats an ended web session as a sign-in to renew rather than a momentary failure', async () => {
  let me = { success: true, data: null, redirectUrl: 'https://meoo.com/login' }
  const api = adapter(meoo, async path => path === '/api/v1/user/me' ? me
    : { success: false, errCode: 'LOGIN_INVALID', error: { message: '登录态已失效' } })
  await expect(api.identity()).rejects.toThrow('authorization_required')
  await expect(api.observe()).rejects.toThrow('authorization_required')
  me = { success: true, data: { user_id: 'u-9', need_login: true } }
  await expect(api.identity()).rejects.toThrow('authorization_required')
  // A reply that names no account is not proof of a sign-out.
  me = { success: true, data: { username: '页面结构改变' } }
  await expect(api.identity()).rejects.toThrow('unavailable')
  // A refusal that carries no sign-in code is a momentary failure, not a sign-out.
  await expect(adapter(meoo, async () => ({ success: false, message: '服务繁忙' })).usage()).rejects.toThrow('unavailable')
})

test('CodeArts uses its web console, fills exact credit buckets and retains an unconfirmed grant', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'cookieStore')
  Object.defineProperty(globalThis, 'cookieStore', { configurable: true, value: { get: async name => name === 'webcftk' ? { value: 'fixture' } : null } })
  let stage = { claimable: true }
  try {
    const api = adapter(codearts, async (path, options) => {
      expect(options?.method).toBeUndefined()
      if (path === '/chat/') return "window['cftk_cookie_key_cf2']='webcftk'"
      if (path.endsWith('/rest/me')) return { userId: 'iam-member', userName: 'fixture' }
      expect(options.headers['x-codearts-doer-scenario-type']).toBe('web')
      if (path.includes('ops/delivery?channel=WEB')) return { code: 0, data: { items: [
        { type: 'USER_LOGIN', title: '每日领取', campaignId: 'a', ...stage },
        { type: 'SHARE', title: '分享', claimable: true, campaignId: 's' },
      ] } }
      if (path.endsWith('/statistics/plugin')) return { metrics: [
        { name: 'usageTotalPackageCredit', package_credit_remain: '50' },
        { name: 'usageBonusPackageCredit', package_credit_remain: '50' },
      ] }
      noNetwork()
    })
    expect(await api.identity()).toEqual({ id: 'iam-member', name: 'fixture' })
    expect(await api.usage()).toMatchObject({ balance: 50, unit: '积分' })
    const before = await api.observe()
    expect(before.receipt).toEqual({ outcome: 'claimable', scope: JSON.stringify([day, ['a']]) })
    stage = { claimable: false, status: 'CLAIMED' }
    expect((await api.observe()).receipt.outcome).toBe('unknown')
    stage.status = 'CONFIRMED'
    expect((await api.observe()).receipt).toEqual({ outcome: 'done', scope: before.receipt.scope })
  } finally {
    if (previous) Object.defineProperty(globalThis, 'cookieStore', previous)
    else delete globalThis.cookieStore
  }
})
