import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { scanDir, scanText } from 'cloneveil';
import { scanUnicode, diffUnicode } from 'cloneveil/unicode';
import { tree, ids, tags } from './fixtures.mjs';

test('depth, token and file limits always signal incomplete review', (t) => {
  const max = '{"a":' + '['.repeat(63) + ']'.repeat(63) + '}';
  assert.deepEqual(ids(scanText(max, '.mcp.json')), []);
  const deep = '{"a":' + '['.repeat(100_000) + ']'.repeat(100_000) + '}';
  const many = '{"a":[' + '0,'.repeat(110_000) + '1]}';
  for (const source of [many, deep]) assert.deepEqual(ids(scanText(source, '.mcp.json')), ['CV-LIMIT']);
  assert.deepEqual(ids(scanText('key = ' + '['.repeat(1000), '.codex/config.toml')), ['CV-LIMIT']);
  const dir = tree(t, { ['a/'.repeat(33) + 'AGENTS.md']: 'x', 'CLAUDE.md': 'x'.repeat(1048577) });
  const report = scanDir(dir);
  assert.deepEqual(ids(report), ['CV-LIMIT', 'CV-LIMIT']);
  assert.deepEqual(ids(scanDir(tree(t, { 'AGENTS.md': '1234' }), { maxFileBytes: 3 })), ['CV-LIMIT']);
  assert.deepEqual(ids(scanDir(tree(t, { a: 'x', b: 'y' }), { maxFiles: 1 })), ['CV-LIMIT']);
  assert.throws(() => scanDir(dir, { maxFiles: 0 }), RangeError);
});

test('bounded directory inventory and regular-file sizes', (t) => {
  const dir = tree(t, Object.fromEntries(Array.from({ length: 70 }, (_, i) => ['f' + i, 'x'])));
  assert.deepEqual(ids(scanDir(dir, { maxFiles: 1 })), ['CV-LIMIT']);
  const exact = tree(t, { 'AGENTS.md': '1234' });
  assert.deepEqual(ids(scanDir(exact, { maxFiles: 1, maxFileBytes: 4 })), []);
});

test('finding floods, bidi nesting, long runs and dense line breaks', () => {
  const flood = '\u202e'.repeat(100_000);
  const report = scanUnicode(flood);
  assert.equal(report.findings.length, 4097);
  assert.equal(ids(report).at(-1), 'CV-LIMIT');
  assert.ok(ids(scanUnicode('\u2066'.repeat(300))).includes('CV-LIMIT'));
  assert.deepEqual(ids(scanUnicode('\n'.repeat(300_000))), ['CV-LIMIT']);
  assert.deepEqual(ids(diffUnicode(flood, '')), ['CV-LIMIT']);
  const [run] = scanUnicode(tags('a'.repeat(100_000))).findings;
  assert.ok(run.message.length < 200);
});

test('cycles, chains and absolute links stay lexical, outside files never read', (t) => {
  const outside = tree(t, { 'AGENTS.md': '\u202e' });
  const dir = tree(
    t,
    { 'local/data': 'example' },
    {
      a: 'b',
      b: 'a',
      self: 'self',
      normal: 'local/data',
      root: '.',
      'local/up': '..',
      'skills/external': '../../elsewhere',
      out: '../outside',
      '.codex/link': '../out',
      '.claude/link': '../out',
      '.gemini/link': '../out',
      '.cursor/link': '../out',
      '.git/link': '../out',
      'AGENTS.md': join(outside, 'AGENTS.md'),
    },
  );
  symlinkSync(join(dir, 'local/data'), join(dir, 'absolute'));
  const report = scanDir(dir);
  const escapes = report.findings.filter((f) => f.ruleId === 'CV-SYMLINK-ESCAPE');
  assert.equal(escapes.length, 8);
  assert.equal(escapes.filter((f) => f.severity === 'high').length, 6);
  assert.equal(ids(report).filter((id) => id === 'CV-LIMIT').length, 3);
  assert.equal(report.scanned, 0);
  assert.throws(() => scanDir(join(dir, 'root')), /directory/);
});

test('runtime imports restricted to local modules and read-only built-ins', () => {
  const sources = readdirSync('src', { recursive: true }).filter((path) => path.endsWith('.ts'));
  assert.ok(sources.length > 0);
  for (const file of sources) {
    const source = readFileSync(join('src', file), 'utf8');
    assert.doesNotMatch(
      source,
      /child_process|node:child_process|require\s*\(|import\s*\(|process\.(?:binding|getBuiltinModule)|\bfetch\s*\(/,
    );
    assert.doesNotMatch(
      source,
      /\b(?:writeFile|rename|unlink|rm|mkdir|appendFile|chmod|truncate)(?:Sync)?\b/,
    );
    for (const [, module] of source.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g))
      assert.match(module, /^(?:\.\.?\/|node:(?:fs|path)$)/);
  }
  assert.deepEqual(JSON.parse(readFileSync('package.json')).dependencies ?? {}, {});
});
