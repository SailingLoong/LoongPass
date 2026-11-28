export function lingxi({ request, amount, today }) {
  async function api(path, options) {
    const reply = await request('/api/public/v1/' + path, options)
    if (reply?.result === 'UserUnauthorized') throw new Error('authorization_required')
    if (!reply || (reply.result != null && reply.result !== 'ok') || (reply.code != null && ![0, '0', 'ok'].includes(reply.code)) || !reply.data) throw new Error('unavailable')
    return reply.data
  }
  async function observe() {
    const day = today(), scope = 'daily_check_in/' + day
    const data = await api('tasks')
    if (!Array.isArray(data.tasks)) throw new Error('unavailable')
    const daily = data.tasks.find(task => task.task_key === 'daily_check_in')
    const entry = daily?.extra?.check_in_days?.find(entry => entry.date === day)
    let outcome = 'unknown'
    if (!daily) outcome = 'inactive'
    else if (daily.status === 'claimed' || entry?.status === 'claimed') outcome = 'done'
    // The first-party calendar uses 'locked' for every outstanding tile.
    // The current Beijing date and the daily task's own state determine the offer.
    else if (daily.status === 'claimable' || entry?.status === 'available' ||
             daily.status === 'incomplete' && entry?.status === 'locked') outcome = 'claimable'
    return { day, receipt: { outcome, scope } }
  }
  return {
    async identity() { return api('account/profile') },
    async usage() {
      const value = await api('credits/balance')
      const balance = amount(value.total_balance ?? value.balance)
      if (balance == null) throw new Error('unavailable')
      return { balance, unit: '智点', windows: [{ name: '智点', unit: '智点', balance }] }
    },
    observe,
    async claim({ day, receipt }) {
      const reply = await api('tasks/daily_check_in/claim?date=' + encodeURIComponent(day), { method: 'POST', body: {} })
      const after = await observe()
      if (after.day !== day || after.receipt.outcome !== 'done') return { outcome: 'failed' }
      const credit = amount(reply.extra?.today_reward ?? reply.reward_amount)
      return { outcome: 'claimed', scope: receipt.scope, ...(credit > 0 ? { credit, unit: '智点' } : {}) }
    },
  }
}
