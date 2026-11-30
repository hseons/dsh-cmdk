'use strict';

const { loadClient, createChecker, memoryStorage } = require('./helpers/client.cjs');

const check = createChecker('PREVIEW');

/**
 * The preview panel is pure: one request to `/cmdk/file`, one panel payload.
 * A stub fetch keeps the test offline and lets each failure mode (missing,
 * binary, oversized) be produced on demand.
 */
const payloads = {
  '/proj|a.js': {
    ok: true,
    root: '/proj',
    limit: 40,
    rel: 'a.js',
    size: 14,
    mtime: 1700000000000,
    lines: ['const a = 1;', 'const b = 2;'],
    total: 2,
    truncated: false,
    binary: false,
    tooLarge: false,
  },
  '/proj|empty.txt': {
    ok: true,
    root: '/proj',
    rel: 'empty.txt',
    size: 0,
    mtime: 1,
    lines: [],
    total: 0,
    truncated: false,
    binary: false,
    tooLarge: false,
  },
  '/proj|bin.dat': {
    ok: true,
    root: '/proj',
    rel: 'bin.dat',
    size: 3,
    mtime: 1,
    lines: [],
    total: 0,
    truncated: false,
    binary: true,
    tooLarge: false,
  },
  '/proj|big.log': {
    ok: true,
    root: '/proj',
    rel: 'big.log',
    size: 999999,
    mtime: 1,
    lines: [],
    total: 0,
    truncated: false,
    binary: false,
    tooLarge: true,
  },
  '/proj|long.txt': {
    ok: true,
    root: '/proj',
    rel: 'long.txt',
    size: 900,
    mtime: 1,
    lines: ['l1', 'l2', 'l3'],
    total: 900,
    truncated: true,
    binary: false,
    tooLarge: false,
  },
};

const { internals: T, storage } = loadClient(
  [
    'buildFiles',
    'openFilePreview',
    'openPluginReadme',
    'filePreviewUrl',
    'numberedBody',
    'readConfig',
    'writeConfig',
  ],
  {
    storage: memoryStorage(),
    fetch: async (url) => {
      const parsed = new URL(url, 'http://cmdk.test');
      const hit = payloads[(parsed.searchParams.get('root') || '') + '|' + (parsed.searchParams.get('rel') || '')];
      if (hit) return { ok: true, status: 200, json: async () => hit };
      return { ok: false, status: 404, json: async () => ({ ok: false, error: 'file not found' }) };
    },
  },
);

const ctx = {
  uiWorkspace: {
    startSession: () => {},
    pickDirectory: () => '',
    openSession() {},
  },
  sessions: { fork: async () => '' },
  theme: { setFontSize() {}, setTheme() {} },
  locale: {},
  workspaces: {},
  layout: {},
};

const workspaces = [{ workspaceId: 'w1', path: '/proj' }];

// --- URL and body shape ---------------------------------------------------
const url = T.filePreviewUrl('/proj', 'src/a b.js', 40);
check.ok('preview URL names the file', url === '/cmdk/file?root=%2Fproj&rel=src%2Fa%20b.js&lines=40', url);

check.ok('numbered body prefixes every line', T.numberedBody(['a', 'b'], 9) === '1 │ a\n2 │ b', JSON.stringify(T.numberedBody(['a', 'b'], 9)));
check.ok(
  'line numbers share one width',
  T.numberedBody(['a', 'b'], 1200) === '   1 │ a\n   2 │ b',
  JSON.stringify(T.numberedBody(['a', 'b'], 1200)),
);
check.ok('no lines is an empty body', T.numberedBody([], 0) === '');

// --- config ---------------------------------------------------------------
check.ok('preview reads 40 lines by default', T.readConfig().previewLines === 40, T.readConfig().previewLines);
T.writeConfig({ previewLines: 400 });
check.ok('preview lines clamp high', T.readConfig().previewLines === 200, T.readConfig().previewLines);
T.writeConfig({ previewLines: 1 });
check.ok('preview lines clamp low', T.readConfig().previewLines === 10, T.readConfig().previewLines);
T.writeConfig({ previewLines: 60 });
check.ok('preview lines persist', T.readConfig().previewLines === 60);

// --- panel rows -----------------------------------------------------------
const fileEntry = { kind: 'file', name: 'a.js', rel: 'a.js', path: '/proj/a.js', size: 14, mtime: 1700000000000 };
const panel = (rows) => rows.push || rows;
const openPanel = (entry, root) =>
  Promise.resolve(T.openFilePreview(ctx, 'zh', entry, root, workspaces)).then(panel);

const run = async () => {
  const normal = await openPanel(fileEntry, '/proj');
  check.ok('panel names the file', normal.title === '预览内容', normal.title);
  check.ok('panel leads with the path', normal.items[0].key === 'view:head' && normal.items[0].title === 'a.js', normal.items[0]);
  check.ok('header carries size and line count', normal.items[0].sub === '14 B · 共 2 行', normal.items[0].sub);
  const body = normal.items.find((row) => row.key === 'view:body');
  check.ok('body row is numbered', body && body.body === '1 │ const a = 1;\n2 │ const b = 2;', body && body.body);
  check.ok('body row is tall and monospace', body.tall === true && body.mono === true, body);
  check.ok('body copies the raw text on Enter', typeof body.run === 'function');
  check.ok('panel offers insert, copy and reveal', ['view:insert', 'view:copy', 'view:reveal'].every((key) => normal.items.some((row) => row.key === key)), normal.items.map((r) => r.key));
  check.ok('panel is a push, not a replace', Array.isArray(normal.items) && !!normal.items.length);

  const truncated = await openPanel({ ...fileEntry, name: 'long.txt', rel: 'long.txt', path: '/proj/long.txt' }, '/proj');
  const cut = truncated.items.find((row) => row.key === 'view:body');
  check.ok('truncation is stated', cut.sub === '已显示前 3 行（共 900 行）', cut.sub);

  const empty = await openPanel({ ...fileEntry, name: 'empty.txt', rel: 'empty.txt', path: '/proj/empty.txt' }, '/proj');
  check.ok('empty file says so', empty.items.some((row) => row.key === 'view:empty'), empty.items.map((r) => r.key));

  const binary = await openPanel({ ...fileEntry, name: 'bin.dat', rel: 'bin.dat', path: '/proj/bin.dat' }, '/proj');
  check.ok('binary file explains itself', binary.items.some((row) => row.key === 'view:binary'), binary.items.map((r) => r.key));
  check.ok('binary file shows no body', !binary.items.some((row) => row.key === 'view:body'), binary.items.map((r) => r.key));

  const big = await openPanel({ ...fileEntry, name: 'big.log', rel: 'big.log', path: '/proj/big.log' }, '/proj');
  check.ok('oversized file explains itself', big.items.some((row) => row.key === 'view:toolarge'), big.items.map((r) => r.key));

  let failed = null;
  try {
    await openPanel({ ...fileEntry, name: 'missing.txt', rel: 'missing.txt', path: '/proj/missing.txt' }, '/proj');
  } catch (error) {
    failed = error;
  }
  check.ok('a missing file rejects with the host message', failed && failed.message === 'file not found', failed && failed.message);

  // --- plugin README ------------------------------------------------------
  const readmePayload = {
    ok: true,
    root: '/plugins/demo',
    rel: 'readme.md',
    size: 9,
    mtime: 2,
    lines: ['# Demo'],
    total: 1,
    truncated: false,
    binary: false,
    tooLarge: false,
  };
  payloads['/plugins/demo|readme.md'] = readmePayload;
  const readme = await Promise.resolve(
    T.openPluginReadme(ctx, 'zh', { name: 'demo', dir: '/plugins/demo' }),
  ).then(panel);
  check.ok('README falls back to lowercase', readme.items[0].title === 'readme.md', readme.items[0].title);
  check.ok('README preview has no insert action', !readme.items.some((row) => row.key === 'view:insert'), readme.items.map((r) => r.key));

  let noReadme = null;
  try {
    await T.openPluginReadme(ctx, 'zh', { name: 'empty', dir: '/plugins/none' });
  } catch (error) {
    noReadme = error;
  }
  check.ok('a plugin without README says so', noReadme && noReadme.message === '这个插件没有 README', noReadme && noReadme.message);

  // --- entries on rows ----------------------------------------------------
  const rows = T.buildFiles(
    ctx,
    'zh',
    '/',
    { root: '/proj', items: [{ kind: 'file', name: 'a.js', rel: 'a.js', path: '/proj/a.js', size: 14, mtime: 1 }], for: '/', loading: false },
    workspaces,
  );
  const fileRow = rows.find((row) => row.key === 'file:/proj/a.js');
  check.ok('file row carries a preview', fileRow && typeof fileRow.preview === 'function');
  const previewAction = fileRow.actions().find((row) => row.key === 'file:/proj/a.js:preview');
  check.ok('file actions offer preview first', fileRow.actions()[0].key === 'file:/proj/a.js:preview', fileRow.actions().map((r) => r.key));
  check.ok('preview action keeps the relative path', previewAction.sub === 'a.js', previewAction.sub);
  check.ok('Enter still inserts instead of previewing', fileRow.run !== fileRow.preview);

  storage.setItem('dsh-cmdk/file-root', '/proj');
  check.finish();
};

run().catch((error) => {
  console.error('  FAIL ' + (error && error.stack ? error.stack : error));
  process.exitCode = 1;
});
