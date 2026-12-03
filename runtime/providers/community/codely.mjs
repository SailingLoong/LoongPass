// Device authorization uses LoongPass's own name on the official Unity portal.
import { setTimeout as delay } from 'node:timers/promises'

const origin = 'https://codely.tuanjie.cn'
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

export function codelyPlugin(_host, options = {}) {
  const fetcher = options.fetch ?? fetch
  async function api(path, { token, body, signal } = {}) {
    const timeout = AbortSignal.timeout(8000)
    const response = await fetcher(origin + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (response.status === 401 || response.status === 403) throw new Error('authorization_required')
    if (!response.ok) throw new Error('团结引擎请求失败')
    return response.json()
  }
  async function verifiedGrant(tokens, expectedUid, signal) {
    if (!tokens?.access_token || !tokens.refresh_token) throw new Error('未收到授权')
    const profile = await api('/auth/external/me', { token: tokens.access_token, signal })
    let claims
    try { claims = JSON.parse(Buffer.from(tokens.access_token.split('.')[1], 'base64url')) } catch { throw new Error('授权身份无法核对') }
    const uid = String(profile.id ?? profile.user_id ?? claims.sub ?? '').trim()
    if (!uid || !profile.username && !profile.email || expectedUid && uid !== expectedUid) throw new Error('授权身份不匹配')
    const expires = Number(claims.exp) * 1000
    if (!Number.isFinite(expires) || expires <= Date.now()) throw new Error('授权已过期')
    return { type: 'success', access: tokens.access_token, refresh: tokens.refresh_token, expires, uid, accountId: uid,
      name: String(profile.username || profile.email) }
  }
  async function authorize(_inputs, { signal } = {}) {
    const init = await api('/auth/device/initiate', { body: { provider: 'unity', client_name: 'LoongPass', auth_from: 'loongpass' }, signal })
    const url = new URL(init.verification_uri_complete || init.verification_uri)
    if (url.origin !== origin || !init.auth_request_token || !init.user_code) throw new Error('授权地址无法核对')
    const loginTimeoutMs = Number(process.env.LOONGPASS_BROWSER_LOGIN_TIMEOUT_MS) || 900_000
    const end = Date.now() + Math.min((Number(init.expires_in) || 0) * 1000, loginTimeoutMs)
    return { url: url.href, method: 'auto', instructions: '请在团结引擎核对授权码 ' + init.user_code, async callback(_code, context = {}) {
      const cancellation = [signal, context.signal].filter(Boolean)
      const stop = cancellation.length ? AbortSignal.any(cancellation) : undefined
      let wait = Math.max(2, Number(init.interval) || 2)
      while (Date.now() < end) {
        await delay(Math.min(wait * 1000, end - Date.now()), undefined, { signal: stop })
        if (Date.now() >= end) break
        const result = await api('/auth/device/poll?' + new URLSearchParams({ auth_request_token: init.auth_request_token }), { signal: stop })
        if (result.status === 'pending') continue
        if (result.status === 'slow_down') { wait = Math.max(wait + 5, Number(result.interval) || 0); continue }
        if (result.status !== 'authorized' || !result.authorization_code) throw new Error('授权未完成')
        const tokens = await api('/auth/device/exchange', { body: { authorization_code: result.authorization_code }, signal: stop })
        return verifiedGrant(tokens, null, stop)
      }
      throw new Error('本次授权已到期')
    } }
  }
  async function readState(auth) {
    const day = today()
    const data = await api('/api/points/check-in/init', { token: auth.access, body: {} })
    const scope = JSON.stringify([day, data.activity_id ?? data.month ?? null])
    let outcome = 'unknown'
    if (data.activity_status && data.activity_status !== 'ACTIVE') outcome = 'inactive'
    else if (data.can_check_in === true) outcome = 'claimable'
    else if (data.can_check_in === false && data.check_in_status === 'COMPLETED') outcome = 'done'
    return { receipt: { outcome, scope }, count: data.check_in_count, levels: Array.isArray(data.levels) ? data.levels : [] }
  }
  function completedStage(before, after) {
    if (!Number.isSafeInteger(before.count) || after.count !== before.count + 1) return undefined
    if (!before.levels.some(row => row.level === after.count && row.status === 'CURRENT')) return undefined
    const stage = after.levels.find(row => row.level === after.count && row.status === 'COMPLETED')
    const text = typeof stage?.reward_summary === 'string' ? stage.reward_summary.trim() : ''
    if (/^\+\d+(?:\.\d+)?$/.test(text)) return Number(text)
  }
  return { config(config) { config.provider ??= {}; config.provider.codely = { name: 'Codely 团结引擎', models: {} } },
    auth: { provider: 'codely', methods: [{ type: 'oauth', label: '团结引擎官方授权', authorize }],
      rotating: true,
      async refresh(auth) {
        const tokens = await api('/auth/refresh', { body: { refresh_token: auth.refresh } })
        return verifiedGrant(tokens, auth.uid)
      },
      async accountProfile(auth, signal) {
        const me = await api('/auth/external/me', { token: auth.access, signal })
        return { uid: String(me.id ?? me.user_id ?? ''), email: me.email, phone: me.phone }
      },
      async usage(getAuth) {
        const auth = await getAuth(), data = await api('/api/user/usage/summary', { token: auth.access })
        const raw = data.remaining_points
        const balance = typeof raw === 'number' || typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN
        if (!Number.isFinite(balance) || balance < 0) throw new Error('算力余额暂时无法核对')
        return { user: auth.name, balance, unit: '算力积分', windows: [{ name: '算力积分', unit: '算力积分', balance }] }
      },
      async checkinStatus(getAuth) { return (await readState(await getAuth())).receipt },
      async checkin(getAuth, _provider, { expectedScope } = {}) {
        const auth = await getAuth(), before = await readState(auth)
        if (!expectedScope || before.receipt.scope !== expectedScope) return { outcome: 'inactive', scope: expectedScope, dispatched: false }
        if (before.receipt.outcome !== 'claimable') return before.receipt
        const data = await api('/api/points/check-in', { token: auth.access, body: {} })
        if (data?.check_in_status !== 'COMPLETED') return { outcome: 'failed', message: '奖励仍待官方确认' }
        const after = await readState(auth)
        if (after.receipt.scope !== expectedScope || after.receipt.outcome !== 'done') return { outcome: 'failed', message: '奖励仍待官方确认' }
        const credit = typeof data.reward_points === 'number' ? data.reward_points : completedStage(before, after)
        return { outcome: 'claimed', scope: expectedScope,
          ...(Number.isFinite(credit) && credit > 0 ? { credit, unit: '算力积分' } : {}) }
      },
    } }
}
