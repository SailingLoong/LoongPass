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

// WorkBuddy 0.2.88: the lists behind the card (the paid and free packages and the model list) stand
// for half an hour for a read magpie makes by itself (timed), which then asks for the resource
// summary alone. Any other read, LoongPass's among them, asks for the packages each time and for
// the model list when its minute is over. The card's dated packages (creditBatches, LoongPass's
// credit ledger) come from the lists as last read for a timed one, and a check-in found already
// done (0.2.90) has the next read ask for all of them again: its credits are a package of their own.
test('WorkBuddy asks a timed read for the summary alone while its lists are under half an hour old, and dates the packages it kept', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-timed-'));
  const realFetch = globalThis.fetch, realNow = Date.now;
  const SUMMARY = '/billing/meter/get-user-resource-summary', PAID = '/billing/meter/get-user-resource-paid-packages';
  const FREE = '/billing/meter/get-user-resource-free-packages', CONFIG = '/v3/config';
  const STATUS = '/v2/billing/meter/checkin-activity-status';
  const PLAN = 'TCACA_code_002_AkiJS3ZHF5';
  // 2027-01-15T00:00:00+08:00: when the package's credits are lost
  const ends = Date.parse('2027-01-15T00:00:00+08:00');
  const start = Date.parse('2026-12-26T12:00:00+08:00'), minute = 60_000;
  let clock = start;
  const reads = [];
  Date.now = () => clock;
  globalThis.fetch = async url => {
    const path = new URL(String(url instanceof Request ? url.url : url)).pathname;
    reads.push(path);
    const ok = data => Response.json({ code: 0, msg: 'OK', data });
    if (path === SUMMARY) return ok({ IsPaidUser: false, Packages: [{ PackageCode: PLAN, CycleTotalCapacity: '560', CycleUsedCapacity: '100' }] });
    if (path === PAID) return ok({ TotalCount: 1, Accounts: [{ PackageCode: PLAN, CycleCapacitySizePrecise: '560', CycleCapacityRemainPrecise: '460',
      Status: 0, ResourceId: 'pack-1', DeductionEndTime: ends }] });
    if (path === FREE) return ok({ TotalCount: 0, Accounts: [] });
    if (path === CONFIG) return ok({ agents: [{ name: 'cli', models: ['deepseek-v4.1-flash'] }], models: [{ id: 'deepseek-v4.1-flash', credits: 'x0.00' }] });
    if (path === STATUS) return ok({ active: true, today_checked_in: true, today_credit: 12.5 });
    return new Response('', { status: 404 });
  };
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { WorkBuddyAIAuthPlugin, _internal } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    expect(_internal.LISTS_KEPT).toBe(30 * 60_000);
    const hooks = await WorkBuddyAIAuthPlugin({ client: { auth: { set: async () => {} }, app: { log: async () => {} } } });
    const auth = { type: 'oauth', access: 'timed-access', refresh: 'timed-refresh', expires: Date.parse('2100-01-01T00:00:00Z'), uid: 'uid-timed', domain: 'www.workbuddy.ai' };
    const read = async (options) => { reads.length = 0; const out = await hooks.auth.usage(async () => auth, 'workbuddy-ai', options); return { out, asked: [...reads] }; };
    // the package as the card dates it: 560 issued, 460 left
    const dated = [{ id: 'pack-1', at: '2027-01-14T16:00:00.000Z', unit: 'credits', issued: 560, remaining: 460 }];
    // LoongPass's read (no timed): the summary and the three lists
    const first = await read({ signal: new AbortController().signal });
    expect(first.asked).toEqual([SUMMARY, PAID, FREE, CONFIG]);
    expect(first.out.windows[0]).toMatchObject({ name: 'Credits', amount: 100, limit: 560 });
    expect(first.out.creditBatches).toEqual(dated);
    // the same minute: the packages again, the model list standing for its minute
    expect((await read({})).asked).toEqual([SUMMARY, PAID, FREE]);
    clock = start + 2 * minute;
    expect((await read({})).asked).toEqual([SUMMARY, PAID, FREE, CONFIG]);
    // a read magpie makes by itself: the summary alone, within the half hour, the card as it was
    for (const minutes of [0, 10, 29]) {
      clock = start + (2 + minutes) * minute;
      const timed = await read({ timed: true });
      expect(timed.asked).toEqual([SUMMARY]);
      expect(timed.out.windows[0]).toMatchObject({ name: 'Credits', amount: 100, limit: 560 });
      expect(timed.out.creditBatches).toEqual(dated);
    }
    // past it everything is read again
    clock = start + 33 * minute;
    expect((await read({ timed: true })).asked).toEqual([SUMMARY, PAID, FREE, CONFIG]);
    // a check-in status that finds the day done is a good answer of the account's, and has the
    // lists read again: the credits it gave are a package of their own
    const site = _internal.SITES['workbuddy-ai'];
    expect(await hooks.auth.checkinStatus(async () => auth)).toMatchObject({ outcome: 'done', credit: 12.5 });
    expect(_internal.answeredAt.get(`${site.id}\n${_internal.invalidKey(auth)}`)).toMatchObject({ what: 'a check-in' });
    expect((await read({ timed: true })).asked).toEqual([SUMMARY, PAID, FREE, CONFIG]);
    expect((await read({ timed: true })).asked).toEqual([SUMMARY]);
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
    await rm(directory, { recursive: true, force: true });
  }
});

// WorkBuddy 0.2.87 (magpie-plugins#2877's second window): WorkBuddy AI has an estimated window for
// kimi-k3.2-flash too, about 25M tokens in five hours (eleven Free accounts were refused at
// 24,915,440 to 25,622,150). It is counted like deepseek's, in + cache_read + out from LoongPass's
// own ledger of the account's calls, on its model's rows alone, and is a card only while the day's
// model list still names the model free.
test('WorkBuddy AI\'s kimi-k3.2-flash window is counted against the 25M tokens of its five hours', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-kimi-cap-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal: { freeWindowOf, aiWindowApplies, KIMI_WINDOW_AI, AI_WINDOWS, FREE_WINDOW_AI } } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    expect(KIMI_WINDOW_AI).toEqual({
      provider: 'workbuddy-ai', model: 'kimi-k3.2-flash', aliases: [], cap: 25e6, span: 5 * 3600 * 1000,
      name: 'kimi-k3.2-flash tokens (est.)', refusedName: 'kimi-k3.2-flash tokens', short: '~25M', unit: '',
    });
    // each WorkBuddy AI window its own card, deepseek's first as before
    expect(AI_WINDOWS).toEqual([FREE_WINDOW_AI, KIMI_WINDOW_AI]);
    expect(FREE_WINDOW_AI.span).toBeUndefined();
    const account = 'me@example.invalid';
    const at = '2026-12-24T14:20:08+08:00';
    const row = (inTokens, cacheRead, out, over = {}) => ({ provider: 'workbuddy-ai', providerAccount: account, model: 'kimi-k3.2-flash',
      t: at, status: 200, in: inTokens, cache_read: cacheRead, out, ...over });
    const kimi = (...rows) => freeWindowOf(rows, account, Date.parse('2026-12-24T15:53:54+08:00'), KIMI_WINDOW_AI);
    // 14:20:08 in Beijing opens the window: it ends five hours on, at 19:20:08
    const shape = { name: 'kimi-k3.2-flash tokens (est.)', limit: 25_000_000, unit: '', resetsAt: '2026-12-24T11:20:08.000Z', span: 18000,
      models: ['kimi-k3.2-flash'], aside: true };
    // 1,000,000 in, 23,400,000 cache read and 515,440 out: 24,915,440 tokens, the least the accounts were refused at:
    // 100 × 24,915,440 / 25,000,000 = 99.66176
    expect(kimi(row(1_000_000, 23_400_000, 515_440))).toEqual({ ...shape, amount: 24_915_440, used: 99.66176, display: '24.9M / ~25M' });
    // the most: 100 × 25,622,150 / 25,000,000 = 102.4886, past 100 shown as 100 and the sum full
    expect(kimi(row(622_150, 25_000_000, 0))).toEqual({ ...shape, amount: 25_622_150, used: 100, display: '25.6M / ~25M' });
    // 2,000,000: 100 × 2,000,000 / 25,000,000 = 8
    expect(kimi(row(2_000_000, 0, 0))).toEqual({ ...shape, amount: 2_000_000, used: 8, display: '2.0M / ~25M' });
    // another model's rows don't count, in either window
    const deepseek = row(47_701_367, 0, 0, { model: 'deepseek-v4.1-flash' });
    expect(kimi(deepseek)).toBeNull();
    expect(freeWindowOf([row(1_000_000, 23_400_000, 515_440)], account, Date.parse('2026-12-24T15:53:54+08:00'))).toBeNull();
    // a request five hours after the first opens the next window, counted from itself
    const later = row(1_000_000, 0, 0, { t: '2026-12-24T19:25:00+08:00' });
    expect(freeWindowOf([row(1_000_000, 23_400_000, 515_440), later], account, Date.parse('2026-12-24T19:30:00+08:00'), KIMI_WINDOW_AI))
      .toEqual({ ...shape, amount: 1_000_000, used: 4, display: '1.0M / ~25M', resetsAt: '2026-12-24T16:25:00.000Z' });
    // past its end (19:20:08) the window is spent by nothing: a new one opens at the next request
    expect(freeWindowOf([row(1_000_000, 23_400_000, 515_440)], account, Date.parse('2026-12-24T19:21:08+08:00'), KIMI_WINDOW_AI)).toBeNull();
    // a refusal still in force is the card, with the reset WorkBuddy named: five hours after the first request
    const refused = row(0, 0, 0, { status: 429, t: '2026-12-24T19:10:00+08:00', err: 'kimi-k3.2-flash tokens exceeded; will reset at 2026-12-24 19:20:08 UTC+8' });
    expect(freeWindowOf([row(1_000_000, 23_400_000, 515_440), refused], account, Date.parse('2026-12-24T19:15:00+08:00'), KIMI_WINDOW_AI))
      .toEqual({ name: 'kimi-k3.2-flash tokens', used: 100, display: '', resetsAt: '2026-12-24T11:20:08.000Z', span: 18000, models: ['kimi-k3.2-flash'], refused: true });
    // a card only while the day's model list has the model free; with no list read it applies
    expect(aiWindowApplies(null, KIMI_WINDOW_AI)).toBe(true);
    expect(aiWindowApplies([{ id: 'kimi-k3.2-flash', free: true }], KIMI_WINDOW_AI)).toBe(true);
    expect(aiWindowApplies([{ id: 'kimi-k3.2-flash', free: false }], KIMI_WINDOW_AI)).toBe(false);
    expect(aiWindowApplies([{ id: 'deepseek-v4.1-flash', free: true }], KIMI_WINDOW_AI)).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// WorkBuddy 0.2.93: a WorkBuddy AI window that has ended reads 0, with no end, until the next request
// opens one. Before, its card went away between two windows, and what spends free quota before credits
// was told of no free tokens at the account. Only for an account that asked the model in the last day,
// as far back as a fresh read of the ledger is sure to reach. The China build's windows are routed
// cards of their own, and get none of it.
test("WorkBuddy AI's window that has ended reads 0 with no end, for an account that asked the model in the last day", async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loongpass-workbuddy-idle-'));
  try {
    const runtime = process.env.LOONGPASS_USAGE_RUNTIME ?? resolve('runtime');
    await cp(join(runtime, 'vendor/plugins/workbuddy'), join(directory, 'workbuddy'), { recursive: true });
    const { _internal } = await import(pathToFileURL(join(directory, 'workbuddy/index.mjs')).href);
    const { FREE_WINDOW_AI, KIMI_WINDOW_AI, FREE_WINDOW_SPAN } = _internal;
    const account = 'me@example.invalid';
    // deepseek's 24-hour window opens at 14:20 on the 24th and ends at 14:20 on the 25th; a request at
    // 13:20 on the 25th is still in it. kimi's five-hour window opens at 10:20 on the 25th and ends at 15:20.
    const hour = 3600_000, opened = Date.parse('2026-12-24T14:20:08+08:00');
    const row = (at, model) => ({ provider: 'workbuddy-ai', providerAccount: account, model, t: new Date(at).toISOString(), status: 200, in: 1_000_000, cache_read: 0, out: 0 });
    await writeFile(join(directory, 'usage.jsonl'), [
      row(opened, 'deepseek-v4.1-flash'), row(opened + 23 * hour, 'deepseek-v4.1-flash'), row(opened + 20 * hour, 'kimi-k3.2-flash'),
    ].map(r => JSON.stringify(r)).join('\n') + '\n');
    // 15:53 on the 25th: both windows have ended
    const now = opened + 25.5 * hour;
    expect(FREE_WINDOW_SPAN).toBe(24 * hour);
    const rowsOf = async (win) => _internal.freeWindowRows(account, now, directory, {}, join(directory, 'nohome'), win);
    const deepseek = await rowsOf(FREE_WINDOW_AI), kimi = await rowsOf(KIMI_WINDOW_AI);
    expect([deepseek.length, kimi.length]).toEqual([2, 1]);
    // no window is open: nothing is counted, as before
    expect(_internal.freeWindowOf(deepseek, account, now)).toBeNull();
    expect(_internal.freeWindowOf(kimi, account, now, KIMI_WINDOW_AI)).toBeNull();
    // and the card says 0 with no end made up: the next request opens the window
    expect(_internal.idleWindowOf(deepseek, account, now)).toEqual({
      name: 'deepseek-v4.1-flash tokens (est.)', used: 0, amount: 0, limit: 50_000_000, unit: '', display: '0 / ~50M', span: 86400,
      models: ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg'], aside: true,
    });
    expect(_internal.idleWindowOf(kimi, account, now, KIMI_WINDOW_AI)).toEqual({
      name: 'kimi-k3.2-flash tokens (est.)', used: 0, amount: 0, limit: 25_000_000, unit: '', display: '0 / ~25M', span: 18000,
      models: ['kimi-k3.2-flash'], aside: true,
    });
    // only an account that asked the model in the last day: kimi's row is a day old 19 hours on
    expect(_internal.idleWindowOf(deepseek, 'another@example.invalid', now)).toBeNull();
    expect(_internal.idleWindowOf(kimi, account, now + 19 * hour, KIMI_WINDOW_AI)).toBeNull();
    expect(_internal.idleWindowOf(deepseek, account, now + 22 * hour)).toBeNull();
    // a ledger that couldn't be read: no card, as no count
    expect(_internal.idleWindowOf(null, account, now)).toBeNull();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
