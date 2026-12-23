// Regression from the native routing trace and free-window contracts.
import { expect, test } from 'bun:test';
import { appendFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('WorkBuddy preserves a routed reset when the saved account differs only in case', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-usage-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal: { routingRefusalRows, freeWindowOf } } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    const account = 'mixed-CASE@example.COM';
    const now = Date.parse('2026-11-02T12:30:00+08:00');
    const trace = JSON.stringify({
      time: '2026-11-02T12:00:00+08:00',
      order: [{ id:'wb-me', provider:'workbuddy-ai', who:'Mixed-Case@Example.com' }],
      tries: [{ id:'wb-me', provider:'workbuddy-ai', model:'deepseek-v4.1-flash', status:429,
        start:'2026-11-02T12:00:01+08:00', error:'reset at 2026-11-02 19:17:02 UTC+8',
        rest:{ by:'resets', key:'workbuddy-ai@mixed-case@example.com/deepseek-v4.1-flash', until:'2026-11-02T19:17:02+08:00' } }],
    });
    const refused = await routingRefusalRows('', false, now, account, undefined, trace);
    expect(refused).toHaveLength(1);
    const answered = { provider:'workbuddy-ai', providerAccount:account, model:'deepseek-v4.1-flash',
      t:'2026-11-02T02:00:00+08:00', status:200, in:1, cache_read:0, out:0 };
    const window = freeWindowOf([answered, ...refused], account, now);
    expect(window).toMatchObject({ refused:true, used:100, resetsAt:'2026-11-02T11:17:02.000Z' });
    expect(window.amount).toBeUndefined();
    expect(window.limit).toBeUndefined();
    expect(window.aside).toBeUndefined();
    // A sibling account cannot inherit that reset.
    expect(freeWindowOf(refused, 'another@example.invalid', now)).toBeNull();
  } finally {
    await rm(directory, { recursive:true, force:true });
  }
});

// WorkBuddy 0.2.57 reads magpie's usage ledger once for every account and, when calls are appended,
// reads on from where it stopped. The free window read that way must count the same absolute tokens
// as the whole ledger, for each account.
test('WorkBuddy counts the same free window from a ledger it reads on as from the whole ledger', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-ledger-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    const ledger = join(directory, 'usage.jsonl');
    const mine = 'ledger@example.invalid', theirs = 'other@example.invalid';
    const t0 = Date.parse('2026-11-02T02:00:00Z'), now = t0 + 30 * 60_000;
    const call = (minutes, tokens, account) => JSON.stringify({ provider: 'workbuddy-ai', providerAccount: account,
      model: 'deepseek-v4.1-flash', t: new Date(t0 + minutes * 60_000).toISOString(), status: 200, in: tokens, cache_read: 0, out: 0 });
    const windowOf = async (account) => {
      const rows = await _internal.freeWindowRows(account, now, directory, {}, join(directory, 'nohome'));
      return _internal.freeWindowOf(rows, account, now);
    };
    const { cap } = _internal.FREE_WINDOW_AI;
    await writeFile(ledger, [call(0, 1000, mine), call(1, 2000, theirs), call(2, 3000, mine)].join('\n') + '\n');
    const reads = { ..._internal.ledgerReads };
    expect(await windowOf(mine)).toMatchObject({ amount: 4000, used: (100 * 4000) / cap, limit: cap, resetsAt: new Date(t0 + _internal.FREE_WINDOW_SPAN).toISOString() });
    // The other account's window comes from the same read of the ledger.
    expect(await windowOf(theirs)).toMatchObject({ amount: 2000, used: (100 * 2000) / cap });
    expect(_internal.ledgerReads.count).toBe(reads.count + 1);
    expect(_internal.ledgerReads.appended).toBe(reads.appended);
    // Calls appended since are read on, and each window counts them exactly.
    await appendFile(ledger, [call(3, 500, mine), call(4, 250, theirs)].join('\n') + '\n');
    expect(await windowOf(mine)).toMatchObject({ amount: 4500, used: (100 * 4500) / cap });
    expect(await windowOf(theirs)).toMatchObject({ amount: 2250, used: (100 * 2250) / cap });
    expect(_internal.ledgerReads.count).toBe(reads.count + 1);
    expect(_internal.ledgerReads.appended).toBe(reads.appended + 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('WorkBuddy ignores unrelated Magpie ledgers even with a matching account label', async () => {
  const directory = await mkdtemp(join(tmpdir(),'loongpass-workbuddy-external-'));
  try {
    const { mkdir } = await import('node:fs/promises');
    const { _internal } = await import(pathToFileURL(resolve('runtime/vendor/plugins/workbuddy/index.mjs')).href);
    const user = 'fixture@example.invalid';
    const profile = join(directory,'external');
    const paths = [join(profile,'magpie'),join(profile,'.config','magpie')];
    const now = Date.now();
    for (const path of paths) {
      await mkdir(path,{recursive:true});
      await writeFile(join(path,'usage.jsonl'), JSON.stringify({provider:'workbuddy-ai',providerAccount:user,
        model:'deepseek-v4.1-flash',status:200,in:500,t:new Date(now-500).toISOString()}) + '\n');
    }
    const before = _internal.ledgerReads.count;
    expect(await _internal.freeWindowRows(user,now,directory,{XDG_CONFIG_HOME:profile},profile)).toBeNull();
    expect(_internal.ledgerReads.count).toBe(before);
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});

// WorkBuddy 0.2.80: a spent Credits window names the free models it leaves out (notModels). The
// usage read takes their list from the account's cached copy and keeps the last one it read for a
// day when /v3/config fails for a moment; before, one failed poll dropped the exclusions and the
// free models drew on the credits in the card. The window's figures are the meter's throughout.
test('WorkBuddy keeps a spent credit window\'s free-model exclusions through a momentary model-list failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-spare-'));
  const realFetch = globalThis.fetch, realNow = Date.now;
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { WorkBuddyAIAuthPlugin } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    // One model free at any hour; then the same list with nothing free.
    const free = { agents: [{ name: 'cli', models: ['deepseek-v4.1-flash', 'hy4'] }],
      models: [{ id: 'deepseek-v4.1-flash', name: 'Deepseek-V4.1-Flash', credits: 'x0.00' }, { id: 'hy4', credits: 'x0.50' }] };
    const paid = { agents: [{ name: 'cli', models: ['deepseek-v4.1-flash'] }], models: [{ id: 'deepseek-v4.1-flash', credits: 'x0.03' }] };
    let config = free, configCalls = 0;
    globalThis.fetch = async url => {
      const path = new URL(String(url)).pathname;
      if (path === '/billing/meter/get-user-resource-summary') return Response.json({ code: 0, msg: 'ok',
        data: { IsPaidUser: false, Packages: [{ CycleTotalCapacity: '560', CycleUsedCapacity: '560' }] } });
      if (path === '/v3/config') { configCalls++; return config ? Response.json({ code: 0, msg: 'ok', data: config }) : new Response('busy', { status: 503 }); }
      return new Response('', { status: 404 });
    };
    const usage = (await WorkBuddyAIAuthPlugin({ client: {} })).auth.usage;
    const auth = { type: 'oauth', access: 'a', refresh: 'r', expires: Date.parse('2100-01-01T00:00:00Z'), uid: 'u-spare', domain: 'www.workbuddy.ai' };
    const credits = async () => (await usage(async () => auth)).windows[0];
    // The list is read once, and the spent window leaves the free model out.
    expect(await credits()).toMatchObject({ name: 'Credits', used: 100, display: '560 / 560', amount: 560, limit: 560, unit: 'credits', notModels: ['deepseek-v4.1-flash'] });
    expect(configCalls).toBe(1);
    // Within the list's minute nothing is asked again, failing or not.
    config = null;
    expect((await credits()).notModels).toEqual(['deepseek-v4.1-flash']);
    expect(configCalls).toBe(1);
    // Past it the list is asked for; a momentary failure keeps the last one this account read.
    Date.now = () => realNow() + 120_000;
    expect(await credits()).toMatchObject({ used: 100, amount: 560, limit: 560, notModels: ['deepseek-v4.1-flash'] });
    expect(configCalls).toBe(2);
    // A day without a good read counts every model again, as a read that never worked does.
    Date.now = () => realNow() + 25 * 3600_000;
    const stale = await credits();
    expect(stale).toMatchObject({ used: 100, amount: 560, limit: 560 });
    expect(stale.notModels).toBeUndefined();
    expect(configCalls).toBe(3);
    // A list that reads again replaces the one kept.
    config = paid;
    Date.now = () => realNow() + 25 * 3600_000 + 120_000;
    const fresh = await credits();
    expect(fresh).toMatchObject({ used: 100, amount: 560, limit: 560 });
    expect(fresh.notModels).toBeUndefined();
    expect(configCalls).toBe(4);
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

// An enterprise account's credits are the enterprise meter's (196.13 of 2000, by the meter's own
// figures); their window takes the same list, and keeps its exclusions the same way.
test('WorkBuddy keeps an enterprise credit window\'s free-model exclusions through a momentary model-list failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-enterprise-spare-'));
  const realFetch = globalThis.fetch, realNow = Date.now;
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { WorkBuddyAuthPlugin } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    let configCalls = 0;
    globalThis.fetch = async url => {
      const path = new URL(String(url)).pathname;
      const ok = data => Response.json({ code: 0, msg: 'OK', data });
      if (path === '/billing/meter/get-user-resource-summary') return ok({ Packages: [], IsPaidUser: false });
      if (path === '/billing/meter/get-enterprise-user-usage') return ok({ credit: 196.13, limitNum: 2000,
        cycleStartTime: '2026-10-08 00:00:00', cycleEndTime: '2026-11-08 23:59:59', cycleResetTime: '2026-11-09 00:00:00' });
      if (path === '/v3/config') {
        configCalls++;
        return configCalls === 1 ? ok({ agents: [{ name: 'cli', models: ['deepseek-v4.1-flash'] }], models: [{ id: 'deepseek-v4.1-flash', credits: 'x0.00' }] })
          : new Response('busy', { status: 503 });
      }
      return new Response('', { status: 404 });
    };
    const usage = (await WorkBuddyAuthPlugin({ client: {} })).auth.usage;
    const auth = { type: 'oauth', access: 'ent', refresh: 'r', expires: Date.parse('2100-01-01T00:00:00Z'), uid: 'u9', domain: 'www.workbuddy.cn', enterpriseId: 'ent-1' };
    const credits = async () => (await usage(async () => auth)).windows[0];
    // 196.13 of 2000 used, as the meter counts it.
    expect(await credits()).toMatchObject({ amount: 196.13, limit: 2000, notModels: ['deepseek-v4.1-flash'] });
    expect((await credits()).used).toBeCloseTo((100 * 196.13) / 2000, 10);
    expect(configCalls).toBe(1);
    // Past the list's minute a failed read keeps the last list's exclusions; the figures are the meter's.
    Date.now = () => realNow() + 120_000;
    expect(await credits()).toMatchObject({ amount: 196.13, limit: 2000, notModels: ['deepseek-v4.1-flash'] });
    expect(configCalls).toBe(2);
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

// WorkBuddy 0.2.84 (magpie-plugins#2877): WorkBuddy AI's window for deepseek-v4.1-flash, which its
// credit meter doesn't show, is about 50M tokens a day since 2026-12-15, half of October's 1e8. Four
// Free accounts were refused in 26 windows at 48,704,640 to 50,457,810 tokens. The window counts in +
// cache_read + out; the card's figures are absolute.
test('WorkBuddy AI\'s free-model window is counted against the 50M tokens accounts are refused at', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-ai-cap-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal: { freeWindowOf, FREE_WINDOW_AI } } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    expect(FREE_WINDOW_AI).toMatchObject({ provider: 'workbuddy-ai', model: 'deepseek-v4.1-flash', cap: 50_000_000, short: '~50M', unit: '' });
    const account = 'me@example.invalid', now = Date.parse('2026-12-22T16:53:54+08:00');
    const row = (inTokens, cacheRead, out) => ({ provider: 'workbuddy-ai', providerAccount: account, model: 'deepseek-v4.1-flash',
      t: '2026-12-22T14:20:08+08:00', status: 200, in: inTokens, cache_read: cacheRead, out });
    const window = (...rows) => freeWindowOf(rows, account, now);
    const shape = { name: 'deepseek-v4.1-flash tokens (est.)', limit: 50_000_000, unit: '', resetsAt: '2026-12-23T06:20:08.000Z', span: 86400,
      models: ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg'], aside: true };
    // 1,000,000 in, 3,600,000 cache read and 3,000,000 out: 7,600,000 tokens, 15.2% of 50,000,000
    expect(await window(row(1_000_000, 3_600_000, 3_000_000))).toEqual({ ...shape, amount: 7_600_000, used: 15.2, display: '7.6M / ~50M' });
    // the smallest, the first and the largest of what the four accounts had spent when refused:
    // 100 × tokens / 50,000,000 each, and a sum over the cap is still only the sum, shown full
    expect(await window(row(1_000_000, 37_704_640, 10_000_000))).toEqual({ ...shape, amount: 48_704_640, used: 97.40928, display: '48.7M / ~50M' });
    expect(await window(row(1_000_000, 48_311_179, 0))).toEqual({ ...shape, amount: 49_311_179, used: 98.622358, display: '49.3M / ~50M' });
    expect(await window(row(1_000_000, 49_457_810, 0))).toEqual({ ...shape, amount: 50_457_810, used: 100, display: '50.5M / ~50M' });
    expect(await window(row(47_701_367, 0, 0))).toEqual({ ...shape, amount: 47_701_367, used: 95.402734, display: '47.7M / ~50M' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
