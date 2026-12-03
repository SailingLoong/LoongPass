// Wallet values are reported in thousandths of a point on both deployments.
export function monkeycode({ request, amount, today }) {
  async function api(path) {
    const reply = await request('/api/v1/users/' + path)
    if (reply?.code !== 0 || !reply.data) throw new Error('unavailable')
    return reply.data
  }
  return {
    async identity() {
      const { user } = await api('status')
      return { id: user?.id, name: user?.nickname, phone: user?.phone, email: user?.email }
    },
    async usage() {
      const wallet = await api('wallet')
      const milli = amount(wallet.balance)
      if (!Number.isSafeInteger(milli)) throw new Error('unavailable')
      const balance = milli / 1000
      return { balance, unit: '积分', windows: [{ name: '钱包', balance, unit: '积分' }] }
    },
    async observe() {
      const day = today(), value = await api('wallet/checkin')
      const outcome = value.checked_in === true ? 'done' : value.checked_in === false ? 'claimable' : 'unknown'
      return { day, receipt: { outcome, scope: 'checkin/' + day } }
    },
  }
}
