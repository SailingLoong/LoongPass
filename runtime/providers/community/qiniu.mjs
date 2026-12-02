const api = 'https://api.qnaigc.com'
const modelId = 'qiniu/conatus-free'

export function qiniuPlugin(_host, options = {}) {
  const fetcher = options.fetch ?? fetch
  async function usage(key) {
    const now = new Date(), day = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10)
    const query = new URLSearchParams({ granularity: 'day', start: day + 'T00:00:00+08:00', end: now.toISOString(), timezone: 'Asia/Shanghai' })
    const response = await fetcher(api + '/v3/stat/usage?' + query, {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(7000),
    })
    if (response.status === 401 || response.status === 403) return { signIn: 'expired', error: '七牛未接受此密钥', windows: [] }
    if (!response.ok) throw new Error('七牛用量暂时无法核对')
    const reply = await response.json()
    if (reply?.status !== true || !Array.isArray(reply.data)) throw new Error('七牛用量暂时无法核对')
    const row = reply.data.find(entry => entry?.id === modelId &&
          (entry.service_status === undefined || entry.service_status === 'available'))
    const windows = []
    for (const item of row?.items ?? []) {
      const scale = { ktoken: 1000, token: 1, mtoken: 1_000_000 }[String(item.unit).toLowerCase()]
      if (!scale || !item.name || !Number.isFinite(item.total) || item.total < 0) continue
      windows.push({ name: '此密钥 · ' + item.name, aside: true, unit: 'tokens',
        display: '今日已用 ' + (item.total * scale).toLocaleString('zh-CN') + ' Tokens' })
    }
    return { plan: 'Conatus Free', windows }
  }
  return {
    config(config) {
      config.provider ??= {}
      config.provider.qiniu = { name: '七牛云', npm: '@ai-sdk/openai-compatible', api: api + '/v1', models: {} }
    },
    auth: {
      provider: 'qiniu',
      methods: [{
        type: 'api', keyless: true, label: '七牛云 API Key',
        prompts: [{ type: 'password', key: 'apiKey', message: '七牛云 AI API Key' }],
        async authorize({ apiKey }) {
          const key = String(apiKey ?? '').trim()
          if (!key) return { type: 'failed', error: '请填写七牛云 API Key' }
          const result = await usage(key)
          return result.error ? { type: 'failed', error: result.error } : { type: 'success', key }
        },
      }],
      async usage(getAuth) { return usage((await getAuth()).key) },
      async loader(getAuth) {
        const key = (await getAuth()).key
        return { baseURL: api + '/v1', apiKey: key, async fetch(input, init) {
          const request = new Request(input, init)
          const url = new URL(request.url)
          if (request.method !== 'POST' || url.origin !== api || url.pathname !== '/v1/chat/completions' || url.search) {
            throw new Error('请选择七牛 Conatus Free 的 Chat Completions 接口')
          }
          const payload = await request.clone().json()
          if (payload?.model !== modelId) throw new Error('此账号连接仅开放 Conatus Free')
          const headers = new Headers(request.headers)
          headers.delete('x-api-key')
          headers.set('authorization', 'Bearer ' + key)
          return fetcher(new Request(request, { headers, redirect: 'error', credentials: 'omit' }))
        } }
      },
    },
    provider: {
      id: 'qiniu',
      async models(_provider, { auth } = {}) {
        if (!auth?.key) return {}
        const response = await fetcher(api + '/v1/models', { redirect: 'error', signal: AbortSignal.timeout(7000) })
        if (!response.ok) return {}
        const model = (await response.json()).data?.find(entry => entry?.id === modelId &&
          (entry.service_status === undefined || entry.service_status === 'available'))
        if (!model) return {}
        return { [modelId]: { id: modelId, name: modelId, free: true,
          capabilities: { input: { text: true, image: true }, output: { text: true }, attachment: true },
          ...(model.context_length > 0 && model.max_tokens > 0 ? { limit: { context: model.context_length, output: model.max_tokens } } : {}) } }
      },
    },
  }
}
