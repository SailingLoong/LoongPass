// WorkBuddy 0.2.72: a sign-in WorkBuddy said is gone (code 12153, "refresh token revoked" on a
// 401, or invalid_grant) is held signed out. Its requests are answered without being sent, its
// usage card and its assisted check-in (辅助签到) say so, and a restart keeps the mark through the
// state file LoongPass names. A network error, a 429 or a 5xx on a renewal marks nothing.
import { afterAll, afterEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const plugin = pathToFileURL(resolve('runtime/vendor/plugins/workbuddy/index.mjs')).href
const { WorkBuddyAuthPlugin, _internal } = await import(plugin)
const realFetch = globalThis.fetch
// The host waits between its reads of the store before it takes a sign-in as gone; the suite's
// waits are short, and go back to what they were when this file is done.
const settle = [..._internal.settleMs]
_internal.settleMs.splice(0, Infinity, 1, 1, 1)
afterAll(() => _internal.settleMs.splice(0, Infinity, ...settle))

const CHAT = 'https://copilot.tencent.com/v2/chat/completions'
const REFRESH = '/v2/plugin/auth/token/refresh'
const STREAM = 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'
const PAGE = '<html><head><title>401 Authorization Required</title></head></html>'
// the 12153 of plugins#2156, word for word
const REVOKED = 'refresh token failed:idsvc token: invalid_grant: refresh token revoked (http 401)'
const revoked = () => new Response(JSON.stringify({ code: 12153, msg: REVOKED }), { status: 401 })
const refusedToken = () => new Response(PAGE, { status: 401, headers: {
  'content-type': 'text/html', 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"',
} })
const ok = data => Response.json({ code: 0, msg: 'OK', data })
const later = () => Date.now() + 340 * 86_400_000

// The reads the host makes come back here. A token in `good` is served; every other one is
// refused by WorkBuddy's front door, as a revoked sign-in's is.
function serve({ good = [], refresh = revoked } = {}) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url instanceof Request ? url.url : url))
    const token = (new Headers(init?.headers).get('authorization') ?? '').replace(/^Bearer /, '')
    calls.push({ path: u.pathname, token })
    if (u.pathname === REFRESH) return refresh()
    if (u.pathname === '/v3/config') return ok({ models: [] })
    if (u.pathname.includes('/billing/meter/'))
      return good.includes(token) ? ok({ IsPaidUser: false, Packages: [] }) : refusedToken()
    return good.includes(token)
      ? new Response(STREAM, { headers: { 'content-type': 'text/event-stream' } }) : refusedToken()
  }
  return calls
}
const sent = (calls, path) => calls.filter(c => c.path === path)
const signedIn = (over = {}) => ({ type: 'oauth', access: 'old', refresh: 'r1', expires: later(), refreshExpiresAt: later(), uid: 'u1', ...over })

async function ask(auth, sets = []) {
  const hooks = await WorkBuddyAuthPlugin({ client: { auth: { set: async x => sets.push(x) } } })
  const opts = await hooks.auth.loader(async () => auth)
  return opts.fetch(CHAT, { method: 'POST', body: JSON.stringify({
    model: 'deepseek-v4.1-flash', stream: true, messages: [{ role: 'user', content: 'Say ok.' }],
  }) })
}
const said = async res => (await res.json()).error.message
// the time an unsent answer names, "first at 2026-12-15 19:41:28 +08:00", read back to ms
const firstAt = message => {
  const m = /first at (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d:\d\d)/.exec(message)
  return m ? Date.parse(`${m[1]}T${m[2]}${m[3]}`) : NaN
}

afterEach(() => {
  globalThis.fetch = realFetch
  for (const map of ['renewing', 'renewed', 'refusedRefresh', 'aheadHeld']) _internal[map].clear()
})

test('a sign-in WorkBuddy said is gone is answered signed out, unsent, on every later request', async () => {
  {
    const calls = serve({ refresh: revoked })
    const sets = []
    const before = Date.now()
    const first = await ask(signedIn(), sets)
    const after = Date.now()
    // The first request is sent, its refusal costs one renewal, and WorkBuddy's words are the answer's.
    expect(first.status).toBe(401)
    expect(first.headers.get('X-Magpie-Sign-In')).toBe('expired')
    const words = await said(first)
    expect(words).toContain(`it refused the refresh token too (${REVOKED})`)
    expect(words).not.toContain('not sent to WorkBuddy')
    expect(sent(calls, '/v2/chat/completions')).toHaveLength(1)
    expect(sent(calls, REFRESH)).toHaveLength(1)
    // One after another and four at once: none is sent or renewed again, and each says when
    // WorkBuddy first refused it, so it reads apart from a new refusal.
    const again = [await ask(signedIn()), ...(await Promise.all([1, 2, 3, 4].map(() => ask(signedIn()))))]
    for (const res of again) {
      expect(res.status).toBe(401)
      expect(res.headers.get('X-Magpie-Sign-In')).toBe('expired')
      const message = await said(res)
      expect(message).not.toBe(words)
      expect(message).toContain(`(${REVOKED}), first at `)
      expect(message).toContain('; not sent to WorkBuddy: this account is held signed out until it is signed in again.')
      expect(firstAt(message)).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000)
      expect(firstAt(message)).toBeLessThanOrEqual(after)
    }
    expect(sent(calls, '/v2/chat/completions')).toHaveLength(1)
    expect(sent(calls, REFRESH)).toHaveLength(1)
    expect(sets).toEqual([])
  }
})

test('a refresh token refused ahead of a request holds the account before any chat is sent on it', async () => {
  {
    // A token minted two days ago to live 30: its renewal is asked ahead of a request.
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
    const iat = Math.floor(Date.now() / 1000) - 2 * 86_400
    const jwt = `${b64({ alg: 'none' })}.${b64({ iat, exp: iat + 30 * 86_400 })}.x`
    const aged = signedIn({ access: jwt, expires: (iat + 30 * 86_400) * 1000 })
    if (!_internal.ahead(aged)) throw Error('the fixture is not renewed ahead')
    const calls = serve({ good: [jwt], refresh: revoked })
    const first = await ask(aged)
    // The sign-in is gone though its access token had time left: one renewal, no chat.
    expect(first.status).toBe(401)
    expect(first.headers.get('X-Magpie-Sign-In')).toBe('expired')
    expect(await said(first)).toContain(`it refused the refresh token too (${REVOKED})`)
    expect(sent(calls, REFRESH)).toHaveLength(1)
    expect(sent(calls, '/v2/chat/completions')).toHaveLength(0)
    // No wait asks the dead token again: the next request is answered unsent.
    expect((await ask(aged)).status).toBe(401)
    expect(sent(calls, REFRESH)).toHaveLength(1)
    expect(sent(calls, '/v2/chat/completions')).toHaveLength(0)
  }
})

test('a held account\'s usage card and assisted check-in say so without a request', async () => {
  const calls = serve({ refresh: revoked })
  const hooks = await WorkBuddyAuthPlugin({ client: { auth: { set: async () => {} } } })
  const auth = signedIn()
  const getAuth = async () => auth
  await ask(auth)
  const before = calls.length
  const usage = await hooks.auth.usage(getAuth)
  expect(usage.error).toContain(REVOKED)
  expect(usage.signIn).toBe('expired')
  // Assisted check-in (辅助签到) and its read-only status: no day to claim for a held sign-in.
  for (const hook of ['checkin', 'checkinStatus']) {
    const out = await hooks.auth[hook](getAuth)
    expect(out.outcome).toBe('ineligible')
    expect(out.message).toContain(REVOKED)
    expect(out.credit).toBeUndefined()
  }
  expect(calls).toHaveLength(before)
  expect(calls.some(c => c.path.includes('/billing/meter/'))).toBe(false)
})

test('a renewal that fails without WorkBuddy saying the sign-in is gone marks nothing', async () => {
  const base = Date.now(), day = 86_400_000
  // A token minted to live 28 days and 26 days old: its renewal is asked ahead of a request.
  const access = ['e30', Buffer.from(JSON.stringify({
    iat: Math.floor((base - 26 * day) / 1000), exp: Math.floor((base + 2 * day) / 1000), tag: 'live',
  })).toString('base64url'), 'fixture'].join('.')
  const mine = { type: 'oauth', uid: 'u1', domain: 'www.workbuddy.cn', access, refresh: 'r1', expires: base + 2 * day, tokenObtainedAt: base - 26 * day }
  const client = { auth: { lock: async (_o, fn) => fn(structuredClone(mine)) }, app: { log: async () => {} } }
  try {
    for (const reply of [() => new Response('', { status: 503 }), () => new Response('', { status: 429 }), () => { throw Error('socket hang up') }]) {
      serve({ refresh: reply })
      const out = await _internal.fresh(_internal.SITES.workbuddy, client, structuredClone(mine))
      // The live access token is gone on with, and the sign-in is not held.
      expect(out).toMatchObject({ uid: 'u1', access, refresh: 'r1' })
      expect(_internal.refusedRefresh.size).toBe(0)
    }
  } finally {
    _internal.refusedRefresh.clear()
    for (const token of ['r1']) {
      _internal.renewed.delete('workbuddy\n' + token)
      _internal.aheadHeld.delete('workbuddy\n' + token)
    }
  }
})

test('the account signed in again is sent as any other', async () => {
  {
    serve({ refresh: revoked })
    expect((await ask(signedIn())).status).toBe(401)
    const calls = serve({ good: ['fresh'], refresh: revoked })
    const res = await ask(signedIn({ access: 'fresh', refresh: 'r9' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Magpie-Sign-In')).toBe('kept')
    expect(sent(calls, '/v2/chat/completions')).toHaveLength(1)
    expect(sent(calls, REFRESH)).toHaveLength(0)
  }
})

test('the mark kept in the state file holds digests only, and leaves when the account is signed in again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-refused-'))
  const home = join(root, 'home'), state = join(root, 'private', 'workbuddy-state.json')
  try {
    // Run as the host runs the plugin: without NODE_ENV=test, so the file is kept.
    const child = spawnSync(process.execPath, ['-e', `
      import { readFileSync, writeFileSync } from 'node:fs'
      const { _internal } = await import(${JSON.stringify(plugin)})
      const site = _internal.SITES.workbuddy
      const a = { type: 'oauth', uid: 'uid-7421', domain: 'www.workbuddy.cn', access: 'access-word-9f31', refresh: 'refresh-word-57ac' }
      const reason = ${JSON.stringify(REVOKED)}
      _internal.keepInvalid(site, a, reason, 1790000000000)
      const kept = readFileSync(${JSON.stringify(state)}, 'utf8')
      const key = _internal.invalidKey(a)
      // the store read again finds the mark of these tokens, and none of a sign-in saved since
      const marked = _internal.invalidAt(site, structuredClone(a))
      const other = _internal.invalidAt(site, { ...a, refresh: 'refresh-word-c81d' })
      _internal.dropInvalid(site, key)
      writeFileSync('seen.json', JSON.stringify({ kept, key, marked, other, after: readFileSync(${JSON.stringify(state)}, 'utf8') }))
      process.exit(0)
    `], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, NODE_ENV: 'production', HOME: home, USERPROFILE: home, OPENCODE_WORKBUDDY_STATE: state },
    })
    expect(child.status, child.stderr).toBe(0)
    const seen = JSON.parse(await readFile(join(root, 'seen.json'), 'utf8'))
    expect(seen.key).toMatch(/^[0-9a-f]{64}$/)
    const kept = JSON.parse(seen.kept).sites.workbuddy.invalid
    expect(Object.keys(kept)).toEqual([seen.key])
    expect(kept[seen.key]).toEqual({ at: 1790000000000, reason: REVOKED, tokens: expect.stringMatching(/^[0-9a-f]{64}$/) })
    // The account, its tokens and the site's name are in the file only as the two digests.
    for (const word of ['access-word-9f31', 'refresh-word-57ac', 'uid-7421', 'www.workbuddy.cn']) expect(seen.kept).not.toContain(word)
    expect(seen.marked).toEqual({ at: 1790000000000, reason: REVOKED })
    expect(seen.other).toBeUndefined()
    expect(JSON.parse(seen.after).sites.workbuddy.invalid).toEqual({})
    if (process.platform !== 'win32') expect((await stat(state)).mode & 0o777).toBe(0o600)
    // A later run holds the account from the file alone: nothing is sent or renewed until it is
    // signed in again, and a sign-in with other tokens is not the one marked.
    const again = spawnSync(process.execPath, ['-e', `
      import { readFileSync, writeFileSync } from 'node:fs'
      const module = await import(${JSON.stringify(plugin)})
      const site = module._internal.SITES.workbuddy
      const a = { type: 'oauth', uid: 'uid-7421', domain: 'www.workbuddy.cn', access: 'access-word-9f31', refresh: 'refresh-word-57ac' }
      module._internal.keepInvalid(site, a, ${JSON.stringify(REVOKED)}, 1790000000000)
      const hooks = await module.WorkBuddyAuthPlugin({ client: { auth: { set: async () => {} } } })
      const calls = []
      globalThis.fetch = async (url, init) => { calls.push(new URL(String(url)).pathname); throw Error('nothing may be sent') }
      const opts = await hooks.auth.loader(async () => a)
      const chat = await opts.fetch(${JSON.stringify(CHAT)}, { method: 'POST', body: '{}' })
      const usage = await hooks.auth.usage(async () => a)
      const checkin = await hooks.auth.checkin(async () => a)
      writeFileSync('again.json', JSON.stringify({ marked: module._internal.invalidAt(site, a), status: chat.status,
        signIn: chat.headers.get('X-Magpie-Sign-In'), said: (await chat.json()).error.message, usage, checkin, calls,
        fresh: module._internal.invalidAt(site, { ...a, access: 'another-access', refresh: 'another-refresh' }) }))
      process.exit(0)
    `], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, NODE_ENV: 'production', HOME: home, USERPROFILE: home, OPENCODE_WORKBUDDY_STATE: state },
    })
    expect(again.status, again.stderr).toBe(0)
    const later = JSON.parse(await readFile(join(root, 'again.json'), 'utf8'))
    expect(later.marked).toEqual({ at: 1790000000000, reason: REVOKED })
    expect(later.fresh).toBeUndefined()
    expect([later.status, later.signIn]).toEqual([401, 'expired'])
    expect(later.said).toContain(REVOKED)
    expect(later.said).toContain('not sent to WorkBuddy')
    expect(later.usage).toMatchObject({ signIn: 'expired' })
    expect(later.checkin.outcome).toBe('ineligible')
    expect(later.calls).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
