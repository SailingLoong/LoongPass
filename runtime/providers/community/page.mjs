// These functions execute inside the first-party browser origin. Only account
// identity, balances and reward receipts are returned to the native host.
export async function runAccountAction(adapter, operation, expectedUid, expectedScope) {
  const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const amount = value => {
    if (!(typeof value === 'number' || typeof value === 'string' && value.trim())) return undefined
    const number = Number(value)
    return Number.isFinite(number) && number >= 0 ? number : undefined
  }
  async function request(path, { method = 'GET', body, headers, format } = {}) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin) throw new Error('Unexpected product origin')
    const response = await fetch(url, { method, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(7000), headers: { Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
    if (response.status === 401) throw new Error('authorization_required')
    if (!response.ok) throw new Error('unavailable')
    return format === 'html' ? response.text() : response.json()
  }
  try {
    const api = adapter({ request, amount, today })
    const user = await api.identity()
    const uid = typeof user?.id === 'string' || Number.isSafeInteger(user?.id) ? String(user.id).trim() : ''
    if (!uid) return { error: 'authorization_required' }
    if (operation === 'identity') return { uid, name: String(user.name || uid), origin: location.origin,
      ...(typeof user.phone === 'string' && user.phone ? { phone: user.phone } : {}),
      ...(typeof user.email === 'string' && user.email ? { email: user.email } : {}) }
    if (uid !== expectedUid) return { error: 'authorization_required' }
    if (operation === 'usage') return { ...(await api.usage()), user: String(user.name || uid) }
    const state = await api.observe()
    if (operation === 'observe') return state.receipt
    if (operation !== 'claim' || !expectedScope) throw new Error('Invalid reward action')
    if (state.receipt.scope !== expectedScope || state.day !== today()) {
      return { outcome: 'inactive', scope: expectedScope, dispatched: false, message: '活动已变更，请重新核对' }
    }
    if (state.receipt.outcome !== 'claimable') return state.receipt
    return await api.claim(state)
  } catch (error) {
    return { error: error?.message === 'authorization_required' ? 'authorization_required' : 'unavailable' }
  }
}
