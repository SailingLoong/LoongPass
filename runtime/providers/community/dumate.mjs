// DuMate's personal console. The browser sends its own session and the
// same-origin CSRF value stays in the page. The quota read suppresses login bonuses.
export function dumate({ request, amount, today }) {
  async function api(path, options) {
    const reply = await request('/api/dumate/' + path, options)
    if (reply?.code !== 0 || reply.success === false) throw new Error('unavailable')
    return reply.result
  }
  async function observe() {
    const day = today(), info = await api('points/loginBonusInfo')
    const scope = 'daily/' + day
    const outcome = info?.hasIssued === true ? 'done' : info?.hasIssued === false ? 'claimable' : 'unknown'
    return { day, info, receipt: { outcome, scope } }
  }
  return {
    async identity() {
      const info = await api('user/info')
      return { id: info?.bceAccountId, name: info?.displayName, phone: info?.phone, email: info?.email }
    },
    async usage() {
      const quota = await api('points/quota_overview?timezone=Asia%2FShanghai&ignoreLoginBonus=true')
      const total = amount(quota?.totalPoints), used = amount(quota?.usedPoints)
      if (total == null || used == null || used > total) throw new Error('unavailable')
      return { balance: total - used, unit: '积分', windows: [{ name: '积分', balance: total - used, unit: '积分' }] }
    },
    observe,
    async claim({ day, info, receipt }) {
      const csrf = (await cookieStore.get('bce-user-info'))?.value
      if (!csrf) return { outcome: 'ineligible', scope: receipt.scope, message: '当前网页会话未开放领取' }
      await api('points/loginBonus', { method: 'POST', body: {}, headers: { csrftoken: csrf.replace(/^"|"$/g, ''), 'X-Requested-With': 'XMLHttpRequest' } })
      const after = await observe()
      if (after.day !== day || after.receipt.outcome !== 'done') return { outcome: 'failed' }
      const beforeTotal = amount(info.totalPoints), afterTotal = amount(after.info.totalPoints)
      const delta = beforeTotal != null && afterTotal != null ? afterTotal - beforeTotal : 0
      return { outcome: 'claimed', scope: receipt.scope, ...(delta > 0 ? { credit: delta, unit: '积分' } : {}) }
    },
  }
}
