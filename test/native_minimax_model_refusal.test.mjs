// MiniMax 0.2.22 (plugins#2534): a 1008 "insufficient balance" on a chat is the request's model's
// refusal, not the account's. It is answered as a 403 saying the model isn't available to the
// account, in words that name no balance, credit or quota, so only that model rests.
import { afterEach, expect, test } from 'bun:test'
import { MiniMaxCodeAuthPlugin, MiniMaxCodeGlobalAuthPlugin } from '../runtime/vendor/plugins/minimax/index.mjs'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const auth = { type: 'oauth', access: 'tok', refresh: 'r', expires: Date.now() + 3600_000 }
const ds = '{"model":"DeepSeek-Flash","max_tokens":10,"messages":[{"role":"user","content":"hi"}]}'
const UNPAID = "model DeepSeek-Flash is not available to this MiniMax Code account (MiniMax 1008): " +
  "MiniMax Code serves it with an M Plan (Go, Explore, Build or Scale). The account's other models are not affected."
const refusals = [
  ['a 402', () => Response.json({ type: 'error', error: { type: 'permission_error', message: 'insufficient balance (1008)' } }, 402)],
  ['a 403', () => Response.json({ type: 'error', error: { type: 'permission_error', message: 'insufficient balance (1008)' } }, 403)],
  ['a 429', () => Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'insufficient balance (1008)' } }, 429)],
  ['a code field', () => Response.json({ base_resp: { status_code: 1008, status_msg: 'insufficient balance' } }, 402)],
  ['plain text', () => new Response('insufficient balance (1008)\n', { status: 402 })],
]

async function chat(plugin, body) {
  const opts = await (await plugin({ client: {} })).auth.loader(async () => auth)
  return opts.fetch(opts.baseURL + '/messages', { method: 'POST', body })
}
function answerWith(reply, seen = []) {
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') })
    return reply()
  }
  return seen
}

for (const [shape, reply] of refusals) {
  test(`a MiniMax chat's 1008 as ${shape} is answered as that model's own refusal`, async () => {
    const seen = answerWith(reply)
    const res = await chat(MiniMaxCodeAuthPlugin, ds)
    expect(res.status).toBe(403)
    expect(res.headers.get('content-type')).toBe('application/json')
    // The sign-in stands: nothing here says the account ran out or was refused.
    expect(res.headers.get('X-Magpie-Sign-In')).toBe('kept')
    const got = await res.json()
    expect(got).toEqual({ type: 'error', error: { type: 'permission_error', message: UNPAID } })
    expect(got.error.message).not.toMatch(/quota|insufficient|balance|credit|limit|余额|额度|套餐|用量|上限/i)
    expect(seen).toHaveLength(1)
    expect(seen[0].authorization).toBe('Bearer tok')
  })
}

test('the Global site names itself in the model\'s refusal', async () => {
  answerWith(refusals[0][1])
  const got = await (await chat(MiniMaxCodeGlobalAuthPlugin, ds)).json()
  expect(got.error.message).toBe(UNPAID.replace('MiniMax Code account', 'MiniMax Code (Global) account'))
})

test('a 1008 with no model to rest, and a 429 that is the account\'s, go on as they came', async () => {
  answerWith(refusals[0][1])
  const none = await chat(MiniMaxCodeAuthPlugin, '{"messages":[]}')
  expect(none.status).toBe(429)
  expect((await none.json()).error.message).toBe('usage limit reached: insufficient balance (1008)')
  answerWith(() => Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'requests too frequent (2013)' } }, 429))
  const account = await chat(MiniMaxCodeAuthPlugin, ds)
  expect(account.status).toBe(429)
  expect(account.headers.get('X-Magpie-Sign-In')).toBe('kept')
  expect((await account.json()).error.message).toBe('requests too frequent (2013)')
})
