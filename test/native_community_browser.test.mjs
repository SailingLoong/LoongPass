import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openBrowser } from '../runtime/providers/community/browser.mjs'
import { runAccountAction } from '../runtime/providers/community/page.mjs'
import { bailu } from '../runtime/providers/community/bailu.mjs'
import { lingxi } from '../runtime/providers/community/lingxi.mjs'

const candidates = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
  : [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map(p => join(p, 'Microsoft/Edge/Application/msedge.exe'))
const executable = candidates.find(p => existsSync(p))
const run = executable ? test : test.skip
const asPage = adapter => '(...args) => (' + runAccountAction.toString() + ')((' + adapter.toString() + '), ...args)'

run('in-browser receipts survive restart in the saved account and stay isolated from another account', async () => {
  let posted = 0
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10)
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const path = new URL(req.url).pathname
    let uid = /fixture=(a|b)/.exec(req.headers.get('cookie') ?? '')?.[1]
    if (path === '/login/a' || path === '/login/b') {
      uid = path.slice(-1)
      return new Response('signed in', { headers: { 'Set-Cookie': 'fixture=' + uid + '; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict' } })
    }
    if (path === '/origin') return new Response('<html>account</html>', { headers: { 'Content-Type': 'text/html' } })
    if (!uid) return new Response(null, { status: 401 })
    if (path === '/auth/') {
      const data = { seed: uid + '@example.test', code: { planRemain: 250, addonTokens: 9500 },
        api: { usedEff: 12000, quotaEff: 50000 }, claims: [{ id: 'checkin', claimed: false }, { id: 'anthropic', claimed: true }] }
      return new Response('<script>var S = ' + JSON.stringify(data) + ';/* unrelated script */</script>', { headers: { 'Content-Type': 'text/html' } })
    }
    const envelope = data => Response.json({ result: 'ok', data })
    if (path.endsWith('/profile')) return envelope({ id: uid, name: '账户 ' + uid })
    if (path.endsWith('/tasks')) return envelope({ tasks: [{ task_key: 'daily_check_in', status: posted ? 'claimed' : 'claimable' }] })
    if (path.endsWith('/claim') && req.method === 'POST' && uid === 'a') {
      posted++
      return envelope({ reward_amount: 100 })
    }
    return new Response(null, { status: 404 })
  } })
  const origin = server.url.origin, origins = [origin], dir = await mkdtemp(join(tmpdir(), 'loongpass-browser-receipts-'))
  let browser
  const open = async name => {
    const profile = join(dir, name)
    await mkdir(profile, { recursive: true, mode: 0o700 })
    return openBrowser(profile, false, undefined, executable)
  }
  const action = asPage(lingxi)
  try {
    browser = await open('one')
    await browser.navigate(origin + '/login/a')
    const first = await browser.waitFor(origins, action, ['identity'], 8000, r => Boolean(r?.uid))
    expect(first).toMatchObject({ uid: 'a', name: '账户 a', origin })
    expect(Object.keys(first).sort()).toEqual(['name','origin','uid'])
    await browser.close()
    browser = await open('one')
    await browser.navigate(origin + '/origin')
    const state = await browser.waitFor(origins, action, ['observe','a'], 8000)
    expect(state).toEqual({ outcome: 'claimable', scope: 'daily_check_in/' + today })
    expect(await browser.evaluate(['https://another.invalid'], action, ['identity'])).toBeNull()
    expect((await browser.evaluate(origins, action, ['claim','a','past'])).dispatched).toBe(false)
    expect(await browser.evaluate(origins, action, ['claim','b',state.scope])).toEqual({ error: 'authorization_required' })
    expect(posted).toBe(0)
    expect(await browser.evaluate(origins, action, ['claim','a',state.scope])).toEqual({
      outcome: 'claimed', scope: state.scope, credit: 100, unit: '智点',
    })
    expect((await browser.evaluate(origins, action, ['claim','a',state.scope])).outcome).toBe('done')
    expect(posted).toBe(1)
    const wallet = await browser.evaluate(origins, asPage(bailu), ['usage','a@example.test'])
    expect(wallet.windows).toEqual([
      { name: '白鹿编码', unit: '编码 Credits', balance: 259.5 }, { name: '通用 API', unit: 'tokens', balance: 38000 },
    ])
    expect((await browser.evaluate(origins, asPage(bailu), ['observe','a@example.test'])).outcome).toBe('claimable')
    await browser.close()
    browser = await open('two')
    await browser.navigate(origin + '/origin')
    expect(await browser.waitFor(origins, action, ['identity'], 8000)).toEqual({ error: 'authorization_required' })
  } finally {
    await browser?.close()
    server.stop(true)
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
}, 90_000)

test('openBrowser separates cold startup timeout from regular RPC timeouts', async () => {
  if (process.platform === 'win32') return
  const dir = await mkdtemp(join(tmpdir(), 'loongpass-browser-startup-'))
  const fake = join(dir, 'fake-browser.sh')
  await Bun.write(fake, `#!/bin/sh
exec "${process.execPath}" -e '
const fs = require("node:fs");
const input = fs.createReadStream(null, { fd: 3 });
const output = fs.createWriteStream(null, { fd: 4 });
let buf = "";
input.on("data", chunk => {
  buf += chunk.toString("utf8");
  let idx;
  while ((idx = buf.indexOf("\\0")) !== -1) {
    const req = JSON.parse(buf.slice(0, idx));
    buf = buf.slice(idx + 1);
    const reply = result => output.write(JSON.stringify({ id: req.id, result }) + "\\0");
    if (req.method === "Target.getTargets") {
      setTimeout(() => reply({ targetInfos: [{ type: "page", url: "about:blank", targetId: "t1" }] }), 180);
    } else if (req.method === "Target.attachToTarget") {
      reply({ sessionId: "s1" });
    } else if (req.method === "Page.navigate") {
      setTimeout(() => reply({}), 250);
    } else if (req.method === "Browser.close") {
      reply({});
      setTimeout(() => process.exit(0), 10);
    }
  }
});
' "$@"
`)
  const { chmod } = await import('node:fs/promises')
  await chmod(fake, 0o755)
  let browser
  try {
    // Startup (180ms) exceeds rpcTimeoutMs (80ms) but fits startupTimeoutMs (1500ms).
    browser = await openBrowser(dir, false, undefined, fake, { startupTimeoutMs: 1500, rpcTimeoutMs: 80 })
    // Regular RPC (250ms) must still honor rpcTimeoutMs (80ms).
    await expect(browser.navigate('https://example.invalid')).rejects.toThrow('浏览器响应超时')
    await browser.close()
    browser = undefined
    // Startup (180ms) exceeding startupTimeoutMs (60ms) must time out promptly.
    await expect(
      openBrowser(dir, false, undefined, fake, { startupTimeoutMs: 60, rpcTimeoutMs: 1500 }),
    ).rejects.toThrow('浏览器响应超时')
  } finally {
    await browser?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
  }
})

