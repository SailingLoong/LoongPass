import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { openBrowser } from './browser.mjs'
import { runAccountAction } from './page.mjs'

const profileId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export function accountPlugin({ id, name, login, origins, readPath, adapter, verificationPage, modelAccess = { type: 'wallet' } }, { directory }, open = openBrowser) {
  const root = join(directory, 'browser-accounts', id)
  const running = new Map(), authorizing = new Set()
  let saved = new Set(), cleaning = Promise.resolve()
  const inPage = '(...args) => (' + runAccountAction.toString() + ')((' + adapter.toString() + '), ...args)'

  // Called only with a readable native account snapshot, after init or commit.
  function retainBrowserProfiles(profiles) {
    saved = new Set(profiles)
    for (const value of saved) authorizing.delete(value)
    cleaning = cleaning.catch(() => {}).then(async () => {
      let entries
      try { entries = await readdir(root, { withFileTypes: true }) }
      catch (error) { if (error.code === 'ENOENT') return; throw error }
      for (const entry of entries) {
        const key = entry.name
        if (entry.isDirectory() && profileId.test(key) && !saved.has(key) && !authorizing.has(key) && !running.has(key)) {
          await rm(join(root, key), { recursive: true, force: true, maxRetries: 3, retryDelay: 150 })
        }
      }
    })
    return cleaning
  }

  async function authorize(_inputs, { signal } = {}) {
    const key = randomUUID()
    authorizing.add(key)
    let browser
    const controller = new AbortController()
    const loginTimeoutMs = Number(process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS) || 5 * 60_000
    const timer = setTimeout(() => controller.abort(), loginTimeoutMs)
    const abort = () => controller.abort()
    async function discard() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      await browser?.close()
      authorizing.delete(key)
      await retainBrowserProfiles(saved)
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      if (signal?.aborted) throw new Error('登录已取消')
      await mkdir(join(root, key), { recursive: true, mode: 0o700 })
      browser = await open(join(root, key), true, controller.signal)
      await browser.navigate(login)
      // Start waiting before returning, so a cancelled/abandoned sign-in closes
      // its window and removes its unbound profile even without a callback.
      const result = (async () => {
        try {
          const identity = await browser.waitFor(origins, inPage, ['identity'], loginTimeoutMs, value => Boolean(value?.uid))
          if (controller.signal.aborted || !identity.uid) throw new Error('登录已取消')
          await browser.close()
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          return { type: 'success', accountId: identity.uid, uid: identity.uid, name: identity.name,
            access: key, refresh: '', expires: 0, browserProfile: key, webOrigin: identity.origin, source: 'web' }
        } catch (error) {
          await discard()
          throw error
        }
      })()
      result.catch(() => {})
      return { url: '', opened: true, method: 'auto', instructions: '请在打开的官方页面登录。', async callback(_code, context = {}) {
        context.signal?.addEventListener('abort', abort, { once: true })
        try {
          if (context.signal?.aborted) abort()
          return await result
        } finally { context.signal?.removeEventListener('abort', abort) }
      } }
    } catch (error) { await discard(); throw error }
  }

  async function readOrClaim(getAuth, operation, expectedScope) {
    const auth = await getAuth()
    const key = auth?.browserProfile
    if (!profileId.test(key) || !auth?.uid || !origins.includes(auth.webOrigin)) return { error: 'authorization_required' }
    const previous = running.get(key) ?? Promise.resolve()
    const work = previous.catch(() => {}).then(async () => {
      const interactive = operation === 'claim' && Boolean(verificationPage)
      const page = await open(join(root, key), interactive)
      try {
        await page.navigate(auth.webOrigin + (interactive ? verificationPage : readPath))
        // Reads may retry navigation. A claim is evaluated exactly once.
        const identity = await page.waitFor(origins, inPage, ['identity'], 5500)
        if (identity?.error || identity?.uid !== auth.uid) return { error: identity?.error ?? 'authorization_required' }
        if (operation === 'profile') return identity
        if (interactive) {
          const observed = await page.waitFor(origins, inPage, ['observe', auth.uid], 180_000, value =>
            value?.error === 'authorization_required' || value?.scope && (value.scope !== expectedScope || value.outcome === 'done'))
          if (observed.scope !== expectedScope || observed.outcome !== 'done') return { outcome: 'failed' }
          return { ...observed, outcome: 'done' }
        }
        return await page.evaluate(origins, inPage, [operation, auth.uid, expectedScope]) ?? { error: 'unavailable' }
      } finally { await page.close() }
    })
    running.set(key, work)
    try { return await work }
    catch { return { error: 'unavailable' } }
    finally {
      if (running.get(key) === work) running.delete(key)
      if (!saved.has(key) && !authorizing.has(key)) await retainBrowserProfiles(saved)
    }
  }

  return {
    config(config) {
      config.provider ??= {}
      config.provider[id] = { name, models: {} }
    },
    auth: {
      modelAccess,
      provider: id, ...(verificationPage ? { checkinInteractive: true } : {}), methods: [{ type: 'oauth', label: '官方网页登录', authorize }], retainBrowserProfiles,
      accountProfile: auth => readOrClaim(() => auth, 'profile'),
      async usage(getAuth) {
        const result = await readOrClaim(getAuth, 'usage')
        return result.error ? { error: '账号或额度暂时无法核对', signIn: result.error === 'authorization_required' ? 'expired' : 'kept', windows: [] } : result
      },
      async checkinStatus(getAuth) {
        const result = await readOrClaim(getAuth, 'observe')
        return result.error ? { outcome: 'unknown' } : result
      },
      async checkin(getAuth, _provider, { expectedScope } = {}) {
        if (!expectedScope) return { outcome: 'failed', message: '请先核对当日活动' }
        const result = await readOrClaim(getAuth, 'claim', expectedScope)
        return result.error ? { outcome: 'failed', message: '本次领取回执待核实' } : result
      },
    },
  }
}
