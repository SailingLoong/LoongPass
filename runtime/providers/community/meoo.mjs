// Meoo's personal web account. Its points ledger settles the day's login
// grant; the page's own startup request is what asks for that grant.
export function meoo({ request, amount, today }) {
  const sources = { DAILY_LOGIN: '登录赠送', SUBSCRIPTION: '订阅积分', BOOST_PACK: '购买积分', REWARD: '活动奖励', COMPENSATION: '补偿积分' }
  // Vendor times are Beijing wall-clock unless they carry a zone of their own.
  const moment = value => {
    const text = String(value ?? '').trim()
    if (!text) return null
    const time = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(text) ? text : text.replace(' ', 'T') + '+08:00')
    return Number.isFinite(time) ? time : null
  }
  // As on the official page, only an explicit refusal fails a reply that carries data.
  async function api(path, options) {
    const reply = await request(path, options)
    if (reply?.success === false && ['NEED_LOGIN', 'LOGIN_INVALID'].includes(reply.errCode ?? reply.error?.code)) throw new Error('authorization_required')
    if (reply?.success === false || !reply?.data || typeof reply.data !== 'object') throw new Error('unavailable')
    return reply.data
  }
  async function loginGrants(day) {
    const data = await api('/api/mc/pontos/ledger/list-and-summary', { method: 'POST', body: {
      direction: 'GRANT', pageNum: 1, pageSize: 20, type: ['LOGIN_GRANT'], startTime: day + 'T00:00:00', endTime: day + 'T23:59:59' } })
    if (!Array.isArray(data.list)) throw new Error('unavailable')
    // The vendor filters by Beijing wall-clock; only its own rows of the day count.
    return data.list.filter(row => row?.type === 'LOGIN_GRANT')
  }
  async function observe() {
    const day = today(), grants = await loginGrants(day)
    return { day, grants, receipt: { outcome: grants.length ? 'done' : 'claimable', scope: 'daily-login/' + day } }
  }
  return {
    async identity() {
      const reply = await request('/api/v1/user/me'), data = reply?.data
      // The page reads a signed-out account as an empty or not-logged-in reply.
      const signedOut = reply?.success === true && (!data || data.need_login === true) ||
        reply?.success === false && ['NEED_LOGIN', 'LOGIN_INVALID'].includes(reply.errCode ?? reply.error?.code)
      if (signedOut) throw new Error('authorization_required')
      if (reply?.success !== true || !data?.user_id) throw new Error('unavailable')
      return { id: data.user_id, name: data.username, email: data.email }
    },
    async usage() {
      const point = (await api('/api/mc/entitlement/get')).userPointInfo
      const balance = amount(point?.account?.availableBalance)
      if (balance == null) throw new Error('unavailable')
      const windows = [{ name: '积分', balance, unit: '积分' }], batches = new Map()
      for (const grant of Array.isArray(point.activeGrants) ? point.activeGrants : []) {
        const name = Object.hasOwn(sources, grant.sourceType) ? sources[grant.sourceType] : grant.sourceTypeName
        const parts = []
        let remaining = 0
        for (const part of Array.isArray(grant.grantDetails) ? grant.grantDetails : []) {
          const left = amount(part.remainingAmount), time = moment(part.expiresDate)
          if (!(left > 0)) continue
          remaining += left
          if (time != null) parts.push([time, left])
        }
        if (typeof name !== 'string' || !name.trim() || !(remaining > 0)) continue
        windows.push({ name, balance: remaining, unit: '积分', aside: true })
        for (const [time, left] of parts) {
          const at = new Date(time).toISOString(), key = grant.sourceType + ':' + at
          batches.set(key, { id: 'meoo:' + key, at, unit: '积分', remaining: (batches.get(key)?.remaining ?? 0) + left })
        }
      }
      return { balance, unit: '积分', windows, ...(batches.size ? { creditBatches: [...batches.values()] } : {}) }
    },
    observe,
    async claim({ day, receipt }) {
      const data = await api('/api/mc/entitlement/init')
      const after = await observe()
      if (after.day !== day) return { outcome: 'failed' }
      // The ledger row is the settled amount; the startup reply is the receipt when the row lags.
      const credit = amount(after.grants[0]?.amount) ?? amount(data.dailyLoginGrantAmount)
      if (data.dailyLoginGranted === true) return { outcome: 'claimed', scope: receipt.scope, ...(credit > 0 ? { credit, unit: '积分' } : {}) }
      return after.grants.length || data.dailyLoginSkipReason === 'ALREADY_GRANTED_TODAY'
        ? { outcome: 'done', scope: receipt.scope } : { outcome: 'failed' }
    },
  }
}
