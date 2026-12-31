import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const runtime = resolve('runtime')
const now = Date.UTC(2026, 10, 20)
const day = 86_400_000
const accessAt = time => ['e30', Buffer.from(JSON.stringify({ iat: time / 1000 })).toString('base64url'), 'fixture'].join('.')
// A token minted to live 28 days and 26 days old: renewed before a request (ahead).
const longJwt = (at, tag) => ['e30', Buffer.from(JSON.stringify({
  iat: Math.floor((at - 26 * day) / 1000), exp: Math.floor((at + 2 * day) / 1000), tag,
})).toString('base64url'), 'fixture'].join('.')

test('WorkBuddy CN preserves idle browser grants through the native renewal owner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-renewal-'))
  const authPath = join(directory, 'plugin-auth.json')
  const preload = join(directory, 'fixture.mjs')
  const stale = accessAt(now - 8 * day)
  const grants = {
    stale: { access: stale },
    opaque: { access: 'opaque', tokenObtainedAt: now - 7 * day },
    fresh: { access: accessAt(now - 6 * day) },
    soon: { access: accessAt(now - day), expires: now + 60_000 },
    desktop: { source: 'desktop', access: stale },
    noRefresh: { access: stale, refresh: '' },
    expiredRefresh: { access: stale, refreshExpiresAt: now - 1 },
    future: { access: accessAt(now + 2 * day) },
    malformed: { access: 'opaque' },
    key: { type: 'api', key: 'synthetic' },
  }
  const records = Object.fromEntries(Object.entries(grants).map(([id, grant]) => [
    'workbuddy#' + id,
    { type: 'oauth', uid: id, refresh: id, expires: now + 20 * day, ...grant },
  ]))
  await writeFile(authPath, JSON.stringify(records))
  // Both issuance and renewal are synthetic. A renewal deliberately returns
  // an access token whose iat still predates the latest successful exchange.
  // The first sign-in is a personal account's; the next a cloud-hosted
  // enterprise's, answered as WorkBuddy's client is (0.2.99).
  await writeFile(preload, `
    import { appendFileSync } from 'node:fs'
    Date.now = () => ${now}
    let accounts = 0
    globalThis.fetch = async (input, init) => {
      const { pathname } = new URL(input)
      if (pathname === '/v2/plugin/login/account') {
        appendFileSync('domains', new Headers(init.headers).get('X-Domain') + '\\n')
        return Response.json({ code: 0, data: ++accounts === 1
          ? { uid: 'issued', type: 'personal' }
          : { uid: 'admin', nickname: 'admin', type: 'ultimate', enterpriseId: 'ent-1', enterpriseName: 'Acme' } })
      }
      const signIn = {
        '/v2/plugin/auth/state': { state: 'fixture', authUrl: 'https://fixture.invalid/authorize' },
        '/v2/plugin/auth/token': { accessToken: 'issued-opaque', refreshToken: 'issued-refresh', expiresAt: ${now + 30 * day} },
        '/v2/plugin/accounts': { accounts: [] },
      }
      if (Object.hasOwn(signIn, pathname)) return Response.json({ code: 0, data: signIn[pathname] })
      if (pathname !== '/v2/plugin/auth/token/refresh' || init.method !== 'POST')
        throw Error('Unexpected synthetic request: ' + pathname)
      const slot = new Headers(init.headers).get('X-Refresh-Token')
      appendFileSync('calls', slot + '\\n')
      return Response.json({ code: 0, data: {
        accessToken: ${JSON.stringify(stale)}, refreshToken: 'rotated-' + slot, expiresAt: ${now + 28 * day}
      } })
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
  const maintain = id => rpc('keepSignedIn', { provider: 'workbuddy', account: 'workbuddy#' + id })
  try {
    const initialized = await rpc('init', {
      authPath, directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }],
    })
    expect(initialized.plugins[0].error).toBeUndefined()
    for (const id of ['stale', 'opaque', 'soon']) {
      expect(await maintain(id), id).toMatchObject({ due: true, renewed: true })
      expect(await maintain(id), id).toMatchObject({ due: false, renewed: false })
    }
    for (const id of ['fresh', 'desktop', 'noRefresh', 'expiredRefresh', 'future', 'malformed', 'key']) {
      expect(await maintain(id), id).toMatchObject({ due: false, renewed: false })
    }
    expect((await readFile(join(directory, 'calls'), 'utf8')).trim().split('\n')).toEqual(['stale', 'opaque', 'soon'])
    const started = await rpc('authorize', { provider: 'workbuddy', method: 0 })
    const issued = await rpc('callback', { session: started.session })
    expect(issued.ok).toBe(true)
    const saved = JSON.parse(await readFile(authPath, 'utf8'))
    expect(saved[issued.account]).toMatchObject({ access: 'issued-opaque', tokenObtainedAt: now, expires: now + 30 * day })
    expect(saved['workbuddy#opaque']).toMatchObject({ tokenObtainedAt: now, expires: now + 28 * day })
    expect(saved['workbuddy#desktop']).toEqual(records['workbuddy#desktop'])
    // a cloud-hosted enterprise signs in by the method of its own, asked for its address: the
    // record keeps that address and the enterprise, with the grant's time as a personal one's does
    const enterprise = await rpc('authorize', { provider: 'workbuddy', method: 3, inputs: { domain: 'acme.sso.copilot.tencent.com' } })
    const joined = await rpc('callback', { session: enterprise.session })
    expect(joined.ok).toBe(true)
    const all = JSON.parse(await readFile(authPath, 'utf8'))
    expect(all[joined.account]).toMatchObject({ type: 'oauth', access: 'issued-opaque', tokenObtainedAt: now, expires: now + 30 * day,
      domain: 'acme.sso.copilot.tencent.com', enterpriseId: 'ent-1', uid: 'admin' })
    expect(joined.account.startsWith('workbuddy#') && joined.account !== issued.account).toBe(true)
    // the enterprise's account was asked for at the enterprise's own address, the personal one
    // where it always is
    const asked = (await readFile(join(directory, 'domains'), 'utf8')).trim().split('\n')
    expect([asked.length, asked[1], asked[0] !== asked[1]]).toEqual([2, 'acme.sso.copilot.tencent.com', true])
    // its grant is scheduled as a personal one's: nothing due on the day it was made
    expect(await rpc('keepSignedIn', { provider: 'workbuddy', account: joined.account })).toMatchObject({ due: false, renewed: false })
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await exited
    clearTimeout(timer)
    await rm(directory, { recursive: true, force: true })
  }
})

test('WorkBuddy in-request renewal adopts same-account lock rotations, rejects slot replacements, and warns when keeping a live token', async () => {
  const { WorkBuddyAuthPlugin } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const realFetch = globalThis.fetch
  const base = Date.now()
  const baseGrant = (suffix) => ({
    type: 'oauth',
    uid: 'uid-' + suffix,
    domain: 'www.workbuddy.cn',
    access: longJwt(base, suffix),
    refresh: 'old-refresh-' + suffix,
    expires: base + 2 * day,
    tokenObtainedAt: base,
  })
  try {
    // 1. Same-account peer rotation observed under client.auth.lock avoids spending the old refresh token.
    let calls = []
    let sets = 0
    globalThis.fetch = async (input, init = {}) => {
      const { pathname } = new URL(String(input))
      calls.push({ pathname, auth: new Headers(init.headers).get('authorization') })
      if (pathname === '/v2/plugin/auth/token/refresh') throw Error('Refresh must not be spent after peer rotation')
      if (pathname.startsWith('/billing/meter/')) return Response.json({ code: 0, data: {} })
      throw Error('Unexpected path: ' + pathname)
    }
    const grant = baseGrant('peer')
    const peer = { ...grant, access: 'peer-access', refresh: 'peer-refresh', expires: base + 28 * day }
    const lockedHooks = await WorkBuddyAuthPlugin({
      client: {
        auth: {
          set: async () => { sets++ },
          lock: async (_opts, fn) => fn(peer),
        },
      },
    })
    await lockedHooks.auth.usage(async () => structuredClone(grant))
    expect(sets).toBe(0)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every(c => c.auth === 'Bearer peer-access')).toBe(true)

    // 2. Replacement account (different UID, different domain, or desktop) in the same slot is rejected under auth.lock.
    for (const replacement of [
      { ...baseGrant('rep-uid'), uid: 'other-uid', access: 'other-access', refresh: 'other-refresh' },
      { ...baseGrant('rep-dom'), domain: 'www.codebuddy.cn', access: 'other-access', refresh: 'other-refresh' },
      { ...baseGrant('rep-desk'), source: 'desktop', access: 'other-access', refresh: '' },
    ]) {
      calls = []
      sets = 0
      const slotGrant = baseGrant(replacement.source === 'desktop' ? 'rep-desk' : replacement.uid === 'other-uid' ? 'rep-uid' : 'rep-dom')
      const replacedHooks = await WorkBuddyAuthPlugin({
        client: {
          auth: {
            set: async () => { sets++ },
            lock: async (_opts, fn) => fn(replacement),
          },
        },
      })
      const result = await replacedHooks.auth.usage(async () => structuredClone(slotGrant))
      expect(result.error).toContain('account changed')
      expect(sets).toBe(0)
      expect(calls).toEqual([])
    }
  } finally {
    globalThis.fetch = realFetch
  }

  // 3. Through native host.js: a failed ahead renewal logs a warning without leaking tokens and keeps the live access token.
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-warn-'))
  const authPath = join(directory, 'plugin-auth.json')
  const preload = join(directory, 'fixture.mjs')
  const warnAccess = longJwt(base, 'live-warn-access')
  await writeFile(authPath, JSON.stringify({
    'workbuddy#warn': {
      type: 'oauth',
      uid: 'uid-warn',
      domain: 'www.workbuddy.cn',
      access: warnAccess,
      refresh: 'live-warn-refresh',
      expires: base + 2 * day,
      tokenObtainedAt: base,
    },
  }))
  await writeFile(preload, `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async (input, init = {}) => {
      const { pathname } = new URL(String(input))
      appendFileSync('calls.jsonl', JSON.stringify({ pathname, auth: new Headers(init.headers).get('authorization') }) + '\\n')
      if (pathname === '/v2/plugin/auth/token/refresh') {
        return new Response(JSON.stringify({ code: 503, message: 'service unavailable' }), { status: 503 })
      }
      if (pathname.startsWith('/billing/meter/')) return Response.json({ code: 0, data: {} })
      throw Error('Unexpected path: ' + pathname)
    }
  `)
  const child = spawn(process.execPath, ['--preload', preload, join(runtime, 'vendor/magpie/host.js')], {
    cwd: directory, env: { ...process.env, HOME: directory, USERPROFILE: directory }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  const events = []
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let sequence = 0
  async function rpc(method, params) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    for (;;) {
      const line = await output.next()
      if (line.done) throw Error('Native host exited before its reply')
      const reply = JSON.parse(line.value)
      if (reply.id !== id) {
        events.push(reply)
        continue
      }
      if (reply.error) throw Error(reply.error.message)
      return reply.result
    }
  }
  try {
    const initialized = await rpc('init', {
      authPath, directory, plugins: [{ spec: 'workbuddy', target: join(runtime, 'vendor/plugins/workbuddy/index.mjs') }],
    })
    expect(initialized.plugins[0].error).toBeUndefined()
    const usage = await rpc('usage', { provider: 'workbuddy', account: 'workbuddy#warn' })
    expect(usage.error).toBe('')
    const seenCalls = (await readFile(join(directory, 'calls.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(seenCalls.some(c => c.pathname === '/v2/plugin/auth/token/refresh')).toBe(true)
    expect(seenCalls.filter(c => c.pathname.startsWith('/billing/meter/')).every(c => c.auth === 'Bearer ' + warnAccess)).toBe(true)
    const warnings = events.filter(e => e.event === 'log' && e.level === 'warn')
    expect(warnings.some(w => w.message.includes('ahead of its end failed') && w.message.includes('current access token is kept'))).toBe(true)
    for (const w of warnings) {
      expect(w.message).not.toContain(warnAccess)
      expect(w.message).not.toContain('live-warn-refresh')
    }
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await exited
    clearTimeout(timer)
    await rm(directory, { recursive: true, force: true })
  }
}, 20_000)

test('WorkBuddy renews nothing when the renewal lock fails before it is held, and goes on with the current access token', async () => {
  // Upstream 0.2.81: a lock that fails before its function runs (magpie couldn't read the sign-in as
  // saved now) is thrown on, not run without the lock, which spent a refresh token another host had
  // just spent and saved (plugins#2156). The renewal counts as failed: the access token goes on.
  const { WorkBuddyAuthPlugin, _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const realFetch = globalThis.fetch
  const base = Date.now()
  const unreadable = "plugin-auth.json can't be read (it doesn't parse); not renewed now, so no refresh token is spent twice"
  const grant = {
    type: 'oauth', uid: 'uid-unread', domain: 'www.workbuddy.cn', access: longJwt(base, 'unread'),
    refresh: 'unread-refresh', expires: base + 2 * day, tokenObtainedAt: base,
  }
  const calls = [], logs = []
  let sets = 0
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    calls.push({ pathname, auth: new Headers(init.headers).get('authorization') })
    if (pathname === '/v2/plugin/auth/token/refresh') {
      return Response.json({ code: 0, data: { accessToken: longJwt(base, 'spent'), refreshToken: 'spent-refresh', expiresAt: base + 28 * day } })
    }
    if (pathname.startsWith('/billing/meter/')) return Response.json({ code: 0, data: {} })
    throw Error('Unexpected path: ' + pathname)
  }
  try {
    const hooks = await WorkBuddyAuthPlugin({
      client: {
        auth: {
          set: async () => { sets++ },
          lock: async () => { throw Error(unreadable) },
        },
        app: { log: async ({ body }) => { logs.push(body) } },
      },
    })
    const result = await hooks.auth.usage(async () => structuredClone(grant))
    expect(result.error ?? '').toBe('')
    expect(sets).toBe(0)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.some(c => c.pathname === '/v2/plugin/auth/token/refresh')).toBe(false)
    expect(calls.every(c => c.auth === 'Bearer ' + grant.access)).toBe(true)
    // Since 0.2.86 the line also says which sign-in it is about, as the first 8 hex of its key's
    // digest and its access token's age (issued 26 days before, to live 28): no account and no token.
    const message = `renewing the WorkBuddy sign-in ahead of its end failed: ${unreadable}; its current access token is kept, and renewal is tried again after a wait (sign-in ${_internal.invalidKey(grant).slice(0, 8)}, its access token issued 624.0 h ago)`
    expect(logs).toEqual([{ service: 'workbuddy', level: 'warn', message }])
    expect(_internal.invalidKey(grant)).toMatch(/^[0-9a-f]{64}$/)
    for (const word of [grant.access, grant.refresh, grant.uid]) expect(message).not.toContain(word)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('WorkBuddy keeps renewing an account whose unsaved renewal moved its domain', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const base = Date.now()
  const stored = {
    type: 'oauth', uid: 'uid-moved', domain: 'www.workbuddy.cn', access: longJwt(base, 'moved'),
    refresh: 'moved-refresh-1', expires: base + 2 * day, tokenObtainedAt: base - 26 * day,
  }
  const spent = []
  // Each renewal names another domain than the one stored, and none of them can be saved.
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    spent.push(new Headers(init.headers).get('x-refresh-token'))
    return Response.json({ code: 0, data: {
      accessToken: stored.access, refreshToken: 'moved-refresh-' + (spent.length + 1), domain: 'moved.example.test', expiresAt: base + 2 * day,
    } })
  }
  const client = {
    auth: { set: async () => { throw Error('synthetic refused save') }, lock: async (_opts, fn) => fn(structuredClone(stored)) },
    app: { log: async () => {} },
  }
  try {
    // Both calls read the stored sign-in, which still holds the first refresh token.
    const first = await _internal.fresh(site, client, structuredClone(stored))
    expect(spent).toEqual(['moved-refresh-1'])
    expect(first).toMatchObject({ uid: 'uid-moved', domain: 'moved.example.test', refresh: 'moved-refresh-2' })
    const second = await _internal.fresh(site, client, structuredClone(stored))
    expect(spent).toEqual(['moved-refresh-1', 'moved-refresh-2'])
    expect(second).toMatchObject({ uid: 'uid-moved', domain: 'moved.example.test', refresh: 'moved-refresh-3' })
    expect(_internal.unsavedSignIns.has('workbuddy\nmoved-refresh-1')).toBe(true)
  } finally {
    globalThis.fetch = realFetch
    for (const token of ['moved-refresh-1', 'moved-refresh-2']) {
      _internal.unsavedSignIns.delete('workbuddy\n' + token)
      _internal.renewed.delete('workbuddy\n' + token)
      _internal.aheadHeld.delete('workbuddy\n' + token)
    }
  }
})

test('WorkBuddy spends a refused refresh token once and leaves a slot replaced afterwards alone', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const base = Date.now()
  const mine = {
    type: 'oauth', uid: 'uid-revoked', domain: 'www.workbuddy.cn', access: longJwt(base, 'revoked'),
    refresh: 'revoked-refresh', expires: base + 2 * day, tokenObtainedAt: base - 26 * day,
  }
  const other = { ...mine, uid: 'uid-other', access: 'other-access', refresh: 'other-refresh' }
  let stored = mine
  const getAuth = async () => structuredClone(stored)
  const spent = []
  let saves = 0, locks = 0
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    spent.push(new Headers(init.headers).get('x-refresh-token'))
    // the 12153 of plugins#2156: WorkBuddy revoked this refresh token
    return new Response(JSON.stringify({ code: 12153, msg: 'refresh token failed:idsvc token: invalid_grant: refresh token revoked (http 401)' }), { status: 401 })
  }
  const save = async () => { saves++ }
  const client = {
    auth: { set: save, lock: async (_opts, fn) => { locks++; return fn(structuredClone(stored)) } },
    app: { log: async () => {} },
  }
  try {
    // The renewal ahead of a request spends the token once. WorkBuddy's word
    // that the sign-in is gone (plugin 0.2.72) holds the account signed out at
    // once: its still-valid access token is not gone on with.
    const first = _internal.fresh(site, client, structuredClone(mine), getAuth)
    await expect(first).rejects.toMatchObject({ signIn: 'expired', known: true })
    expect(locks).toBe(1)
    expect(_internal.refusedRefresh.get('workbuddy\nrevoked-refresh')).toMatchObject({ access: mine.access })
    // Held, the account is neither asked to renew again nor taken into the lock.
    const held = _internal.fresh(site, client, structuredClone(mine), getAuth)
    await expect(held).rejects.toMatchObject({ signIn: 'expired', known: true })
    expect(locks).toBe(1)
    // The slot now holds another account: its tokens are neither taken nor saved over.
    stored = other
    const replaced = _internal.fresh(site, client, structuredClone(mine), getAuth)
    await expect(replaced).rejects.toThrow('WorkBuddy account changed; sign in again for this account')
    expect(locks).toBe(1)
    expect(spent).toEqual(['revoked-refresh'])
    expect(saves).toBe(0)
  } finally {
    globalThis.fetch = realFetch
    for (const token of ['revoked-refresh', 'other-refresh']) {
      _internal.refusedRefresh.delete('workbuddy\n' + token)
      _internal.renewed.delete('workbuddy\n' + token)
      _internal.renewing.delete('workbuddy\n' + token)
      _internal.aheadHeld.delete('workbuddy\n' + token)
    }
  }
})

// WorkBuddy 0.2.89: a refresh refused in 12153 without the words that the sign-in is gone keeps
// the access token and is asked again after a wait; it marks nothing. A slot replaced meanwhile is
// still reported as the account having changed once the wait is over: nothing is taken or saved.
test('WorkBuddy keeps an account whose renewal a passing 12153 refused, and still reports a slot replaced meanwhile', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const realNow = Date.now
  const base = Date.now()
  const passing = 'refresh token failed:503 Service Unavailable'
  const mine = {
    type: 'oauth', uid: 'uid-passing', domain: 'www.workbuddy.cn', access: longJwt(base, 'passing'),
    refresh: 'passing-refresh', expires: base + 2 * day, tokenObtainedAt: base - 26 * day,
  }
  const other = { ...mine, uid: 'uid-other', access: 'other-access', refresh: 'other-refresh' }
  let stored = mine
  const spent = [], logs = []
  let saves = 0, locks = 0
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    spent.push(new Headers(init.headers).get('x-refresh-token'))
    return Response.json({ code: 12153, msg: passing }, { status: 503 })
  }
  const client = {
    auth: {
      set: async () => { saves++ },
      lock: async (_opts, fn) => { locks++; return fn(structuredClone(stored)) },
    },
    app: { log: async ({ body }) => { logs.push(body) } },
  }
  try {
    // The renewal is refused once: the access token goes on, nothing is marked, and the log
    // says so, naming the sign-in by its digest and its token's age, and no token.
    const key = 'workbuddy\npassing-refresh'
    const message = `renewing the WorkBuddy sign-in ahead of its end failed: WorkBuddy: ${passing} (HTTP 503, code 12153); its current access token is kept, and renewal is tried again after a wait (sign-in ${_internal.invalidKey(mine).slice(0, 8)}, its access token issued 624.0 h ago)`
    expect(await _internal.fresh(site, client, structuredClone(mine))).toMatchObject({ access: mine.access, refresh: 'passing-refresh' })
    expect(spent).toEqual(['passing-refresh'])
    expect(logs).toEqual([{ service: 'workbuddy', level: 'warn', message }])
    expect(_internal.signInGone(_internal.unsure.get(key).e)).toBe(false)
    expect(_internal.refusedRefresh.size).toBe(0)
    // Within the wait nothing is asked: no lock is taken and no token spent, whoever holds the slot.
    stored = other
    const getAuth = async () => structuredClone(stored)
    expect(await _internal.fresh(site, client, structuredClone(mine), getAuth)).toMatchObject({ access: mine.access })
    expect([locks, spent.length, saves]).toEqual([1, 1, 0])
    // Past the wait, the slot holds another account: that is said before anything is taken or saved.
    Date.now = () => realNow() + 2 * 60_000
    await expect(_internal.fresh(site, client, structuredClone(mine), getAuth)).rejects.toThrow('WorkBuddy account changed; sign in again for this account')
    expect([locks, saves]).toEqual([2, 0])
    expect(spent).toEqual(['passing-refresh'])
  } finally {
    Date.now = realNow
    globalThis.fetch = realFetch
    for (const token of ['passing-refresh', 'other-refresh']) {
      for (const map of ['refusedRefresh', 'renewed', 'renewing', 'aheadHeld', 'unsure', 'failed']) _internal[map]?.delete('workbuddy\n' + token)
    }
  }
})

// WorkBuddy 0.2.86: a sign-in renewed before a request for its age alone (a day old, with weeks
// left) goes one at a time per site: another's use right after goes on with the token it has, and
// its next use five minutes on renews it. Before, a start with several such accounts renewed them
// all at once.
// WorkBuddy 0.2.104 (plugins#2156, #3100): a 401 that carries neither an invalid_token challenge nor a
// WorkBuddy code (an edge's HTML page, an empty answer) isn't WorkBuddy refusing the access token,
// and a single-use refresh token is never spent on one: a failed spend revokes the whole sign-in
// (12153). The usage read ends with the sign-in kept, and nothing is renewed or saved. A 401 that
// does carry invalid_token, or a WorkBuddy code, goes to the renewal as ever.
test('WorkBuddy spends no refresh token on a bare 401 of its usage read and keeps the sign-in; invalid_token and coded 401s still renew', async () => {
  const { WorkBuddyAuthPlugin } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const realFetch = globalThis.fetch
  const base = Date.now()
  // a sign-in minted now to live 28 days: renewed by no request ahead of its end
  const minted = ['e30', Buffer.from(JSON.stringify({ iat: Math.floor(base / 1000), exp: Math.floor((base + 28 * day) / 1000), tag: 'bare' })).toString('base64url'), 'fixture'].join('.')
  const grant = () => ({
    type: 'oauth', uid: 'uid-bare', domain: 'www.workbuddy.cn', access: minted, refresh: 'bare-refresh',
    expires: base + 28 * day, tokenObtainedAt: base,
  })
  const read = async reply => {
    const calls = []
    let saves = 0
    globalThis.fetch = async (input, init = {}) => {
      const { pathname } = new URL(String(input))
      calls.push([pathname, new Headers(init.headers).get('x-refresh-token')])
      if (pathname === '/v2/plugin/auth/token/refresh') return new Response(JSON.stringify({ code: 503, message: 'service unavailable' }), { status: 503 })
      if (pathname.startsWith('/billing/meter/')) return reply()
      throw Error('Unexpected path: ' + pathname)
    }
    const hooks = await WorkBuddyAuthPlugin({ client: { auth: { set: async () => { saves++ } } } })
    const result = await hooks.auth.usage(async () => structuredClone(grant()))
    return { calls, saves, result }
  }
  try {
    for (const bare of [
      () => new Response('<html>401 Unauthorized</html>', { status: 401, headers: { 'content-type': 'text/html' } }),
      () => new Response('', { status: 401 }),
    ]) {
      const { calls, saves, result } = await read(bare)
      expect(calls.map(c => c[0])).not.toContain('/v2/plugin/auth/token/refresh')
      expect(calls.every(c => c[1] === null)).toBe(true)
      expect(saves).toBe(0)
      expect([result.error, result.signIn]).toEqual([expect.stringContaining('a 401 without an invalid_token challenge; no refresh was spent on this read and the sign-in is kept'), 'kept'])
    }
    for (const refused of [
      () => new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } }),
      () => Response.json({ code: 4001, message: 'token refused' }, { status: 401 }),
    ]) {
      const { calls, saves } = await read(refused)
      // the refresh token was spent once on the renewal, as before
      expect(calls.filter(c => c[0] === '/v2/plugin/auth/token/refresh').map(c => c[1])).toEqual(['bare-refresh'])
      expect(saves).toBe(0)
    }
  } finally { globalThis.fetch = realFetch }
})

test('WorkBuddy renews day-old sign-ins one at a time, five minutes apart', async () => {
  const { _internal } = await import(join(runtime, 'vendor/plugins/workbuddy/index.mjs'))
  const site = _internal.SITES.workbuddy
  const realFetch = globalThis.fetch
  const realNow = Date.now
  const base = Date.now()
  // A token minted a day ago to live 28 days: old enough to be renewed, weeks from its end.
  const dayOld = (tag) => ['e30', Buffer.from(JSON.stringify({
    iat: Math.floor((base - day) / 1000), exp: Math.floor((base + 27 * day) / 1000), tag,
  })).toString('base64url'), 'fixture'].join('.')
  const account = (n) => ({ type: 'oauth', uid: `uid-${n}`, domain: 'www.workbuddy.cn', access: dayOld(n), refresh: `${n}-refresh`, expires: base + 27 * day, tokenObtainedAt: base - day })
  const first = account('first'), second = account('second')
  const spent = []
  globalThis.fetch = async (input, init = {}) => {
    const { pathname } = new URL(String(input))
    if (pathname !== '/v2/plugin/auth/token/refresh') throw Error('Unexpected path: ' + pathname)
    const token = new Headers(init.headers).get('x-refresh-token')
    spent.push(token)
    return Response.json({ code: 0, data: { accessToken: longJwt(Date.now(), token), refreshToken: 'rotated-' + token, expiresAt: Date.now() + 28 * day } })
  }
  const client = { auth: { set: async () => {}, lock: async (_opts, fn) => fn() }, app: { log: async () => {} } }
  try {
    expect([_internal.ahead(first), _internal.ahead(second)]).toEqual([true, true])
    // The first one's use renews it; the second's, right after, goes on with its token.
    expect(await _internal.fresh(site, client, structuredClone(first))).toMatchObject({ refresh: 'rotated-first-refresh' })
    expect(await _internal.fresh(site, client, structuredClone(second))).toMatchObject({ access: second.access, refresh: 'second-refresh' })
    expect(spent).toEqual(['first-refresh'])
    // Four minutes on, the second one's turn hasn't come.
    Date.now = () => realNow() + 4 * 60_000
    expect(await _internal.fresh(site, client, structuredClone(second))).toMatchObject({ refresh: 'second-refresh' })
    expect(spent).toEqual(['first-refresh'])
    // Five minutes on, the second one's use renews it.
    Date.now = () => realNow() + 5 * 60_000 + 1000
    expect(await _internal.fresh(site, client, structuredClone(second))).toMatchObject({ refresh: 'rotated-second-refresh' })
    expect(spent).toEqual(['first-refresh', 'second-refresh'])
  } finally {
    Date.now = realNow
    globalThis.fetch = realFetch
    _internal.agedTurns?.clear()
    for (const token of ['first-refresh', 'second-refresh']) {
      for (const map of ['renewed', 'renewing', 'aheadHeld', 'refusedRefresh', 'unsure', 'failed']) _internal[map]?.delete('workbuddy\n' + token)
    }
  }
})
