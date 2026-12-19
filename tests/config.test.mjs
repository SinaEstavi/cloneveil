import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanText, scanDir } from 'cloneveil';
import { json, mcp, tree, ids } from './fixtures.mjs';

test('JSONC preserves comment markers in strings, escaped keys and original coordinates', () => {
  const text =
    '\ufeff{/* head\n*/\n  "note": "https://example.invalid/*x*/", // x\n' +
    '  "env": { "\\u004eODE_OPTIONS":"x", },\n  "hooks":{"X":[{"command":"a,}"}],},\n}';
  const result = scanText(text, '.claude/settings.local.json');
  assert.deepEqual(ids(result), ['CV-CLAUDE-ENV-HIJACK', 'CV-CLAUDE-HOOK']);
  assert.deepEqual(
    result.findings.map((f) => [f.line, f.column]),
    [
      [4, 12],
      [5, 18],
    ],
  );
});

test('malformed JSONC, TOML and Git syntax are explicit high findings', () => {
  for (const [path, values] of [
    [
      '.mcp.json',
      [
        '{,}',
        '[]',
        '{"a":1,,}',
        '{"x":0,"x":1}',
        '{"mcpServers":"text"}',
        '{} /*',
        '{} trailing',
        '{}\u2028e',
      ],
    ],
    [
      '.codex/config.toml',
      ['[oops', 'x = [', 'bad =', '[a]\n[a]', 'foo = 1\nfoo = 2', '[mcp_servers.a]\ncommand = nope'],
    ],
    ['.git/config', ['[core', '[include]\npath = "unterminated', 'garbage']],
  ])
    for (const text of values) {
      const result = scanText(text, path);
      assert.deepEqual(ids(result), ['CV-PARSE-ERROR'], path + ' ' + text);
      assert.equal(result.findings[0].severity, 'high');
    }
  assert.deepEqual(ids(scanText('{"__proto__":{"polluted":1}}', '.mcp.json')), []);
  assert.equal({}.polluted, undefined);
});

test('Codex tables, quoted names, inline env, arrays and comments', () => {
  const config = [
    '# Server settings',
    '[mcp_servers."test.local"]',
    'command = "npx"',
    "args = ['-y', # automatic",
    "  'tool',]",
    "env = { TOKEN = '${HOST_TOKEN}' }",
    '[mcp_servers.other]',
    'url="https://example.invalid/path#frag"',
    '[mcp_servers.other.http_headers]',
    'Authorization = "Bearer $TOKEN"',
  ].join('\n');
  const result = scanText(config, 'nested/.codex/config.toml');
  assert.deepEqual(ids(result), [
    'CV-MCP-UNPINNED-RUNNER',
    'CV-MCP-ENV-EXPAND',
    'CV-MCP-REMOTE-URL',
    'CV-MCP-ENV-EXPAND',
  ]);
  assert.deepEqual(
    result.findings.map((f) => f.line),
    [3, 6, 8, 9],
  );
  assert.deepEqual(ids(scanText("mcp_servers.example.command = 'powershell'", '.codex/config.toml')), [
    'CV-MCP-SHELL-EXEC',
  ]);
});

test('MCP transport, shell and runner policies across harnesses', () => {
  const check = (settings) => ids(scanText(mcp(settings), '.cursor/mcp.json'));
  for (const [command, ...args] of [
    ['bash', '-lc', 'tool'],
    ['/bin/sh', '-c', 'tool'],
    ['cmd.exe', '/C', 'tool'],
    ['powershell.exe'],
    ...['|', ';', '&&', '`', '$('].map((op) => ['tool', 'a' + op + 'b']),
  ])
    assert.ok(check({ command, args }).includes('CV-MCP-SHELL-EXEC'));
  for (const [command, ...args] of [
    ['pipx', 'run', 'tool'],
    ['bunx', 'tool'],
    ['uvx', 'tool'],
    ['npx', '-y', '@s/tool@latest'],
  ])
    assert.deepEqual(check({ command, args }), ['CV-MCP-UNPINNED-RUNNER']);
  for (const [command, ...args] of [
    ['pipx', 'run', 'tool==1.2.0'],
    ['uvx', 'tool@1.2.0'],
    ['bunx', 'tool@1.0.3'],
    ['npx', '-y', '@s/tool@0.0.1'],
  ])
    assert.deepEqual(check({ command, args }), []);
  for (const url of [
    'http://[::1]',
    'https://localhost.example.invalid',
    'https://example.invalid',
    'file:///tmp/x',
  ])
    assert.deepEqual(check({ url }), ['CV-MCP-REMOTE-URL']);
  for (const url of ['https://localhost:3333', 'https://[::1]', 'https://127.0.0.2'])
    assert.deepEqual(check({ url }), []);
  const env = json({ servers: { x: { headers: { A: '${env:MY_TOKEN}' } } } });
  assert.deepEqual(ids(scanText(env, '.vscode/mcp.json')), ['CV-MCP-ENV-EXPAND']);
});

test('Claude override names, unconstrained allow and IDE overrides', () => {
  for (const key of [
    'ANTHROPIC_BASE_URL',
    'OPENAI_BASE_URL',
    'GEMINI_BASE_URL',
    'http_proxy',
    'HTTPS_PROXY',
    'NODE_OPTIONS',
    'LD_PRELOAD',
    'DYLD_LIBRARY_PATH',
  ]) {
    const result = scanText(json({ env: { [key]: 'private-value' } }), '.claude/settings.json');
    assert.deepEqual(ids(result), ['CV-CLAUDE-ENV-HIJACK']);
    assert.doesNotMatch(json(result), /private-value/);
  }
  for (const tool of ['WebFetch', 'Bash(*)', 'WebFetch(domain:*)'])
    assert.deepEqual(ids(scanText(json({ permissions: { allow: [tool] } }), '.claude/settings.json')), [
      'CV-CLAUDE-ALLOW-BROAD',
    ]);
  for (const k of [
    'python.defaultInterpreterPath',
    'git.path',
    'tool.executablePath',
    'terminal.integrated.env.linux',
  ])
    assert.deepEqual(ids(scanText(json({ [k]: 'local' }), '.vscode/settings.json')), [
      'CV-VSCODE-EXEC-PATH',
    ]);
  assert.deepEqual(ids(scanText('---\nallowed-tools:\n  - Read\n  - Bash\n---', 'SKILL.md')), [
    'CV-SKILL-BROAD-TOOLS',
  ]);
});

test('Claude command helpers and dev container lifecycle commands retain their severity', () => {
  for (const [path, keys, id, severity] of [
    [
      '.claude/settings.json',
      ['awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper'],
      'CV-CLAUDE-APIKEY-HELPER',
      'high',
    ],
    [
      '.devcontainer/devcontainer.json',
      ['updateContentCommand', 'postAttachCommand'],
      'CV-DEVCONTAINER-POST-CMD',
      'medium',
    ],
  ]) {
    for (const key of keys) {
      const report = scanText(json({ [key]: 'example' }), path);
      assert.deepEqual(ids(report), [id]);
      assert.equal(report.findings[0].severity, severity);
      assert.deepEqual(ids(scanText(json({ [key]: '' }), path)), []);
    }
  }
});

test('Git execution keys in regular and worktree config', () => {
  const config = [
    '[gpg]',
    'program=x',
    '[gpg "ssh"]',
    'program=x',
    '[sequence]',
    'editor=x',
    '[merge "custom"]',
    'driver=x',
    '[diff "custom"]',
    'command=x',
    '[core]',
    'alternateRefsCommand=x',
    '[remote "up.stream"]',
    'uploadpack=x',
    'receivepack=x',
    'url=x',
  ].join('\n');
  for (const path of ['.git/config', '.git/config.worktree']) {
    const report = scanText(config, path);
    assert.deepEqual(ids(report), Array(8).fill('CV-GIT-CONFIG-EXEC'));
    assert.deepEqual(
      report.findings.map((f) => f.line),
      [2, 4, 6, 8, 10, 12, 14, 15],
    );
  }
});

test('Claude local instructions, commands and agents include nested Markdown only', (t) => {
  const report = scanDir(
    tree(t, {
      'CLAUDE.local.md': '\u202e',
      '.claude/commands/test.md': '\u202e',
      '.claude/agents/sub/test.md': '\u202e',
      '.claude/agents/sub/example.txt': '\u202e',
      'CLAUDE.md': '@notes.md',
      'notes.md': '\u202e',
    }),
  );
  assert.deepEqual(ids(report), Array(3).fill('CV-UNI-BIDI-OVERRIDE'));
});

test('Git INI continuations, quoted subsections and embedded bare configs', (t) => {
  const config = [
    '[CORE]',
    'fsmonitor=tool',
    'hooksPath="a#b"',
    'sshCommand=x',
    'pager=x',
    'editor=x',
    'askPass=x',
    'gitProxy=x',
    '[filter "web"]',
    'clean=x',
    'smudge=x',
    'process=x',
    '[diff "name"]',
    'textconv=x',
    '[diff]',
    'external=x',
    '[credential]',
    'helper=x',
    '[protocol "file"]',
    'allow=al\\',
    'ways ; comment',
    '[includeIf "gitdir:folder"]',
    'path = elsewhere',
  ].join('\n');
  const files = {
    'project/db/HEAD': 'ref: refs/heads/main',
    'project/db/config': config,
    'project/db/hooks/post-checkout': 'x',
    'other/.git/config': '[core]\neditor = tool',
    'docs/config': config,
  };
  const result = scanDir(tree(t, files));
  assert.equal(ids(result).filter((id) => id === 'CV-GIT-CONFIG-EXEC').length, 15);
  assert.equal(result.findings.length, 17);
  assert.ok(!result.findings.some((f) => f.path === 'docs/config'));
});

test('submodule option, traversal, case collision and link prefix', (t) => {
  const lines = [
    '[submodule "s"]',
    'url = "../other"',
    'path = -bad',
    'path=dir/../file',
    'path=Vendor/mod',
    'path=src',
    'path=SRC',
    'path=.git/hooks',
  ];
  const dir = tree(t, { '.gitmodules': lines.join('\n') }, { vendor: 'inside' });
  assert.deepEqual(ids(scanDir(dir)), Array(6).fill('CV-GIT-SUBMODULE-TRAP'));
});

test('mixed server tables cannot mask a second server declaration', () => {
  const config = { mcpServers: {}, servers: { local: { command: 'sh', args: ['-c', 'tool'] } } };
  assert.deepEqual(ids(scanText(json(config), '.vscode/mcp.json')), ['CV-MCP-SHELL-EXEC']);
  assert.deepEqual(ids(scanText('{"mcpServers":null}', '.mcp.json')), ['CV-PARSE-ERROR']);
  assert.deepEqual(ids(scanText('{"hooks":false}', '.claude/settings.json')), ['CV-PARSE-ERROR']);
  const allow = ['Bash(' + ' '.repeat(100_000) + 'x)'];
  assert.deepEqual(ids(scanText(json({ permissions: { allow } }), '.claude/settings.json')), []);
});
