'use strict';

/**
 * The provider contract, both halves of it.
 *
 * `normalizeProviderRow` decides what a provider row may contain, and
 * `providerItem` decides what the palette actually hands to the renderer. A
 * field kept by one and dropped by the other is a promise the palette never
 * keeps — `preview` was exactly that until 0.13.2.
 *
 * The four ways a `search` can misbehave (slow, throwing, rejecting, returning
 * something that is not an array) all have to degrade to "this provider
 * contributed nothing", never to a rejected Promise.all that blanks the panel.
 */

const { loadClient, createChecker, fakeCtx } = require('./helpers/client.cjs');

const check = createChecker('PROVIDER CONTRACT');
const { internals: T } = loadClient([
  'registerProvider',
  'unregisterProvider',
  'providers',
  'runProviderSearch',
  'providerItem',
  'normalizeProviderRow',
  'buildRoot',
  'readConfig',
], { storage: require('./helpers/client.cjs').memoryStorage() });

const ctx = fakeCtx();
const lang = 'zh';

// --- preview delivery ---------------------------------------------------
// The row declares a panel; the item the renderer gets must be able to open it.
const previews = [];
T.registerProvider({
  id: 'shower',
  title: 'Shower',
  commands: [
    {
      id: 'shower.one',
      title: '看一段',
      run: () => ({ status: 'ok' }),
      preview: (innerCtx) => {
        previews.push(innerCtx);
        return { push: { title: '面板', items: () => [] } };
      },
    },
  ],
});

const declared = T.providers[0].commands[0];
const normalized = T.normalizeProviderRow(declared, T.providers[0]);
check.ok('normalize keeps a declared preview', typeof normalized.preview === 'function', typeof normalized.preview);

const item = T.providerItem(ctx, lang, normalized);
check.ok('the item carries the preview through', typeof item.preview === 'function', typeof item.preview);
const opened = item.preview();
check.ok('and it opens with the palette context', opened && opened.push && opened.push.title === '面板', opened);
check.ok('the provider callback receives ctx', previews.length === 1 && previews[0] === ctx, previews.length);

// A row without a preview must not grow a phantom one: `Space` would then be
// advertised by the hint bar and do nothing.
const plain = T.providerItem(ctx, lang, T.normalizeProviderRow({ id: 'x', title: 'X', run: () => undefined }, T.providers[0]));
check.ok('no preview stays absent', plain.preview === undefined, typeof plain.preview);

// Search hits travel the same path as static commands.
const hits = [
  T.normalizeProviderRow(
    { id: 'shower.hit', title: '命中', run: () => undefined, preview: () => ({ push: { title: 'p', items: () => [] } }) },
    T.providers[0],
  ),
];
const fromHit = T.providerItem(ctx, lang, hits[0]);
check.ok('search hits keep their preview too', typeof fromHit.preview === 'function', typeof fromHit.preview);

// --- the four degradation paths -----------------------------------------
const slow = T.registerProvider({
  id: 'slow',
  title: 'Slow',
  search: () => new Promise(() => {}),
});
const throwing = T.registerProvider({
  id: 'thrower',
  title: 'Thrower',
  commands: [{ id: 'x', title: 'X', run: () => undefined }],
  search: () => {
    throw new Error('boom');
  },
});
const rejecting = T.registerProvider({
  id: 'rejecter',
  title: 'Rejecter',
  search: async () => {
    throw new Error('nope');
  },
});
const shapeless = T.registerProvider({
  id: 'shapeless',
  title: 'Shapeless',
  search: async () => 'not an array',
});
const good = T.registerProvider({
  id: 'good',
  title: 'Good',
  search: async () => [{ id: 'good.one', title: '好', run: () => undefined }],
});
check.ok('all five providers registered', slow && throwing && rejecting && shapeless && good);

const warnings = [];
const savedWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));

function finish() {
  T.unregisterProvider('shower');
  T.unregisterProvider('slow');
  T.unregisterProvider('thrower');
  T.unregisterProvider('rejecter');
  T.unregisterProvider('shapeless');
  T.unregisterProvider('good');
  console.warn = savedWarn;
  check.finish();
}

(async () => {
  // 5 ms instead of the shipped 150 ms: the budget is a parameter so the test
  // measures the behaviour, not the clock.
  const rows = await T.runProviderSearch('q', new AbortController().signal, 8, null, 5);
  check.ok('a slow provider drops out instead of stalling', Array.isArray(rows), typeof rows);
  check.ok(
    'the healthy provider still answers',
    rows.some((row) => row.providerId === 'good'),
    rows.map((row) => row.providerId),
  );
  check.ok(
    'the three broken ones contribute nothing',
    !rows.some((row) => ['slow', 'thrower', 'rejecter', 'shapeless'].includes(row.providerId)),
    rows.map((row) => row.providerId),
  );
  check.ok('a throwing provider is logged, not fatal', warnings.some((line) => line.indexOf('thrower') >= 0), warnings);
  check.ok('a rejecting provider is logged too', warnings.some((line) => line.indexOf('rejecter') >= 0), warnings);
  // A non-array answer is a shape bug, not a crash: it lands in the same empty
// bucket without a warning, which is why the row assertions above carry the
// weight here.
  check.ok('a non-array answer is not logged as a failure', !warnings.some((line) => line.indexOf('shapeless') >= 0), warnings);

  // The whole point: the merged promise resolves. A rejection here reaches
  // Promise.all in the panel, which blanks every group, not just this one.
  let rejected = null;
  try {
    await T.runProviderSearch('q', new AbortController().signal, 8, null, 5);
  } catch (error) {
    rejected = error;
  }
  check.ok('the merge never rejects', rejected === null, rejected);

  // An aborted query must also settle rather than hang: the component drops the
  // answer with its own liveness flag, but the promise still has to arrive.
  const controller = new AbortController();
  const pending = T.runProviderSearch('q', controller.signal, 8, 'good', 200);
  controller.abort();
  const aborted = await pending;
  check.ok('aborting still settles with rows', Array.isArray(aborted), typeof aborted);

  // A provider whose row list is huge is capped by the budget, not by the shape.
  T.registerProvider({
    id: 'flood',
    title: 'Flood',
    search: async () => Array.from({ length: 50 }, (_, index) => ({ id: 'f' + index, title: 'F' + index, run: () => undefined })),
  });
  const capped = await T.runProviderSearch('q', new AbortController().signal, 4, 'flood', 50);
  check.ok('results are capped at the budget', capped.length === 4, capped.length);

  finish();
})().catch((error) => {
  console.warn = savedWarn;
  console.error('  FAIL ' + (error && error.stack ? error.stack : error));
  process.exitCode = 1;
});
