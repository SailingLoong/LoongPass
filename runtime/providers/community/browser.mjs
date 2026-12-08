// Use a browser profile created by LoongPass. First-party actions run in an
// isolated JavaScript world on the product origin; the browser keeps the cookies.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

function executable() {
  const choices = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
       '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
    : [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
        .filter(Boolean).flatMap(dir => [
          join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        ])
  const file = choices.find(path => existsSync(path))
  if (!file) throw new Error('请先安装 Chrome 或 Microsoft Edge，再连接账号。')
  return file
}

export async function openBrowser(
  profile,
  visible,
  signal,
  browserPath = executable(),
  { startupTimeoutMs = 45000, rpcTimeoutMs = 15000 } = {},
) {
  const args = ['--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-session-crashed-bubble', '--disable-background-mode',
    '--user-data-dir=' + profile, ...(visible ? [] : ['--headless']), 'about:blank']
  const child = spawn(browserPath, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const [input, output] = child.stdio.slice(3)
  const pending = new Map()
  let serial = 0, buffer = '', ended = false
  function rejectAll() {
    ended = true
    for (const call of pending.values()) call.reject(new Error('浏览器已关闭'))
    pending.clear()
  }
  const exited = new Promise(resolve => {
    child.once('close', resolve)
    child.once('error', resolve)
  }).then(rejectAll)
  input.on('error', rejectAll)
  output.on('error', rejectAll)
  output.setEncoding('utf8')
  output.on('data', chunk => {
    buffer += chunk
    let end
    while ((end = buffer.indexOf('\0')) !== -1) {
      const message = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      let reply
      try { reply = JSON.parse(message) } catch { continue }
      const waiter = pending.get(reply.id)
      if (!waiter) continue
      pending.delete(reply.id)
      if (reply.error) waiter.reject(new Error('浏览器页面已改变'))
      else waiter.resolve(reply.result)
    }
  })
  function send(method, params = {}, sessionId, timeoutMs = rpcTimeoutMs) {
    if (ended || signal?.aborted) return Promise.reject(new Error('浏览器操作已取消'))
    const id = ++serial
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('浏览器响应超时'))
      }, timeoutMs)
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value) },
        reject: error => { clearTimeout(timer); reject(error) },
      })
      input.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
    })
  }
  const abort = () => child.kill()
  signal?.addEventListener('abort', abort, { once: true })
  async function close() {
    signal?.removeEventListener('abort', abort)
    if (!ended) {
      const kill = setTimeout(abort, 2000)
      const force = setTimeout(() => { if (!ended) child.kill('SIGKILL') }, 5000)
      try {
        await send('Browser.close', {}, undefined, 2000).catch(abort)
        await exited
      } finally {
        clearTimeout(kill)
        clearTimeout(force)
      }
    }
  }
  try {
    const { targetInfos } = await send('Target.getTargets', {}, undefined, startupTimeoutMs)
    const target = targetInfos.find(info => info.type === 'page' && info.url === 'about:blank')
    const targetId = target?.targetId ?? (await send('Target.createTarget', { url: 'about:blank' })).targetId
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const page = (method, params) => send(method, params, sessionId)
    return {
      close,
      async navigate(url) { await page('Page.navigate', { url }) },
      async evaluate(origins, functionText, args) {
        const { frameTree } = await page('Page.getFrameTree')
        const origin = new URL(frameTree.frame.url).origin
        if (!origins.includes(origin)) return null
        const { executionContextId } = await page('Page.createIsolatedWorld', {
          frameId: frameTree.frame.id, worldName: 'LoongPass',
        })
        // Also check inside that world in case navigation raced getFrameTree.
        const expression = 'location.origin === ' + JSON.stringify(origin) + ' ? (' +
          functionText + ')(...' + JSON.stringify(args) + ') : null'
        const result = await page('Runtime.evaluate', {
          contextId: executionContextId, expression, awaitPromise: true, returnByValue: true,
        })
        if (result.exceptionDetails) throw new Error('未能读取官方页面的账号信息')
        return result.result?.value
      },
      async waitFor(origins, fn, args, timeoutMs, accept = Boolean) {
        const end = Date.now() + timeoutMs
        do {
          if (ended || signal?.aborted) throw new Error('浏览器已关闭')
          const result = await this.evaluate(origins, fn, args).catch(() => null)
          if (accept(result)) return result
          await delay(1500, undefined, { signal })
        } while (Date.now() < end)
        throw new Error('请在官方页面完成登录后重试')
      },
    }
  } catch (error) { await close(); throw error }
}
