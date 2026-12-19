import * as unicode from 'cloneveil/unicode';
import * as api from 'cloneveil';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffUnicode, scanUnicode, escapeForTerminal, UNICODE_VERSION } from 'cloneveil/unicode';
import { diffText, formatJson, formatText, formatSarif } from 'cloneveil';
import { flag, ids, tags, vs } from './fixtures.mjs';

test('Unicode version and public API', () => {
  assert.deepEqual(Object.keys(unicode), [
    'UNICODE_VERSION',
    'diffUnicode',
    'escapeForTerminal',
    'scanUnicode',
  ]);
  assert.deepEqual(Object.keys(api), [
    'RULES',
    'SCHEMA_VERSION',
    'diffText',
    'explainRule',
    'formatJson',
    'formatSarif',
    'formatText',
    'scanDir',
    'scanText',
  ]);
  assert.equal(UNICODE_VERSION, '17.0.0');
  assert.equal(diffText, diffUnicode);
});

test('valid flags, variants, marks, joins and leading BOM are counted by point', () => {
  for (const [text, count] of [
    [flag('gbwls') + flag('gbeng') + flag('gbsct'), 18],
    ['\ufeff\u061c\u200e\u200f', 4],
    ['漢\u{e0100}✈\ufe0e❤\ufe0f', 3],
    ['👩‍💻👨‍👩‍👧‍👦🏳️‍🌈', 6],
    ['می‌خواهم، کتاب‌ها', 2],
    ['ب\u200dت ك्\u200cष', 2],
    ['\u2068RTL \u2067مثال\u2069\u2069', 4],
  ]) {
    const report = scanUnicode(text);
    assert.deepEqual(report.findings, []);
    assert.equal(report.preserved, count);
  }
});

test('diff distinguishes added, removed, retained and newly suspicious', () => {
  const fixed = 'می‌خواهم ❤\ufe0f';
  const before = fixed + '\u200b\u202a';
  const after = fixed + '\u202a \u202e' + tags('HI');
  const diff = diffUnicode(before, after);
  assert.deepEqual(
    diff.changes.filter((c) => c.preserved).map((c) => c.codePoint),
    ['U+200C', 'U+202A', 'U+FE0F'],
  );
  assert.deepEqual(
    diff.changes.filter((c) => c.removed).map((c) => c.codePoint),
    ['U+200B'],
  );
  assert.deepEqual(
    diff.changes.filter((c) => c.added).map((c) => c.codePoint),
    ['U+202E', 'U+E0048', 'U+E0049'],
  );
  assert.deepEqual(ids(diff), ['CV-UNI-BIDI-OVERRIDE', 'CV-UNI-TAG-SMUGGLE']);
  assert.equal(diff.introduced.length, 2);
  assert.equal(diff.preserved, 2);
  assert.equal(diffUnicode('❤\ufe0f', 'a\ufe0f').introduced.length, 1);
  assert.equal(diffUnicode('ok\u202e', '\u202e ok\u202e').introduced.length, 1);
  assert.equal(diffUnicode('\u202e', 'x\u202e').introduced.length, 0);
  const prefix = tags('x'.repeat(80));
  assert.equal(diffUnicode(prefix + tags('ab'), prefix + tags('ba')).introduced.length, 1);
});

test('rejects orphan selectors, selector runs, fake flags and isolated joins', () => {
  for (const s of ['\ufe0f', 'a\ufe0e', '漢\ufe00', '❤\ufe0f\ufe0f', '漢' + vs(85) + vs(90)])
    assert.deepEqual(ids(scanUnicode(s)), ['CV-UNI-VS-SMUGGLE']);
  for (const s of ['🏴' + tags('guess\x7f'), tags('gbsct\x7f'), '🏴' + tags('gbeng'), '\u{e0000}'])
    assert.deepEqual(ids(scanUnicode(s)), ['CV-UNI-TAG-SMUGGLE']);
  for (const point of [0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0xfeff, 0xad])
    assert.deepEqual(ids(scanUnicode('A' + String.fromCodePoint(point) + 'Z')), ['CV-UNI-ZERO-WIDTH']);
  assert.equal(scanUnicode('👩\u200dX').preserved, 0);
});

test('suspicious bidi positions use 1-based UTF-16 coordinates', () => {
  for (const cp of [0x202a, 0x202b, 0x202c, 0x202d, 0x202e]) {
    const [hit] = scanUnicode('one\r\n🚲' + String.fromCodePoint(cp)).findings;
    assert.deepEqual([hit.ruleId, hit.line, hit.column], ['CV-UNI-BIDI-OVERRIDE', 2, 3]);
  }
  const pair = '\u2066text\u2069';
  for (const s of [
    '\u2069',
    '\u2068a',
    '`' + pair + '`',
    '``' + pair + '``',
    '---\nkey: ' + pair + '\n---',
    '~~~js\n' + pair + '\n~~~',
    '    ' + pair,
  ])
    assert.deepEqual(ids(scanUnicode(s)), ['CV-UNI-BIDI-ISOLATE']);
});

test('all C0/C1, bidirectional and ANSI controls escaped in paths and byte previews', () => {
  const codes = [...Array(32).keys(), ...Array.from({ length: 33 }, (_, i) => 127 + i)];
  const raw = String.fromCodePoint(...codes) + '\u202e\u2069\u061c\u200f\u2028';
  const forbidden = /[\x00-\x1f\x7f-\x9f\u202e\u2069\u061c\u200f\u2028]/;
  assert.doesNotMatch(escapeForTerminal(raw), forbidden);
  const report = scanUnicode(tags('HI\x1b]8;\x07') + ' ' + [79, 75, 27, 155].map(vs).join(''), raw);
  assert.match(report.findings[0].message, /HI\\u\{001B\}/);
  assert.match(report.findings[1].message, /OK\\u\{001B\}/);
  for (const render of [formatJson, formatText, formatSarif]) {
    const out = render(report);
    assert.doesNotMatch(out.replaceAll('\n', ''), forbidden);
    if (render !== formatText) {
      function walk(obj) {
        if (typeof obj === 'string') assert.doesNotMatch(obj, forbidden);
        if (obj && typeof obj === 'object') Object.values(obj).forEach(walk);
      }
      walk(JSON.parse(out));
    }
  }
});
