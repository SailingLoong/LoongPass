// AStudio's web client uses clientType 23. Desktop-only offers are unavailable
// to a web session. Only today's daily-login ledger entry can settle the claim.
export function astudio({ request, amount, today, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  async function api(path, options = {}) {
    const reply = await request('/xingchen-studio/' + path, { ...options, headers: { clientType: '23' } })
    if (reply?.code === 80000) throw new Error('authorization_required')
    if (reply?.code !== 0 || reply.flag === false) throw new Error('unavailable')
    return reply.data
  }
  async function grantFor(day) {
    const query = new URLSearchParams({ direction: 'CREDIT', startTime: day + ' 00:00:00', endTime: day + ' 23:59:59', pageSize: '50' })
    for (let page = 1; page <= 10; page++) {
      query.set('pageNum', String(page))
      const data = await api('points/details?' + query)
      if (!Array.isArray(data?.items)) throw new Error('unavailable')
      const grant = data.items.find(r => r?.direction === 'CREDIT' && r?.operation === 'GRANT' && r?.reason === '每日登录赠送')
      if (grant) return grant
      if (data.items.length < 50) return null
    }
    throw new Error('unavailable')
  }
  async function observe() {
    const day = today(), scope = 'daily-login/' + day
    const grant = await grantFor(day)
    if (grant) return { day, receipt: { outcome: 'done', scope } }
    const config = await api('membership/plan-config')
    if (config?.dailyLoginEnabled === false) return { day, receipt: { outcome: 'inactive', scope } }
    const popups = await api('client-popups/pending')
    if (!Array.isArray(popups)) throw new Error('unavailable')
    const popup = popups.find(item => item?.componentType === 'DAILY_REWARD_DIALOG' && Number.isSafeInteger(item.popupId) && item.popupId > 0 && typeof item.instanceKey === 'string' && item.instanceKey.trim())
    return { day, popup, receipt: { outcome: popup ? 'claimable' : 'inactive', scope } }
  }
  return {
    async identity() { const me = await api('membership/me'); return { id: me?.uid, phone: me?.phone, email: me?.email } },
    async usage() {
      const data = await api('points/balance')
      const windows = []
      for (const [name, key] of [['通用积分','totalBalance'], ['星火积分','sparkTotalBalance']]) {
        const balance = amount(data?.[key])
        if (balance != null) windows.push({ name, balance, unit: '积分' })
      }
      if (!windows.length) throw new Error('unavailable')
      return { windows }
    },
    observe,
    async claim({ day, popup, receipt }) {
      await api('client-popups/complete', { method: 'POST', body: { popupId: popup.popupId, instanceKey: popup.instanceKey } })
      // The day's grant can land in the ledger a few reads after the dialog is completed.
      let grant
      for (let attempt = 0; !grant && attempt < 5; attempt++) {
        if (attempt) await pause(800)
        grant = await grantFor(day)
      }
      const credit = amount(grant?.amount)
      if (!grant || today() !== day) return { outcome: 'failed' }
      const expiration = typeof grant.expireTime === 'string' ? grant.expireTime.replace(' ','T') : ''
      const until = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(expiration) ? expiration + '+08:00' : expiration
      return { outcome: 'claimed', scope: receipt.scope, ...(credit > 0 ? { credit, unit: '积分' } : {}),
        ...(Number.isFinite(Date.parse(until)) ? { creditExpiresAt: new Date(until).toISOString() } : {}) }
    },
  }
}
