// MiniMax 0.2.26 (plugins#2156): a renewal whose lock fails before it is held renews nothing. Run
// without the lock, it spent a refresh token another host of magpie's had just spent and saved, and
// MiniMax, which spends a refresh token once, turned the whole sign-in away.
import { afterEach, expect, test } from 'bun:test'
import { MiniMaxCodeAuthPlugin } from '../runtime/vendor/plugins/minimax/index.mjs'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const unreadable = "plugin-auth.json can't be read (it doesn't parse); not renewed now, so no refresh token is spent twice"
const ds = '{"model":"DeepSeek-Flash","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}'

// A chat as a token that ends expires from now, through a client whose renewal lock fails as
// magpie's does when the sign-in file can't be read.
async function chatNearEnd(expires) {
  const auth = { type: 'oauth', access: 'tok', refresh: 'r', expires }
  const seen = []
  let sets = 0
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    seen.push({ path, authorization: new Headers(init?.headers).get('authorization') })
    if (path === '/oauth2/token') return Response.json({ access: 'spent-access', refresh: 'spent-refresh', expires: Date.now() + 3600_000 })
    return Response.json({ content: [{ type: 'text', text: 'ok' }] })
  }
  const plugin = await MiniMaxCodeAuthPlugin({
    client: { auth: { set: async () => { sets++ }, lock: async () => { throw Error(unreadable) } } },
  })
  const opts = await plugin.auth.loader(async () => auth)
  return {
    seen,
    saved: () => sets,
    send: () => opts.fetch(opts.baseURL + '/messages', { method: 'POST', body: ds }),
  }
}

test('a MiniMax token near its end is not renewed when the renewal lock fails: the token in hand goes on', async () => {
  const { send, seen, saved } = await chatNearEnd(Date.now() + 60_000)
  const res = await send()
  expect(res.status).toBe(200)
  expect(res.headers.get('X-Magpie-Sign-In')).toBe('kept')
  expect(saved()).toBe(0)
  expect(seen).toHaveLength(1)
  expect(seen[0].path.endsWith('/messages')).toBe(true)
  expect(seen[0].authorization).toBe('Bearer tok')
})

test('a MiniMax token past its end is not renewed when the renewal lock fails: the request fails and the sign-in is kept', async () => {
  const { send, seen, saved } = await chatNearEnd(Date.now() - 60_000)
  await expect(send()).rejects.toThrow(`MiniMax Code token refresh: ${unreadable}`)
  expect(saved()).toBe(0)
  expect(seen).toEqual([])
})
