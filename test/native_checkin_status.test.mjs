import { expect, test } from 'bun:test'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Run against the pinned package, or a private replay of the source patch.
const runtime = process.env.LOONGPASS_CHECKIN_RUNTIME || fileURLToPath(new URL('../runtime', import.meta.url))

// `status` is the HTTP status of the status reply (500 with code 1406011050 is MiniMax Global's
// subscribers-only refusal); `plan` answers the plan read that refusal leads to; `claimReply`
// ({body, status}) answers the claim request; `blocked` is WorkBuddy's security refusal, whose
// day's end is read from the plugin for fixed times. `afterClaim` is the status reply once a claim
// has been asked (MiniMax's China site reads its panel again after a claim): one body, or one for
// each such read in order, the last repeating, at HTTP status `afterClaimStatus`; `host` is the
// host's magpie object, given to the plugin as its host gives it; `panelMs` replaces the waits before
// MiniMax's panel is read again. Each call is kept with its query, its JSON body and the `token`
// header, and the whole hook's time in `spent`.
async function native(provider, answer, { claim = false, failure = false, status, plan, claimReply, blocked, afterClaim, afterClaimStatus, host, panelMs } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-status-plugin-'))
  try {
    await mkdir(join(directory, 'home'))
    const runner = join(directory, 'fixture.mjs')
    await writeFile(runner, `
      import { pathToFileURL } from 'node:url';
      const input = ${JSON.stringify({ provider, answer, claim, failure, status, plan, claimReply, blocked, afterClaim, afterClaimStatus, host, panelMs })};
      const calls = [];
      // the status reply once a claim has been asked: MiniMax's panel showing the claim unless said
      const reads = input.afterClaim === undefined ? null : Array.isArray(input.afterClaim) ? input.afterClaim : [input.afterClaim];
      const shown = input.provider === 'trae' ? {checked_in: true, enable: true, credits: 12.5}
        : input.provider === 'minimax' ? {data: {days: ${JSON.stringify(days(3))}}} : null;
      const endpoints = {
        workbuddy: ['/v2/billing/meter/checkin-activity-status', '/v2/billing/meter/daily-checkin'],
        'workbuddy-ai': ['/v2/billing/meter/checkin-activity-status', '/v2/billing/meter/daily-checkin'],
        minimax: ['/minimax-cloud/api/v1/signin/status', '/minimax-cloud/api/v1/signin/claim'],
        'minimax-code-global': ['/minimax-cloud/api/v1/signin/status', '/minimax-cloud/api/v1/signin/claim', '/v1/api/openplatform/coding_plan/remains'],
        trae: ['/trae/api/v2/ug/checkin_credits/status', '/trae/api/v2/ug/checkin_credits/claim'],
      };
      globalThis.fetch = async (inputURL, init = {}) => {
        const u = new URL(String(inputURL));
        const index = endpoints[input.provider].indexOf(u.pathname);
        if (index < 0) throw Error('Unexpected fixture request: ' + u.pathname);
        const headers = new Headers(init.headers);
        calls.push({path: u.pathname, host: u.host, method: init.method || 'GET', agent: headers.get('user-agent'),
          query: Object.fromEntries(u.searchParams), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
          token: headers.get('token'), origin: headers.get('origin'), referer: headers.get('referer'),
          language: headers.get('accept-language')});
        if (input.failure) throw Error('synthetic read failed');
        if (index === 2) return Response.json(input.plan);
        const claimed = calls.some(c => c.path.endsWith('/claim'));
        // the reads after a claim are the panel's second and later ones, the last said one repeating
        const sofar = calls.filter(c => c.path === u.pathname).length;
        const reread = claimed ? reads ? reads[Math.min(Math.max(sofar - 2, 0), reads.length - 1)] : shown : null;
        const answer = index === 0 && reread ? reread : index === 0 ? input.answer : ({
          workbuddy: {code: 0, data: {credit: 12.5, streak_days: 3}},
          'workbuddy-ai': {code: 0, data: {credit: 12.5, streak_days: 3}},
          minimax: {data: {claim_result: 1, points: 12.5}},
          'minimax-code-global': {data: {claim_result: 1, points: 12.5}},
          trae: {credits: 12.5},
        })[input.provider];
        const reply = index > 0 && input.claimReply ? input.claimReply
          : {body: answer, status: index === 0 && reread && input.afterClaimStatus ? input.afterClaimStatus : input.status};
        return Response.json(reply.body, reply.status ? {status: reply.status} : undefined);
      };
      const names = {workbuddy: 'WorkBuddyAuthPlugin', 'workbuddy-ai': 'WorkBuddyAIAuthPlugin', minimax: 'MiniMaxCodeAuthPlugin',
        'minimax-code-global': 'MiniMaxCodeGlobalAuthPlugin', trae: 'TraeCNAuthPlugin'};
      const module = await import(pathToFileURL(process.argv[2]).href);
      if (input.panelMs) module._internal.panelMs.splice(0, module._internal.panelMs.length, ...input.panelMs);
      const hooks = await module[names[input.provider]]({client: {auth: {set: async () => {}}}, ...(input.host ? {magpie: input.host} : {})});
      const auth = {type: 'oauth', uid: 'synthetic-account', realUserID: 'synthetic-account', accountId: 'synthetic-account', access: 'fake', refresh: '', expires: 4102444800000, patAuth: true};
      let result, error, spent;
      try {
        const from = Date.now();
        result = await hooks.auth[input.claim ? 'checkin' : 'checkinStatus'](async () => auth, {id: hooks.auth.provider});
        spent = Date.now() - from;
      }
      catch (e) { error = e.message; }
      // the app version each WorkBuddy build asks as, to compare with its user agent
      const apps = module._internal.appOf ? {workbuddy: module._internal.appOf(module._internal.SITES.workbuddy),
        'workbuddy-ai': module._internal.appOf(module._internal.SITES['workbuddy-ai'])} : undefined;
      const turned = input.blocked && module._internal.checkinRefused ? ['2026-12-22T14:31:00+08:00', '2026-12-22T23:59:59+08:00', '2026-12-23T00:00:00+08:00']
        .map(iso => new Date(module._internal.checkinRefused(new Error(input.blocked), Date.parse(iso)).until).toISOString()) : undefined;
      process.stdout.write(JSON.stringify({result, error, calls, apps, turned, spent}));
    `)
    const child = Bun.spawn([process.execPath, runner, join(runtime, 'vendor/plugins', dirs[provider], 'index.mjs')], {
      cwd: directory, env: { ...process.env, HOME: join(directory, 'home') },
      stdout: 'pipe', stderr: 'pipe',
    })
    const [output, error, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect(exit, error).toBe(0)
    return JSON.parse(output)
  } finally { await rm(directory, { recursive: true, force: true }) }
}

// WorkBuddy AI has had the China build's check-in since its 5.12.5 (plugin 0.2.71, 2026-12-15).
const dirs = {workbuddy: 'workbuddy', 'workbuddy-ai': 'workbuddy', minimax: 'minimax', 'minimax-code-global': 'minimax', trae: 'trae'}
const days = status => Array.from({ length: 7 }, (_, i) => ({ day_no: i + 1, is_today: i === 2, status: i === 2 ? status : 1, points: 12.5 }))
const eligible = {
  workbuddy: { code: 0, data: { active: true, today_checked_in: false } },
  'workbuddy-ai': { code: 0, data: { active: true, today_checked_in: false } },
  minimax: { data: { days: days(2) } },
  trae: { checked_in: false, enable: true },
}

for (const provider of Object.keys(eligible)) {
  test(`${provider}: public readonly hook stops before its existing claim request`, async () => {
    const read = await native(provider, eligible[provider])
    expect(read.error).toBeUndefined()
    expect(read.result.outcome).toBe('claimable')
    expect(read.calls).toHaveLength(1)
    // The native status transport includes POST on WB/TRAE; HTTP verbs cannot
    // identify reward mutations. The owner declares the read boundary.
    expect(read.calls[0].method).toBe(['workbuddy', 'workbuddy-ai', 'trae'].includes(provider) ? 'POST' : 'GET')
    expect(read.result.scope).toBeUndefined()
  })
  test(`${provider}: normal public checkin still follows the same read with a claim`, async () => {
    const read = await native(provider, eligible[provider], { claim: true })
    expect(read.error).toBeUndefined()
    expect(read.calls.filter(c => /claim$|daily-checkin$/.test(c.path))).toHaveLength(1)
    expect(read.result.outcome).toBe('claimed')
    expect(read.result.credit).toBe(12.5)
  })
  test(`${provider}: missing status fields cannot claim or become a definitive negative`, async () => {
    const read = await native(provider, provider === 'minimax' ? { data: { days: days(undefined) } } : {})
    expect(read.result?.outcome ?? 'unknown').toBe('unknown')
    expect(read.calls).toHaveLength(1)
  })
  test(`${provider}: failed status read never submits a reward mutation`, async () => {
    const read = await native(provider, {}, { failure: true })
    expect(read.calls.length).toBeGreaterThan(0)
    expect(read.calls.every(c => /status$|campaigns$/.test(c.path))).toBe(true)
    expect(['failed', 'unknown', undefined]).toContain(read.result?.outcome)
  })
}

for (const [provider, answer, outcome] of [
  ['workbuddy', {code: 0, data: {active: true, today_checked_in: true, today_credit: 12.5}}, 'done'],
  ['workbuddy', {code: 0, data: {active: false}}, 'inactive'],
  ['minimax', {data: {days: days(3)}}, 'done'],
  ['minimax', {data: {days: days(4)}}, 'ineligible'],
  ['minimax', {data: {days: days(1)}}, 'inactive'],
  ['trae', {checked_in: true, credits: 12.5}, 'done'],
  ['trae', {checked_in: false, enable: false}, 'inactive'],
]) {
  test(`${provider}: readonly native ${outcome} evidence remains definitive without a claim`, async () => {
    const read = await native(provider, answer)
    expect(read.error).toBeUndefined()
    expect(read.result.outcome).toBe(outcome)
    expect(read.calls).toHaveLength(1)
    if (outcome === 'done') expect(read.result.credit).toBe(12.5)
    expect(read.result.scope).toBeUndefined()
  })
}

// WorkBuddy AI has had the China build's check-in since its 5.12.5 (plugin 0.2.71): the same
// reads and claims, each build on its own site.
for (const [provider, site] of [['workbuddy', 'copilot.tencent.com'], ['workbuddy-ai', 'www.workbuddy.ai']]) {
  test(`${provider}: the check-in and its status read stay on the build's own site`, async () => {
    const read = await native(provider, eligible[provider])
    expect(read.result.outcome).toBe('claimable')
    const claimed = await native(provider, eligible[provider], { claim: true })
    expect(claimed.result.outcome).toBe('claimed')
    expect(claimed.result.credit).toBe(12.5)
    for (const call of [...read.calls, ...claimed.calls]) expect(call.host).toBe(site)
  })
}

// WorkBuddy AI's check-in has carried its desktop's Electron user agent since its 5.12.5 (plugin
// 0.2.71), and the China build's since plugin 0.2.78 (plugins#2735): Electron's own, naming the
// build's app version (which a newer installed app raises) under the build's product names.
const agentNames = { workbuddy: app => `WorkBuddy/${app} Chrome/`, 'workbuddy-ai': app => `WorkBuddyAI/${app} workbuddy-ai/${app} Chrome/` }
test('workbuddy builds: the check-in and its status read carry the desktop Electron user agent', async () => {
  for (const provider of ['workbuddy', 'workbuddy-ai']) {
    const claimed = await native(provider, eligible[provider], { claim: true })
    expect(claimed.result.outcome).toBe('claimed')
    expect(claimed.calls).toHaveLength(2)
    const [agent] = claimed.calls.map(c => c.agent)
    expect(agent).toMatch(/^Mozilla\/5\.0 \([^)]+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) [\w-]+\/\d+\.\d+\.\d+( [\w-]+\/\d+\.\d+\.\d+)? Chrome\/[\d.]+ Electron\/[\d.]+ Safari\/537\.36$/)
    expect(agent).toContain(`(KHTML, like Gecko) ${agentNames[provider](claimed.apps[provider])}`)
    expect(claimed.calls.map(c => c.agent)).toEqual([agent, agent])
  }
})

// WorkBuddy 0.2.83 (magpie-plugins#2845): WorkBuddy AI's security check turned an account's check-in
// away on 2026-12-22, at every ask of that day, the desktop app's own included. Such a refusal is
// now the day's failed answer with its end at the next Beijing midnight (LoongPass keeps that end
// with the result), and is not asked again at once as a hiccup would be, whatever its status and
// code. Any other refusal of WorkBuddy's is the failed answer it was, to be asked again later.
const blocked = 'This check-in was blocked for security reasons. Please try again later.'
const beijingMidnight = /T00:00:00\.000Z$/
for (const [provider, site] of [['workbuddy', 'copilot.tencent.com'], ['workbuddy-ai', 'www.workbuddy.ai']]) {
  const cases = [
    ['a business error', { claim: true, claimReply: { body: { code: 4003, msg: blocked } } }, 2, true],
    ['a server error', { claim: true, claimReply: { body: { code: 10000, msg: blocked }, status: 503 } }, 2, true],
    ['the status read', { claim: true, status: 403, answer: { code: 4003, msg: blocked } }, 1, true],
    // another refusal: failed as before, with no end said
    ['another refusal', { claim: true, claimReply: { body: { code: 4003, msg: '活动太火爆' } } }, 2, false],
  ]
  for (const [name, options, asked, held] of cases) {
    test(`${provider}: a check-in blocked for security is the day's failed answer, asked once (${name})`, async () => {
      const before = Date.now()
      const read = await native(provider, options.answer ?? eligible[provider], { ...options, blocked })
      const after = Date.now()
      expect(read.error).toBeUndefined()
      expect(read.result).toEqual(held
        ? { outcome: 'failed', message: blocked, until: expect.any(Number) }
        : { outcome: 'failed', message: '活动太火爆' })
      // the status read and one claim: a refusal held for the day is not asked again at once
      expect(read.calls).toHaveLength(asked)
      for (const call of read.calls) expect(call.host).toBe(site)
      if (held) {
        // the end is the next Beijing midnight: after now, a day away at most
        expect(read.result.until).toBeGreaterThan(after)
        expect(read.result.until - before).toBeLessThanOrEqual(24 * 3600_000)
        expect(new Date(read.result.until + 8 * 3600_000).toISOString()).toMatch(beijingMidnight)
        // the turn of the day itself belongs to the day after
        expect(read.turned).toEqual(['2026-12-22T16:00:00.000Z', '2026-12-22T16:00:00.000Z', '2026-12-23T16:00:00.000Z'])
      }
    })
  }
}

// MiniMax 0.2.21 (plugins#2450): the Global site made its daily check-in subscribers-only and
// answers a free account's status with HTTP 500 and code 1406011050. That is no day to claim.
const STATUS = '/minimax-cloud/api/v1/signin/status', CLAIM = '/minimax-cloud/api/v1/signin/claim'
const PLAN = '/v1/api/openplatform/coding_plan/remains'
const subscribersOnly = { message: 'Something went wrong. Please try again later.', code: 1406011050 }
const freeAccount = { base_resp: { status_code: 2062, status_msg: 'no active token plan subscription' } }
const paidAccount = { base_resp: { status_code: 0 }, model_remains: [{ model_name: 'general', current_interval_status: 1 }] }

for (const claim of [false, true]) {
  test(`minimax-code-global: a free account's 500/1406011050 is ineligible with the reason, and claims nothing (${claim ? 'checkin' : 'status'})`, async () => {
    const read = await native('minimax-code-global', subscribersOnly, { claim, status: 500, plan: freeAccount })
    expect(read.result).toEqual({
      outcome: 'ineligible', message: 'MiniMax Code (Global) daily check-in requires an active paid plan (code 1406011050)',
    })
    expect(read.calls.map(c => c.host)).toEqual(['agent.minimax.io', 'platform.minimax.io'])
  })
}

test('minimax-code-global: the plan read that cannot say leaves it ineligible', async () => {
  const read = await native('minimax-code-global', subscribersOnly, { status: 500 })
  expect(read.result.outcome).toBe('ineligible')
  expect(read.result.message).toContain('1406011050')
  expect(read.calls.map(c => c.path)).toEqual([STATUS, PLAN])
})

test(`minimax-code-global: a paid account's 500 stays failed, so a later assisted check-in can ask again`, async () => {
  const read = await native('minimax-code-global', subscribersOnly, { claim: true, status: 500, plan: paidAccount })
  expect(read.result.outcome).toBe('failed')
  expect(read.result.message).toContain('1406011050')
  expect(read.calls.map(c => c.path)).toEqual([STATUS, PLAN])
})

test('minimax-code-global: another 500 reads no plan; the China site never reads one', async () => {
  const other = await native('minimax-code-global', { error: 'internal error', code: 50001 }, { claim: true, status: 500 })
  expect(other.result.outcome).toBe('failed')
  expect(other.calls.map(c => c.path)).toEqual([STATUS])
  const china = await native('minimax', subscribersOnly, { claim: true, status: 500 })
  expect(china.result.outcome).toBe('failed')
  expect(china.result.message).toContain('1406011050')
  expect(china.calls.map(c => c.path)).toEqual([STATUS])
  expect(china.calls.map(c => c.host)).toEqual(['agent.minimaxi.com'])
})

// MiniMax 0.2.25 (plugins#2800): the Global site answers HTTP 200 with code 1406010471 for an account
// it gives no check-in credits that day. That is a definitive no for the day, not a failure to retry.
const unavailable = { base_resp: { status_code: 1406010471, status_msg: 'Daily check-in Credits are currently unavailable for this account.' } }

for (const claim of [false, true]) {
  test(`minimax-code-global: 200/1406010471 is ineligible with the reason, reads no plan and claims nothing (${claim ? 'checkin' : 'status'})`, async () => {
    const read = await native('minimax-code-global', unavailable, { claim })
    expect(read.result).toEqual({
      outcome: 'ineligible', message: 'Daily check-in Credits are currently unavailable for this account (code 1406010471)',
    })
    expect(read.calls.map(c => c.path)).toEqual([STATUS])
  })
}

test('minimax-code-global: another 200 with a base_resp error stays failed, and so does the China site', async () => {
  const other = await native('minimax-code-global', { base_resp: { status_code: 1009, status_msg: 'temporary error' } }, { claim: true })
  expect(other.result.outcome).toBe('failed')
  expect(other.result.message).toContain('temporary error')
  expect(other.calls.map(c => c.path)).toEqual([STATUS])
  const china = await native('minimax', unavailable, { claim: true })
  expect(china.result.outcome).toBe('failed')
  expect(china.result.message).toContain('Daily check-in Credits are currently unavailable for this account.')
  expect(china.calls.map(c => c.path)).toEqual([STATUS])
  expect(china.calls.map(c => c.host)).toEqual(['agent.minimaxi.com'])
})

// MiniMax 0.2.30 (plugins#3195): from 2027-01-01 the China site answers a claim that says the desktop
// client claim_result 1 and pays nothing, its panel keeping the day claimable. The China site now asks
// as MiniMax Code's web page does, and counts a claim once its panel shows it. A claim the panel never
// shows waits for the user where the host takes action_required (LoongPass's does: the accounts panel
// words it as the official client's step to finish), and is failed elsewhere. MiniMax 0.2.31: the
// China site's calls carry the web page's request headers too, by which it tells the page from the
// desktop client; asked with the web page's query but the desktop client's headers, a claim was
// answered as made and paid nothing.
const unpaid = 'MiniMax answered the check-in as made, but its own panel still shows today as not checked in, so no credits came: check in yourself in MiniMax Code'
const webPage = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  'https://agent.minimax.cn', 'https://agent.minimax.cn/', 'zh-CN,zh;q=0.9']

test('minimax: the China site asks its check-in as the web page and counts the claim once its panel shows it; the Global site asks as before and reads no panel after its claim', async () => {
  const china = await native('minimax', eligible.minimax, { claim: true })
  expect([china.error, china.result]).toEqual([undefined, { outcome: 'claimed', credit: 12.5, streak: 1 }])
  expect(china.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS])
  for (const call of china.calls) {
    // the web page's fields in the query, the sign-in in the header of that name as well as the bearer's
    expect(call.query).toMatchObject({ device_platform: 'web', client: 'web', lang: 'zh-CN', sys_language: 'zh', os_name: 'Windows', browser_name: 'Chrome' })
    expect(call.query.is_desktop).toBeUndefined()
    // one number for this computer, as a browser keeps one
    expect(call.query.device_id).toMatch(/^[1-9]\d{7}$/)
    expect(Number(call.query.device_id)).toBeGreaterThanOrEqual(10_000_000)
    expect(call.token).toBe('fake')
    expect(call.host).toBe('agent.minimaxi.com')
    // Chrome's user agent, and the origin, referer and language of MiniMax Code's web page
    expect([call.agent, call.origin, call.referer, call.language]).toEqual(webPage)
  }
  expect(new Set(china.calls.map(c => c.query.device_id)).size).toBe(1)
  expect([china.calls[1].method, china.calls[1].body]).toEqual(['POST', {}])
  const global = await native('minimax-code-global', eligible.minimax, { claim: true })
  expect(global.result.outcome).toBe('claimed')
  expect(global.calls.map(c => c.path)).toEqual([STATUS, CLAIM])
  for (const call of global.calls) {
    expect(call.query).toMatchObject({ device_platform: 'web', is_desktop: '1', desktop_version: '0.6.12', client: 'mcode' })
    expect(call.token).toBeNull()
    expect(call.host).toBe('agent.minimax.io')
    // the desktop client's own name, and none of the web page's headers
    expect([call.agent, call.origin, call.referer, call.language]).toEqual(['MiniMaxCode', null, null, null])
  }
})

test('minimax: a claim the panel shows a moment later is counted at the panel\'s next read, with what the claim paid', async () => {
  const read = await native('minimax', eligible.minimax, { claim: true, afterClaim: [{ data: { days: days(2) } }, { data: { days: days(3) } }] })
  expect([read.error, read.result]).toEqual([undefined, { outcome: 'claimed', credit: 12.5, streak: 1 }])
  // the status, one claim, and the panel read twice more
  expect(read.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS, STATUS])
})

test('minimax: a claim MiniMax answers as made while its panel keeps the day claimable pays nothing and waits for the user, on a host that takes action_required', async () => {
  const read = await native('minimax', eligible.minimax, { claim: true, afterClaim: { data: { days: days(2) } }, host: { checkinActionRequired: true } })
  expect([read.error, read.result]).toEqual([undefined, { outcome: 'action_required', message: unpaid }])
  // the status, one claim, and the panel at its three reads: at once, a second later and three more
  expect(read.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS, STATUS, STATUS])
  expect(read.spent).toBeGreaterThanOrEqual(4000)
  expect(read.spent).toBeLessThan(15000)
}, 20000)

test('minimax: the same claim on a host without action_required is failed with the reason, and no second claim is asked', async () => {
  for (const host of [{}, undefined]) {
    const read = await native('minimax', eligible.minimax, { claim: true, afterClaim: { data: { days: days(2) } }, host, panelMs: [0, 0, 0] })
    expect([read.error, read.result]).toEqual([undefined, { outcome: 'failed', message: unpaid }])
    expect(read.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS, STATUS, STATUS])
  }
})

test('minimax: a panel that can\'t be read after the claim fails the check-in, saying which read failed, rather than counting the claim', async () => {
  const read = await native('minimax', eligible.minimax, { claim: true, afterClaim: { error: 'internal error', code: 50001 }, afterClaimStatus: 500 })
  expect([read.error, read.result]).toEqual([undefined, { outcome: 'failed', message: 'check-in status after the claim: HTTP 500: error internal error; code 50001' }])
  expect(read.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS])
})

test('minimax: a panel that has turned to another day after the claim fails the check-in too, so whether the credits came isn\'t guessed', async () => {
  const turned = Array.from({ length: 7 }, (_, i) => ({ day_no: i + 1, is_today: i === 3, status: i === 3 ? 2 : 1, points: 12.5 }))
  const read = await native('minimax', eligible.minimax, { claim: true, afterClaim: { data: { days: turned } } })
  expect([read.error, read.result]).toEqual([undefined, { outcome: 'failed', message: 'check-in status after the claim: the day turned' }])
  expect(read.calls.map(c => c.path)).toEqual([STATUS, CLAIM, STATUS])
})

test('native host advertises only declared status hooks, isolates accounts and sanitizes failures', async () => {
  // Magpie 0c95e8e0 (#7868, #10291): a plugin's unawaited failure while it loads is reported under
  // that plugin's name instead of taking the host, and every provider on it, down. `late-*` fail so.
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-status-host-'))
  let child, pump
  const pending = new Map(), events = []
  try {
    const plugin = join(directory, 'plugin.mjs'), preload = join(directory, 'preload.mjs')
    await writeFile(preload, `globalThis.fetch = async () => { throw Error('No network in status host test'); };`)
    await writeFile(plugin, `
      import {appendFileSync} from 'node:fs';
      export const Fixture = async (_, options) => {
        if (options.late === 'rejection') Promise.reject(new Error('late from the fixture'));
        if (options.late === 'throw') setTimeout(() => { throw new Error('late from the fixture') }, 0);
        return { config: async c => { c.provider ??= {}; c.provider[options.id] = {name: options.id, models: {one: {name: 'One'}}}; },
        auth: {provider: options.id, methods: [],
          checkin: async (getAuth, _provider, context) => {
            appendFileSync('claims', JSON.stringify(context));
            const a = await getAuth();
            if (a.throw) throw Object.assign(Error('sign in again'), {signIn: a.throw});
            return a.claim ?? {outcome: 'claimed', scope: context?.expectedScope};
          },
          ...(options.supported ? {checkinStatus: async getAuth => {
            const a = await getAuth();
            await Bun.sleep(a.uid === 'slow' ? 15 : 0);
            if (a.uid === 'throws') throw Error('private-secret-not-a-message');
            return a.result ?? {outcome: 'claimable', scope: a.uid, until: 1794153600000};
          }} : {}),
        } };
      };
    `)
    child = Bun.spawn([process.execPath, '--preload', preload, resolve(runtime, 'vendor/magpie/host.js')],
      { cwd: directory, env: { ...process.env, HOME: directory }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
    const errors = new Response(child.stderr).text()
    pump = (async () => {
      let buffer = ''
      for await (const part of child.stdout) {
        buffer += new TextDecoder().decode(part)
        let index
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index); buffer = buffer.slice(index + 1)
          if (!line) continue
          const reply = JSON.parse(line), waiting = pending.get(reply.id)
          if (reply.event) events.push(reply)
          if (!waiting || reply.event) continue
          pending.delete(reply.id); clearTimeout(waiting.timer)
          reply.error ? waiting.reject(Error(reply.error.message)) : waiting.resolve(reply.result)
        }
      }
    })()
    let next = 0
    const rpc = (method, params) => new Promise((resolve, reject) => {
      const id = ++next, timer = setTimeout(() => reject(Error(`${method} timeout`)), 5000)
      pending.set(id, { resolve, reject, timer })
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n'); child.stdin.flush()
    })
    const initialized = await rpc('init', { directory, authPath: join(directory, 'auth.json'), plugins: [
      { spec: 'fixture', target: plugin, options: { id: 'fixture', supported: true } },
      { spec: 'no-status', target: plugin, options: { id: 'no-status', supported: false } },
      { spec: 'late-rejection', target: plugin, options: { id: 'late-rejection', supported: false, late: 'rejection' } },
      { spec: 'late-throw', target: plugin, options: { id: 'late-throw', supported: false, late: 'throw' } },
    ] })
    expect(initialized.plugins.every(p => !p.error)).toBe(true)
    // Both load, the host answers on, and each failure is logged under its plugin's name.
    expect((await rpc('providers', {})).map(p => p.id)).toEqual(['fixture', 'no-status', 'late-rejection', 'late-throw'])
    await Bun.sleep(100)
    const unawaited = events.filter(e => e.event === 'log' && e.level === 'error' && e.message.includes('late from the fixture'))
      .map(e => e.message.split('\n')[0]).sort()
    // Bun 1.4.5 reports a rejection once the load's own context is gone, so it is the host's;
    // a throw inside the load's callback keeps the plugin's name.
    expect(unawaited).toEqual([
      'late-throw: uncaughtException: Error: late from the fixture',
      'plugin host: unhandledRejection: Error: late from the fixture'])
    expect((await rpc('providers', {})).length).toBe(4)
    const fixtures = [{ uid: 'slow' }, { uid: 'fast' }, { uid: 'throws' },
      { uid: 'missing', result: {} }, { uid: 'failed', result: { outcome: 'failed', message: 'private-secret-not-a-message' } },
      { uid: 'done', result: { outcome: 'done', credit: 12.5, scope: 'official-cycle', until: '2026-11-09T00:00:00Z' } },
      { uid: 'zero', claim: { outcome: 'claimed', credit: 0 } },
      { uid: 'decimal', claim: { outcome: 'claimed', credit: 12.5 } },
      { uid: 'negative', claim: { outcome: 'claimed', credit: -1 } },
      { uid: 'text-credit', claim: { outcome: 'claimed', credit: '12.5' } },
      { uid: 'missing-failed', claim: { outcome: 'failed' } },
      { uid: 'no-dispatch', claim: { outcome: 'inactive', scope: 'cycle-a', dispatched: false } },
      { uid: 'uncertain', claim: { outcome: 'failed', scope: 'cycle-a', dispatched: false } },
      { uid: 'invalid-outcome', claim: { outcome: 'unexpected' } },
      { uid: 'long-message', claim: { outcome: 'failed', message: 'x'.repeat(400) } },
      { uid: 'sign-in', claim: { outcome: 'failed', signIn: 'expired', message: 'sign in again' } },
      { uid: 'throws-sign-in', throw: 'kept' },
    ]
    for (const a of fixtures) await rpc('import', { provider: 'fixture', key: `fixture#${a.uid}`, auth: { type: 'oauth', access: 'fake', refresh: '', expires: 0, ...a } })
    await rpc('import', { provider: 'no-status', key: 'no-status#a', auth: { type: 'oauth', uid: 'a', access: 'fake', refresh: '', expires: 0 } })
    const providers = await rpc('providers', {})
    expect(providers.find(p => p.id === 'fixture').checkinStatus).toBe(true)
    expect(providers.find(p => p.id === 'no-status').checkinStatus).toBe(false)
    const results = await Promise.all(fixtures.map(a => rpc('checkinStatus', { provider: 'fixture', account: `fixture#${a.uid}` })))
    expect(results[0].scope).toBe('slow')
    expect(results[1].scope).toBe('fast')
    for (const result of results.slice(2, 5)) {
      expect(result.outcome).toBe('unknown')
      expect(JSON.stringify(result)).not.toContain('private-secret')
      expect(result.credit).toBeUndefined()
    }
    expect(results[5]).toMatchObject({ outcome: 'done', credit: 12.5, scope: 'official-cycle', until: '2026-11-09T00:00:00.000Z' })
    expect(await rpc('checkinStatus', { provider: 'no-status', account: 'no-status#a' })).toMatchObject({ outcome: 'unknown' })
    expect(await readFile(join(directory, 'claims'), 'utf8').catch(() => '')).toBe('')
    const claimed = await rpc('checkin', {provider: 'fixture', account: 'fixture#slow', expectedScope: 'official-bound-cycle'})
    expect(claimed).toMatchObject({outcome: 'claimed', scope: 'official-bound-cycle'})
    expect(claimed.credit).toBeUndefined()
    expect(JSON.parse(await readFile(join(directory, 'claims'), 'utf8'))).toEqual({expectedScope: 'official-bound-cycle'})
    for (const uid of ['zero', 'decimal', 'negative', 'text-credit', 'missing-failed', 'invalid-outcome']) {
      const receipt = await rpc('checkin', {provider: 'fixture', account: `fixture#${uid}`})
      expect(receipt.credit).toBe(uid === 'zero' ? 0 : uid === 'decimal' ? 12.5 : undefined)
    }
    for (const [uid, expectedScope, dispatched] of [
      ['no-dispatch', 'cycle-a', false], ['no-dispatch', 'cycle-b'], ['no-dispatch'], ['uncertain', 'cycle-a'],
    ]) {
      const receipt = await rpc('checkin', {provider: 'fixture', account: `fixture#${uid}`, expectedScope})
      expect(receipt.dispatched).toBe(dispatched)
    }
    // A check-in's message is held to 300 characters, and what it means for
    // the sign-in is told as a signIn event, also when the hook throws.
    expect((await rpc('checkin', {provider: 'fixture', account: 'fixture#long-message'})).message).toHaveLength(300)
    expect((await rpc('checkin', {provider: 'fixture', account: 'fixture#sign-in'})).message).toBe('sign in again')
    // The refusal is caught by hand: with Bun 1.4.5 on Windows, awaiting
    // expect(promise).rejects on this request loses the reply that settles it
    // (oven-sh/bun#45473), and the case waits until it times out.
    const refusal = await rpc('checkin', {provider: 'fixture', account: 'fixture#throws-sign-in'}).then(() => null, error => error)
    expect(refusal).toBeInstanceOf(Error)
    expect(refusal.message).toBe('sign in again')
    expect(events.filter(e => e.event === 'signIn')).toEqual([
      {event: 'signIn', provider: 'fixture', account: 'fixture#sign-in', said: 'expired'},
      {event: 'signIn', provider: 'fixture', account: 'fixture#throws-sign-in', said: 'kept'},
    ])
    child.kill(); await child.exited; await errors
  } finally {
    child?.kill(); if (child) await child.exited
    await pump
    for (const waiting of pending.values()) clearTimeout(waiting.timer)
    await rm(directory, { recursive: true, force: true })
  }
})
