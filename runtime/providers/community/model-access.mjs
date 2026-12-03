import { MODEL_GATEWAY_BASE, fetchCatalog, rowFromCatalogEntry } from '../../vendor/community-models/astudio.mjs'
import { BASE as bailuBase, modelEntry } from '../../vendor/community-models/bailucode.mjs'
import { CHAT_API_BASE, SNAP_MODEL_BUILTIN_URL, configModel, parseModelInfo, signRequestHuawei } from '../../vendor/community-models/codearts.mjs'

const chatSdk = '@ai-sdk/openai-compatible'
const chat = '/chat/completions'
const password = (key, message) => ({ type: 'password', key, message })
const catalogRequest = () => ({ redirect: 'error', signal: AbortSignal.timeout(15000) })

async function readList(response, select) {
  if (!response.ok) {
    const error = new Error('模型目录返回 HTTP ' + response.status)
    if (response.status === 401) error.signIn = 'expired'
    throw error
  }
  const rows = select(await response.json())
  if (!Array.isArray(rows)) throw new Error('供应方返回了无法读取的模型目录')
  return rows
}

async function huaweiHeaders(key, method, url, body) {
  const { accessKey, secretKey, securityToken } = JSON.parse(key)
  const signed = await signRequestHuawei(accessKey, secretKey, securityToken, method, url, body)
  signed.delete('host') // fetch derives the signed host from the fixed HTTPS URL.
  return new Headers(signed)
}

const sources = {
  astudio: {
    sdk: '@ai-sdk/openai', base: MODEL_GATEWAY_BASE, route: '/responses',
    label: 'AStudio 模型凭据', prompts: [password('modelKey', 'AStudio 模型 Bearer Token')],
    async list(key) {
      const rows = await readList(await fetchCatalog(key, fetch), json => json?.data?.models)
      return rows.filter(m => typeof m?.slug === 'string' && m.slug && m.visibility !== 'hidden' && m.supported_in_api !== false)
        .map(m => [m.slug, rowFromCatalogEntry(m)])
    },
  },
  bailucode: {
    sdk: chatSdk, base: bailuBase, route: chat,
    label: '白鹿开放平台 API Key', prompts: [password('modelKey', '白鹿开放平台 API Key')],
    async list(key) {
      const response = await fetch(bailuBase + '/models', {
        ...catalogRequest(), headers: { authorization: 'Bearer ' + key, accept: 'application/json' },
      })
      const rows = await readList(response, json => Array.isArray(json) ? json : json?.data)
      return rows.filter(m => m && (typeof m === 'object' || typeof m === 'string')).map(m => modelEntry(m, bailuBase, chatSdk))
    },
  },
  codearts: {
    sdk: chatSdk, base: CHAT_API_BASE, route: chat,
    label: '华为云码道临时访问凭据',
    prompts: [password('accessKey', '临时 Access Key ID'), password('secretKey', '临时 Secret Access Key'), password('securityToken', 'Security Token')],
    key({ accessKey, secretKey, securityToken }) {
      if (![accessKey, secretKey, securityToken].every(v => typeof v === 'string' && v.trim())) return ''
      return JSON.stringify({ accessKey: accessKey.trim(), secretKey: secretKey.trim(), securityToken: securityToken.trim() })
    },
    async list(key) {
      const headers = await huaweiHeaders(key, 'GET', SNAP_MODEL_BUILTIN_URL, new Uint8Array())
      const response = await fetch(SNAP_MODEL_BUILTIN_URL, { ...catalogRequest(), headers })
      const rows = await readList(response, json => json?.builtinModels)
      const seen = new Set()
      return rows.map(m => parseModelInfo(m, seen)).filter(Boolean).map(m => {
        const row = configModel(m)
        if (m.output) row.limit.output = m.output
        return [m.id, row]
      })
    },
    async send(key, request, headers) {
      const body = new Uint8Array(await request.arrayBuffer())
      const signed = await huaweiHeaders(key, 'POST', request.url, body)
      for (const [name, value] of signed) headers.set(name, value)
      return fetch(request.url, { method: 'POST', headers, body, signal: request.signal, redirect: 'error', credentials: 'omit' })
    },
  },
}

function modelKey(auth) {
  return auth?.type === 'api' && typeof auth.key === 'string' ? auth.key : ''
}

export function withModelAccess(wallet, id) {
  const source = sources[id]
  const account = wallet.auth
  return {
    ...wallet,
    async config(config) {
      await wallet.config(config)
      Object.assign(config.provider[id], { npm: source.sdk, api: source.base })
    },
    provider: { id, async models(_provider, { auth } = {}) {
      const key = modelKey(auth)
      if (!key) return {}
      return Object.fromEntries((await source.list(key)).filter(([model]) => model).map(([model, row]) => {
        const image = row.modalities?.input?.includes('image') === true
        return [model, {
          ...row, id: model, providerID: id, api: { id: model, npm: source.sdk, url: source.base },
          capabilities: row.capabilities ?? { reasoning: row.reasoning === true, toolcall: row.tool_call === true,
            attachment: image, input: { text: true, image }, output: { text: true } },
        }]
      }))
    } },
    auth: {
      ...account,
      modelAccess: { type: 'credential', method: account.methods.length },
      methods: [...account.methods, {
        type: 'api', keyless: true, label: source.label, prompts: source.prompts,
        async authorize(inputs = {}) {
          const key = source.key ? source.key(inputs) : String(inputs.modelKey ?? '').trim()
          if (!key) return { type: 'failed', error: '请填写完整的模型凭据' }
          try {
            const rows = await source.list(key)
            return rows.some(([id]) => id) ? { type: 'success', key } : { type: 'failed', error: '该凭据没有可用模型' }
          } catch (error) {
            return { type: 'failed', error: error.message?.startsWith('模型目录返回 HTTP ') ? error.message : '无法读取该凭据的模型目录' }
          }
        },
      }],
      async loader(getAuth) {
        const key = modelKey(await getAuth())
        if (!key) throw new Error('请先添加该来源的模型凭据')
        return { baseURL: source.base, apiKey: 'loongpass', async fetch(input, init) {
          const request = new Request(input, init)
          if (request.method !== 'POST' || request.url !== source.base + source.route) throw new Error('模型请求地址与授权来源不匹配')
          const headers = new Headers({ 'content-type': 'application/json' })
          if (request.headers.has('accept')) headers.set('accept', request.headers.get('accept'))
          if (source.send) return source.send(key, request, headers)
          headers.set('authorization', 'Bearer ' + key)
          return fetch(new Request(request, { headers, redirect: 'error', credentials: 'omit' }))
        } }
      },
      async usage(getAuth, ...args) {
        return modelKey(await getAuth()) ? { windows: [] } : account.usage(getAuth, ...args)
      },
      async checkinStatus(getAuth, ...args) {
        return modelKey(await getAuth()) ? { outcome: 'inactive' } : account.checkinStatus(getAuth, ...args)
      },
      async checkin(getAuth, ...args) {
        return modelKey(await getAuth()) ? { outcome: 'inactive' } : account.checkin(getAuth, ...args)
      },
    },
  }
}
