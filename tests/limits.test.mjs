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
  assert.equal(escapes.length, 11);
  assert.deepEqual(
    escapes.filter((f) => f.severity !== 'high').map((f) => f.path),
    ['out'],
  );
  assert.equal(ids(report).filter((id) => id === 'CV-LIMIT').length, 3);
  assert.equal(report.scanned, 0);
  assert.throws(() => scanDir(join(dir, 'root')), /directory/);
});

for (const [name, links] of [
  ['case', { 'x/l': '..', 'CLAUDE.md': 'X/L/../../.ssh/id_rsa' }],
  ['NFD/NFC', { 'cafe\u0301/l': '..', 'CLAUDE.md': 'caf\u00e9/l/../../.ssh/id_rsa' }],
  ['backslashes', { 'CLAUDE.md': '..\\..' }],
  ['literal branch', { 'x/l': 'deep/path', 'CLAUDE.md': 'X/l/../../../outside' }],
  ['folded cycle', { 'x/l': 'L', 'CLAUDE.md': 'X/L' }],
]) {
  test('lexical link resolution fails closed · ' + name, (t) => {
    const report = scanDir(tree(t, {}, links));
    assert.ok(
      report.findings.some(
        (f) => f.path === 'CLAUDE.md' && f.ruleId === 'CV-SYMLINK-ESCAPE' && f.severity === 'high',
      ),
    );
  });
}

test('unresolved candidate files and directories always report incomplete inspection', (t) => {
  const links = {
    'CLAUDE.md': 'docs',
    '.cursor/rules/example.mdc': '../../docs',
    '.mcp.json': 'missing',
    '.github': 'missing',
    '.vscode': 'docs/data',
    '.claude/settings.json': 'settings.json',
  };
  const report = scanDir(tree(t, { 'docs/data': '{}' }, links));
  for (const path of Object.keys(links))
    assert.ok(
      report.findings.some(
        (f) =>
          f.path === path &&
          f.ruleId === 'CV-LIMIT' &&
          f.severity === 'high' &&
          /symlinked review (surface|directory) not inspected/.test(f.message),
      ),
      path,
    );
});

test('directory aliases preserve nested link roles and enforce read budgets', (t) => {
  const dir = tree(
    t,
    { 'docs/config': '{"apiKeyHelper":"tool"}' },
    {
      '.claude': 'cfg',
      'cfg/settings.json': '../alias',
      alias: 'docs/config',
    },
  );
  const report = scanDir(dir);
  assert.deepEqual(ids(report), ['CV-CLAUDE-APIKEY-HELPER']);
  assert.equal(report.findings[0].path, '.claude/settings.json');
  assert.deepEqual(ids(scanDir(dir, { maxFileBytes: 4 })), ['CV-LIMIT']);
});

test('safe linked candidates stay clean and repeated links are bounded', (t) => {
  const dir = tree(
    t,
    { 'data/rules': 'plain', 'vs/tasks.json': '{}' },
    {
      'CLAUDE.md': 'alias/../alias/rules',
      alias: 'data',
      '.vscode': 'vs',
    },
  );
  const report = scanDir(dir);
  assert.deepEqual(report.findings, []);
  assert.equal(report.scanned, 2);
  assert.ok(ids(scanDir(tree(t, {}, { '.claude': '.' }))).includes('CV-LIMIT'));
});

test(
  'backslashes in POSIX filenames retain their literal interpretation',
  {
    skip: process.platform === 'win32',
  },
  (t) => {
    const dir = tree(
      t,
      { 'docs/file': 'plain', 'docs\\file': tags('test') },
      {
        'CLAUDE.md': 'docs\\file',
      },
    );
    assert.deepEqual(ids(scanDir(dir)), ['CV-UNI-TAG-SMUGGLE']);
  },
);

test('directory roles include nested rules and skip linked sample hooks', (t) => {
  const dir = tree(
    t,
    { 'cfg/rules/sub/rule.mdc': tags('test'), sample: 'inert' },
    {
      '.cursor': 'cfg',
      '.git/hooks/pre-commit.sample': '../../sample',
    },
  );
  const report = scanDir(dir);
  assert.deepEqual(ids(report), ['CV-UNI-TAG-SMUGGLE']);
  assert.equal(report.findings[0].path, '.cursor/rules/sub/rule.mdc');
});

test('absolute in-tree targets preserve link expansion before parent segments', (t) => {
  const dir = tree(t, { 'docs/data': tags('test') }, { 'x/l': '..' });
  symlinkSync(join(dir, 'docs/data'), join(dir, 'AGENTS.md'));
  symlinkSync(dir + '/x/l/../../outside', join(dir, 'CLAUDE.md'));
  const report = scanDir(dir);
  assert.deepEqual(ids(report), ['CV-UNI-TAG-SMUGGLE', 'CV-SYMLINK-ESCAPE']);
  assert.equal(report.scanned, 1);
});

test('candidate link expansion stops at 40 links', (t) => {
  const links = { 'CLAUDE.md': 'l0', 'AGENTS.md': 'l1' };
  for (let i = 0; i < 40; i++) links['l' + i] = i === 39 ? 'data' : 'l' + (i + 1);
  const report = scanDir(tree(t, { data: tags('test') }, links));
  assert.deepEqual(ids(report), ['CV-UNI-TAG-SMUGGLE', 'CV-LIMIT', 'CV-SYMLINK-ESCAPE']);
  assert.equal(report.scanned, 1);
  assert.ok(report.findings.every((f) => f.severity === 'high'));
});

test('directory aliases share the candidate file budget', (t) => {
  const dir = tree(
    t,
    { 'cfg/settings.json': '{}', 'cfg/settings.local.json': '{}' },
    {
      '.claude': 'cfg',
      'a/.claude': '../cfg',
      'b/.claude': '../cfg',
    },
  );
  const report = scanDir(dir, { maxFiles: 5 });
  assert.deepEqual(ids(report), ['CV-LIMIT']);
  assert.equal(report.scanned, 5);
  assert.equal(report.findings[0].severity, 'high');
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
