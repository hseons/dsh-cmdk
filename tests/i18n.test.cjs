'use strict';

/**
 * The panel is bilingual by construction: `copy(lang)` returns one table and
 * every row reads `t.someKey`. A key missing from `en` does not throw — the row
 * just renders `undefined` in an English UI, which is the kind of bug nobody
 * reports and everybody sees. 0.13.0 shipped five such keys in `zh` (the `jump*`
 * block landed as English inside the Chinese table, then again in Chinese).
 *
 * Two checks: the two tables declare the same keys, and every `t.x` the source
 * reads exists in both.
 */

const fs = require('node:fs');
const path = require('node:path');
const { loadClient, createChecker } = require('./helpers/client.cjs');

const check = createChecker('I18N');
const { internals: T } = loadClient(['STRINGS']);

const zh = Object.keys(T.STRINGS.zh);
const en = Object.keys(T.STRINGS.en);

check.ok('both tables are non-trivial', zh.length > 100 && en.length > 100, [zh.length, en.length]);
check.ok('en has no key zh lacks', en.filter((key) => !(key in T.STRINGS.zh)).length === 0,
  en.filter((key) => !(key in T.STRINGS.zh)));
check.ok('zh has no key en lacks', zh.filter((key) => !(key in T.STRINGS.en)).length === 0,
  zh.filter((key) => !(key in T.STRINGS.en)));
// Duplicate keys in one object literal are legal JS: the last one silently wins.
// Reading the runtime table cannot see that, so the source text is scanned.
function duplicateKeys(source) {
  const start = source.indexOf('var STRINGS = {');
  const body = source.slice(start, source.indexOf('var MODES', start));
  const rows = [];
  let block = null;
  const seen = { zh: new Map(), en: new Map() };
  body.split('\n').forEach((line) => {
    const open = /^\s{6}(zh|en): \{/.exec(line);
    if (open) block = open[1];
    const key = /^\s{8}([A-Za-z0-9_]+):/.exec(line);
    if (!block || !key) return;
    if (seen[block].has(key[1])) rows.push(block + '.' + key[1]);
    else seen[block].set(key[1], true);
    if (/^\s{6}\},/.test(line)) block = null;
  });
  return rows;
}
// The guard must fail on the shape it exists for, or it is decoration.
const synthetic = [
  'var STRINGS = {',
  '      zh: {',
  "        a: 'x',",
  "        a: 'y',",
  '      },',
  '      en: {',
  "        a: 'x',",
  '      },',
  '    };',
  '    var MODES = {};',
].join('\n');
check.ok('a repeated key in one table is reported', duplicateKeys(synthetic).join() === 'zh.a', duplicateKeys(synthetic));

const dupes = duplicateKeys(fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8'));
check.ok('no key is declared twice in one table', dupes.length === 0, dupes);
check.ok('no value is an empty string',
  zh.concat(en).every((key) => String(T.STRINGS.zh[key] || T.STRINGS.en[key] || '').trim() !== ''));

// `{n}` / `{q}` / `{path}` style placeholders must survive translation, or the
// number simply disappears from the sentence.
const placeholders = (value) => (String(value).match(/\{[a-zA-Z]+\}/g) || []).sort().join(',');
const mismatched = zh.filter((key) => key in T.STRINGS.en && placeholders(T.STRINGS.zh[key]) !== placeholders(T.STRINGS.en[key]));
check.ok('placeholders match across languages', mismatched.length === 0, mismatched);

// Every `t.someKey` read in the shipped source must resolve.
const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const read = Array.from(new Set(Array.from(source.matchAll(/\bt\.([A-Za-z0-9_]+)/g), (m) => m[1])));
const unresolved = read.filter((key) => !(key in T.STRINGS.zh) || !(key in T.STRINGS.en));
check.ok('every t.key in client.js resolves in both tables', unresolved.length === 0, unresolved);

check.finish();
