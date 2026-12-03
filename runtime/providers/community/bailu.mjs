// The first-party portal embeds one JSON wallet. Project only account facts out
// of the page and keep its API and coding entitlements in their reported units.
export function bailu({ request, amount, today }) {
  let snapshot
  async function wallet() {
    if (snapshot) return snapshot
    const html = await request('/auth/', { format: 'html' })
    const script = new DOMParser().parseFromString(html, 'text/html').scripts
    for (const element of script) {
      const match = /\bvar\s+S\s*=\s*/.exec(element.textContent)
      if (!match) continue
      const body = element.textContent.slice(match.index + match[0].length)
      if (!body.startsWith('{')) continue
      let level = 0, quoted = false, escaped = false
      for (let i = 0; i < body.length; i++) {
        const ch = body[i]
        if (escaped) { escaped = false; continue }
        if (quoted && ch === '\\') { escaped = true; continue }
        if (ch === '"') { quoted = !quoted; continue }
        if (!quoted && ch === '{') level++
        if (!quoted && ch === '}' && --level === 0) {
          snapshot = JSON.parse(body.slice(0, i + 1))
          return snapshot
        }
      }
    }
    throw new Error('unavailable')
  }
  return {
    async identity() {
      const value = await wallet()
      const email = [value.seed, value.pw?.email].find(v => typeof v === 'string' && /^[^\s@]+@[^\s@]+$/.test(v))
      return { id: email?.trim().toLowerCase(), name: email, email }
    },
    async usage() {
      const { code, api } = await wallet(), windows = []
      const remaining = amount(code?.planRemain), addon = amount(code?.addonTokens)
      if (remaining != null && addon != null) windows.push({ name: '白鹿编码', unit: '编码 Credits', balance: remaining + addon / 1000 })
      const total = amount(api?.quotaEff ?? api?.quota), used = amount(api?.usedEff ?? api?.used)
      if (total != null && used != null && used <= total) windows.push({ name: '通用 API', unit: 'tokens', balance: total - used })
      if (!windows.length) throw new Error('unavailable')
      const coding = windows.find(w => w.unit === '编码 Credits')
      return { windows, ...(coding ? { balance: coding.balance, unit: coding.unit } : {}) }
    },
    async observe() {
      const day = today(), value = await wallet()
      if (!Array.isArray(value.claims)) throw new Error('unavailable')
      const entry = value.claims.find(row => row?.id === 'checkin')
      const outcome = !entry ? 'inactive' : entry.claimed === true ? 'done' : entry.claimed === false ? 'claimable' : 'unknown'
      return { day, receipt: { outcome, scope: 'coding/' + day } }
    },
  }
}
