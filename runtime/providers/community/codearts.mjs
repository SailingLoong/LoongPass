// Uses the mainland first-party web console. Its visible activity window owns
// the claim and any confirmation, while LoongPass reads the scoped result.
export function codearts({ request, amount, today }) {
  const ajax = { 'X-Requested-With': 'XMLHttpRequest' }
  let headers
  async function read(path) {
    if (!headers) {
      const bootstrap = await request('/chat/', { format: 'html' })
      const field = /window\[['"]cftk_cookie_key_cf2['"]\]\s*=\s*['"]([a-zA-Z0-9_]{0,64}cftk)['"]/.exec(bootstrap)
      if (!field) throw new Error('unavailable')
      const csrf = await cookieStore.get(field[1])
      if (!csrf?.value) throw new Error('unavailable')
      headers = { ...ajax, cftk: csrf.value, 'X-Language': 'zh-cn', 'x-codearts-doer-scenario-type': 'web', 'Agent-Type': 'PromptCenter' }
    }
    const reply = await request('/chat' + path, { headers })
    if (!reply || (reply.code != null && ![0, 200].includes(reply.code))) throw new Error('unavailable')
    return reply.data ?? reply
  }
  return {
    async identity() {
      const me = await request('/chat/rest/me', { headers: ajax })
      return { id: me?.userId, name: me?.userName || me?.name, phone: me?.phone, email: me?.email }
    },
    async usage() {
      const data = await read('/snap-manager/v1/statistics/plugin')
      if (!Array.isArray(data.metrics)) throw new Error('unavailable')
      const labels = { usageTotalPackageCredit: '总积分', usageBasicPackageCredit: '基础积分包',
        usageBonusPackageCredit: '赠送积分包', usageOnDemandPackageCredit: '按需积分包' }
      const windows = []
      for (const entry of data.metrics) {
        const balance = amount(entry?.package_credit_remain), name = labels[entry?.name]
        if (balance != null && typeof name === 'string') windows.push({ name, balance, unit: '积分', aside: entry.name !== 'usageTotalPackageCredit' })
      }
      if (!windows.length) throw new Error('unavailable')
      const total = windows.find(w => !w.aside)
      return { windows, ...(total ? { balance: total.balance, unit: total.unit } : {}) }
    },
    async observe() {
      const day = today(), data = await read('/PromptCenterService/v1/ops/delivery?channel=WEB')
      if (!Array.isArray(data.items)) throw new Error('unavailable')
      const daily = data.items.filter(it => it?.type === 'USER_LOGIN' && /签到|每日/.test(String(it.title)))
      if (!daily.length) return { day, receipt: { outcome: 'inactive' } }
      if (daily.some(it => !['string','number'].includes(typeof it.campaignId) || !String(it.campaignId).trim())) throw new Error('unavailable')
      const scope = JSON.stringify([day, daily.map(it => String(it.campaignId)).sort()])
      const complete = it => it.claimable === false && ['CONFIRMED','CONSUMED'].includes(it.status)
      let outcome = 'unknown'
      if (daily.some(it => it.claimable === true)) outcome = 'claimable'
      else if (daily.every(complete)) outcome = 'done'
      else if (daily.every(it => it.claimable === false && ['INELIGIBLE','EXPIRED'].includes(it.status))) outcome = 'ineligible'
      return { day, receipt: { outcome, scope } }
    },
  }
}
