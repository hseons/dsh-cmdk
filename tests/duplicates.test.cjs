'use strict';

/**
 * Guards against the merge accident this repo has now hit twice: the same
 * helper declared twice in the same scope, where the later declaration wins and
 * the earlier one silently becomes dead code (0.12.0 shipped 130 such lines in
 * `client.js`).
 *
 * Function declarations are compared by indentation + name. That is enough for
 * these files because every helper sits at a fixed indent inside its factory;
 * a nested helper is always deeper. If a future refactor puts two same-named
 * helpers at the same indent in genuinely different branches, mark the intended
 * one with a trailing `// dup-ok` comment instead of widening this check.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createChecker } = require('./helpers/client.cjs');

const check = createChecker('DUPLICATES');
const ROOT = path.join(__dirname, '..');

/** @returns {{name: string, first: number, again: number}[]} */
function duplicates(source) {
  const firstSeen = new Map();
  const rows = [];
  source.split('\n').forEach((line, index) => {
    const match = /^([ \t]*)function\s+([A-Za-z0-9_$]+)\s*\(/.exec(line);
    if (!match || /\/\/\s*dup-ok\b/.test(line)) return;
    const key = match[1].length + '|' + match[2];
    if (firstSeen.has(key)) rows.push({ name: match[2], first: firstSeen.get(key), again: index + 1 });
    else firstSeen.set(key, index + 1);
  });
  return rows;
}

// --- the guard itself must fail on the shape it is meant to catch ----------
const bad = ['function a() {', '  function helper() {}', '  function helper() {}', '}'].join('\n');
check.ok('a repeated helper is reported', duplicates(bad).length === 1 && duplicates(bad)[0].name === 'helper');
// The check is indentation-based on purpose: these files keep every helper at a
// fixed indent, so it costs nothing to understand. The trade-off is that two
// helpers at the same indent in different branches also report — mark the
// intended one `// dup-ok` when that happens, which is cheaper than a parser.
const nested = ['function a() {', '  function helper() {}', '}', 'function b() {', '  function helper() {}', '}'].join('\n');
check.ok('the signal is indentation, not reachability', duplicates(nested).length === 1);
check.ok('an intentional repeat can be marked', duplicates('function h() {}\nfunction h() {} // dup-ok').length === 0);
check.ok('a clean source has nothing to report', duplicates('function a() {}\nfunction b() {}\n  function c() {}').length === 0);

// --- the shipped files ----------------------------------------------------
for (const file of ['client.js', 'index.js']) {
  const found = duplicates(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  check.ok(
    file + ' declares each helper once',
    found.length === 0,
    found.map((row) => row.name + ' @ ' + row.first + ' / ' + row.again).join(', '),
  );
}

check.finish();
