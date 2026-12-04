'use strict';

const { loadClient, createChecker, fakeCtx, memoryStorage } = require('./helpers/client.cjs');

const check = createChecker('FIRST SCREEN');
const { internals: T } = loadClient([
  'buildRoot',
  'buildUsage',
  'parseQuery',
  'relativeTime',
  'sessionItem',
  'bumpRecent',
  'readRecent',
  'USAGE_LIMIT',
]);

const ctx = fakeCtx();
const now = Date.now();
const catalog = [
  { sessionId: 's1', title: '登录改造', cwd: '/Users/mumu/code/api', at: now - 12 * 60000 },
  { sessionId: 's2', title: '缓存排查', cwd: '/Users/mumu/code/cache', at: now - 3 * 3600000 },
];
const workspaces = [{ workspaceId: 'w1', path: '/Users/mumu/code/api' }];

// Different weights on purpose: three bumps inside the same millisecond score
// identically, and ordering then depends on a tie-break rather than on use.
T.bumpRecent('session:s1');
T.bumpRecent('session:s1');
T.bumpRecent('session:s1');
T.bumpRecent('theme:dark');
T.bumpRecent('cmd:settings');
const recent = T.readRecent();

const root = (query, extra) =>
  T.buildRoot(ctx, 'zh', query, catalog, [], workspaces, recent, [], [], () => {}, {
    providers: [],
    extHits: [],
    config: { frecency: true, disabledProviders: [] },
    version: '',
    apply: () => {},
    ...extra,
  });

const first = root('', { parsed: T.parseQuery('') });
check.ok('sessions lead the first screen', first.some((r) => r.group === 'session'));
check.ok('system rows are folded away', !first.some((r) => r.group === 'system'));
check.ok('theme rows are folded away', !first.some((r) => r.group === 'theme'));
check.ok('one row holds everything else', first.filter((r) => r.key === 'more:all').length === 1);

const more = first.find((r) => r.key === 'more:all');
const parked = more.run().push.items;
check.ok('settings stay reachable', parked.some((r) => r.key === 'cmd:settings'));
check.ok('themes stay reachable', parked.some((r) => r.group === 'theme'));
check.ok('the badge matches the count', more.badge === String(parked.length), more.badge);

const switchWs = first.find((r) => r.key === 'more:workspace');
check.ok('workspaces get one entry point', !!switchWs);
check.ok('which opens a real panel', switchWs && switchWs.run().push.items.every((r) => r.group === 'workspace'));

check.ok('the recent band is capped at eight', first.filter((r) => r.group === 'recent').length <= 8);
check.ok('typing searches everything again', root('设置', { parsed: T.parseQuery('设置') }).some((r) => r.key === 'cmd:settings'));
check.ok('daily actions survive the fold', first.some((r) => r.key === 'cmd:new'));

// relative stamps
check.ok('minutes', T.relativeTime('zh', now - 12 * 60000) === '12 分钟前', T.relativeTime('zh', now - 12 * 60000));
check.ok('hours', T.relativeTime('zh', now - 5 * 3600000) === '5 小时前');
check.ok('yesterday', T.relativeTime('zh', now - 30 * 3600000) === '昨天');
check.ok('days', T.relativeTime('zh', now - 3 * 86400000) === '3 天前');
check.ok('just now', T.relativeTime('zh', now - 5000) === '刚刚');
check.ok('english', T.relativeTime('en', now - 12 * 60000) === '12m ago');
check.ok('missing timestamps stay quiet', T.relativeTime('zh', 0) === '');

const row = T.sessionItem(ctx, 'zh', catalog[0], { snippets: true });
check.ok('session rows lead with the stamp', row.sub.indexOf('12 分钟前') === 0, row.sub);
check.ok('and still show the path', row.sub.indexOf('api') > 0, row.sub);

// usage stats
const usage = T.buildUsage('zh');
check.ok('usage lists what was used', usage.length === 3, usage.map((r) => r.key));
check.ok('usage is weighted, not alphabetical', usage[0].key === 'usage:session:s1', usage[0].key);
check.ok('usage rows are actionable', usage.every((r) => typeof r.run === 'function'));
check.ok(
  'acting on a row refills the search box instead of replaying it',
  usage.every((r) => {
    const step = r.run();
    return step && typeof step.query === 'string' && step.query && !('push' in step) && !('status' in step);
  }),
  usage.map((r) => r.run()),
);
check.ok('usage shows counts', usage[0].badge === '3', usage[0].badge);

// The panel is a view over the frecency table. Letting its own rows be recorded
// would add a "usage:cmd:settings" entry every visit and slowly rank the panel
// above the commands it lists.
check.ok('usage rows are marked as derived', usage.every((r) => r.derived === true), usage.map((r) => r.derived));

// A key is not a label. bumpRecent stores the title the row showed, so the panel
// never has to print "cmd:settings" at someone.
T.bumpRecent('cmd:settings', '设置');
T.bumpRecent('theme:dark', '外观：深色');
const labelled = T.buildUsage('zh');
const byKey = (rows, key) => rows.find((r) => r.key === 'usage:' + key);
check.ok(
  'usage names rows the way the palette does',
  byKey(labelled, 'cmd:settings').title === '设置' && byKey(labelled, 'theme:dark').title === '外观：深色',
  labelled.map((r) => [r.key, r.title]),
);
check.ok(
  'an old record with no stored title falls back to its key',
  byKey(labelled, 'session:s1').title === 'session:s1',
  labelled.map((r) => [r.key, r.title]),
);
check.ok('and says so', byKey(labelled, 'session:s1').sub.indexOf('下次用它就会补上') >= 0, byKey(labelled, 'session:s1').sub);

// Records written before 0.13.2 carry no title at all: the panel looks the name
// up in the live catalogue, and only prints a key when nothing knows it.
const legacy = memoryStorage({
  'dsh-cmdk/recent': JSON.stringify({
    'cmd:settings': { count: 5, at: now },
    'session:s1': { count: 4, at: now },
    'ext:ghost:gone': { count: 1, at: now },
  }),
});
const legacyClient = loadClient(['buildUsage', 'usageTitles', 'buildActions', 'buildThemes', 'buildLanguages'], {
  storage: legacy,
});
const legacyLabels = legacyClient.internals.usageTitles(
  ctx,
  'zh',
  [{ sessionId: 's1', title: '登录改造', cwd: '/Users/mumu/code/api', at: now }],
  [],
  [],
  [],
);
const legacyRows = legacyClient.internals.buildUsage('zh', legacyLabels);
check.ok(
  'legacy records resolve through the catalogue',
  legacyRows.find((r) => r.key === 'usage:cmd:settings').title === '设置' &&
    legacyRows.find((r) => r.key === 'usage:session:s1').title === '登录改造',
  legacyRows.map((r) => [r.key, r.title]),
);
check.ok(
  'an unregistered provider still shows something usable',
  legacyRows.find((r) => r.key === 'usage:ext:ghost:gone').title === 'ext:ghost:gone',
  legacyRows.map((r) => r.title),
);
check.ok(
  'a record with no title and no catalogue entry is called out as stale',
  legacyRows.every((r) => (r.title === r.key.slice('usage:'.length)) === (r.sub.indexOf('下次用它就会补上') >= 0)),
  legacyRows.map((r) => [r.title, r.sub]),
);

// Ties must not fall back to Object.keys order: two rows bumped in the same
// millisecond used to swap places between runs.
const tie = memoryStorage({
  'dsh-cmdk/recent': JSON.stringify({
    'cmd:settings': { count: 2, at: now },
    'theme:dark': { count: 2, at: now },
  }),
});
const tieClient = loadClient(['buildUsage'], { storage: tie });
const tieKeys = tieClient.internals.buildUsage('zh').map((row) => row.key);
const tieAgain = loadClient(['buildUsage'], { storage: tie }).internals.buildUsage('zh').map((row) => row.key);
check.ok('equal weights still order deterministically', tieKeys.join() === tieAgain.join(), tieKeys);
check.ok('and the order is by key, not by insertion', tieKeys[0] === 'usage:cmd:settings', tieKeys);

const help = root('?', { parsed: T.parseQuery('?') });
check.ok('help links to the stats', help.some((r) => r.key === 'help:usage'));

// The help row used to print a hard-coded 12 while buildUsage sliced its own
// literal: two constants that happened to agree. They read USAGE_LIMIT now, so
// this asserts the number in the sentence is the number the panel can list.
const usageRow = help.find((r) => r.key === 'help:usage');
const quota = Number((usageRow.sub.match(/\d+/) || [0])[0]);
check.ok('the headline quota is a real number', quota > 0, usageRow.sub);
check.ok('help quotes the same quota the panel uses', quota === T.USAGE_LIMIT, [quota, T.USAGE_LIMIT]);

const many = memoryStorage();
const filler = {};
for (let i = 0; i < T.USAGE_LIMIT + 8; i += 1) filler['cmd:fill' + i] = { count: 1, at: now - i * 1000, title: 'F' + i };
many.setItem('dsh-cmdk/recent', JSON.stringify(filler));
const manyRows = loadClient(['buildUsage', 'USAGE_LIMIT'], { storage: many }).internals.buildUsage('zh');
check.ok('and the panel lists exactly that many', manyRows.length === T.USAGE_LIMIT, manyRows.length);

// paging
const pageBase = {
  providers: [],
  extHits: [],
  config: { frecency: true, disabledProviders: [] },
  more: () => undefined,
};
const hit = [{ sessionId: 's9', title: 'T', cwd: '', at: now, seq: 3, snippet: 'snip' }];
const withNext = T.buildRoot(ctx, 'zh', 'x', [], hit, [], {}, [], [], () => {}, { ...pageBase, next: 'CUR', parsed: T.parseQuery('x') });
const withoutNext = T.buildRoot(ctx, 'zh', 'x', [], hit, [], {}, [], [], () => {}, { ...pageBase, next: null, parsed: T.parseQuery('x') });
check.ok('load-more appears only with a cursor', withNext.some((r) => r.key === 'session:more') && !withoutNext.some((r) => r.key === 'session:more'));

let asked = null;
const spied = T.buildRoot(ctx, 'zh', 'x', [], hit, [], {}, [], [], () => {}, { ...pageBase, next: 'CUR', parsed: T.parseQuery('x'), more: (n) => { asked = n; } });
spied.find((r) => r.key === 'session:more').run();
check.ok('load-more passes the needle along', asked === 'x', asked);

check.finish();
