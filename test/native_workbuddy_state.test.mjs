// WorkBuddy 0.2.55 keeps what a run learned of a chat's bytes in a state file. LoongPass names
// that file inside its private runtime directory (PluginRuntime.start), so the pinned plugin must
// keep to that name and write nothing under the home or data directory another host also uses.
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const plugin = pathToFileURL(resolve('runtime/vendor/plugins/workbuddy/index.mjs')).href
// Where the plugin would keep its state on its own: the data directory, and the home
// directory's share folder on macOS and Linux or local application data on Windows.
const ownPlaces = (data, home) => [
  join(data, 'opencode-workbuddy-auth'),
  join(home, '.local', 'share', 'opencode-workbuddy-auth'),
  join(data, 'local', 'opencode-workbuddy-auth'),
]

test('the WorkBuddy plugin keeps its chat state where LoongPass names it and nowhere else', async () => {
  const root = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-state-'))
  const home = join(root, 'home'), data = join(root, 'data'), state = join(root, 'private', 'workbuddy-state.json')
  const run = () => {
    // The host runs without NODE_ENV=test, under which the plugin keeps no file at all.
    const child = spawnSync(process.execPath, ['-e', `await import(${JSON.stringify(plugin)}); process.exit(0)`], {
      cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, NODE_ENV: 'production', HOME: home, USERPROFILE: home, XDG_DATA_HOME: data,
        LOCALAPPDATA: join(data, 'local'), OPENCODE_WORKBUDDY_STATE: state },
    })
    return child.status ?? child.signal
  }
  try {
    expect(run()).toBe(0)
    const first = JSON.parse(await readFile(state, 'utf8'))
    expect(first.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(first.sites).toEqual({})
    if (process.platform !== 'win32') expect((await stat(state)).mode & 0o777).toBe(0o600)
    for (const place of ownPlaces(data, home))
      expect(await stat(place).catch(error => error.code)).toBe('ENOENT')
    // A later run goes on with what the first kept.
    expect(run()).toBe(0)
    expect(JSON.parse(await readFile(state, 'utf8')).salt).toBe(first.salt)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
