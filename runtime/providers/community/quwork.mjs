// QuWork shares the operator's personal account console and points ledger.
// The console sends its own session. No model key or messaging code is needed.
export function quwork({ request, amount, today }) {
  async function api(path, options) {
    const reply = await request('/api/user/' + path, options)
    if (reply?.success !== true || !reply.data || typeof reply.data !== 'object') throw new Error('unavailable')
    return reply.data
  }
  async function observe() {
    const day = today(), data = await api('daily-reward/status'), scope = 'daily-reward/' + day
    let outcome = 'unknown', message
    if (data.claimed === true) outcome = 'done'
    else if (data.wechat_required === true) { outcome = 'ineligible'; message = '请先在 QuWork 官方账号中绑定微信' }
    else if (data.can_claim === true && data.claimed === false) outcome = 'claimable'
    return { day, receipt: { outcome, scope, ...(message ? { message } : {}) } }
  }
  return {
    async identity() {
      const info = await api('self')
      return { id: info.id ?? info.uid, name: info.display_name || info.username, phone: info.phone || info.mobile, email: info.email }
    },
    async usage() {
      const info = await api('self'), entitlement = info.points_entitlement
      const balance = amount(entitlement?.total_points)
      if (balance == null) throw new Error('unavailable')
      const windows = [{ name: '可用积分', balance, unit: '积分' }]
      for (const [key,name] of [['permanent_points','永久积分'],['limited_points','限时积分']]) {
        const part = amount(entitlement[key])
        if (part != null) windows.push({ name, balance: part, unit: '积分', aside: true })
      }
      return { balance, unit: '积分', windows }
    },
    observe,
    async claim({ day, receipt }) {
      const result = await api('daily-reward/claim', { method: 'POST', body: {} })
      const after = await observe()
      if (after.day !== day || after.receipt.outcome !== 'done') return { outcome: 'failed' }
      const credit = amount(result.granted)
      if (credit === 0) return { outcome: 'done', scope: receipt.scope }
      return { outcome: 'claimed', scope: receipt.scope, ...(credit > 0 ? { credit, unit: '积分' } : {}) }
    },
  }
}
