import { codexToml, invalid, jsonc, object, positions, type Dict } from './config.js';
import type { Review } from './report.js';
import type { RuleId } from './rules.js';
import { frontmatter, inspectUnicode } from './unicode/engine.js';

const strings = (value: unknown): string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string') ? value : invalid();

function someString(value: unknown, test: RegExp): boolean {
  if (typeof value === 'string') return test.test(value);
  if (Array.isArray(value)) return value.some((v) => someString(v, test));
  return object(value) && Object.values(value).some((v) => someString(v, test));
}

function launch(command: string, args: string[]) {
  const [exe = '', ...rest] = command.trim().split(/\s+/);
  const name = exe
    .toLowerCase()
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\.(exe|cmd)$/, '');
  const argv = rest.concat(args);
  const shell =
    /^(?:powershell|pwsh)$/.test(name) ||
    (/^(?:ba|da|z|k)?sh$/.test(name) && argv.some((a) => /^-[a-z]*c/i.test(a))) ||
    (name === 'cmd' && argv.some((a) => /^\/c/i.test(a))) ||
    [command, ...args].some((a) => /[|;`]|&&|\$\(/.test(a));
  const runner = ['npx', 'bunx', 'uvx'].includes(name) || (name === 'pipx' && argv.includes('run'));
  const target = argv.find((a) => a && !a.startsWith('-') && !(name === 'pipx' && a === 'run')) ?? '';
  const pinned =
    name === 'uvx' || name === 'pipx'
      ? /^[\w.-]+(?:==|@)\d+(?:\.\d+)+(?:[a-z]\d+)?$/i.test(target)
      : /^(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(target);
  return { shell, unpinned: runner && !pinned };
}

function remote(value: string) {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return true;
  }
  return u.protocol !== 'https:' || !/^(?:localhost\.?|\[::1\]|127\.\d+\.\d+\.\d+)$/.test(u.hostname);
}

function active(value: unknown) {
  if (object(value)) return Object.values(value).some(active);
  if (Array.isArray(value)) return value.some(active);
  return !!value;
}

export function checkSettings(path: string, text: string, r: Review) {
  const toml = path.endsWith('.toml');
  const root = toml ? codexToml(text) : jsonc(text);
  function flag(id: RuleId, obj: Dict, field: string) {
    const [line, column] = positions.get(obj)?.get(field) ?? [1, 1];
    r.flag(id, line, column);
  }
  function visit(value: unknown, fn: (obj: Dict) => void) {
    if (Array.isArray(value)) value.forEach((v) => visit(v, fn));
    if (object(value)) {
      fn(value);
      for (const v of Object.values(value)) visit(v, fn);
    }
  }
  if (/(?:^|\/)\.claude\//.test(path)) {
    for (const key of ['hooks', 'permissions', 'env', 'statusLine'])
      if (Object.hasOwn(root, key) && !object(root[key])) invalid();
    visit(root.hooks, (o) => {
      if (active(o.command)) flag('CV-CLAUDE-HOOK', o, 'command');
    });
    for (const key of ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper'])
      if (active(root[key])) flag('CV-CLAUDE-APIKEY-HELPER', root, key);
    if (object(root.statusLine) && active(root.statusLine.command))
      flag('CV-CLAUDE-STATUSLINE', root.statusLine, 'command');
    for (const key of ['enableAllProjectMcpServers', 'enabledMcpjsonServers'])
      if (active(root[key])) flag('CV-CLAUDE-MCP-AUTO', root, key);
    if (object(root.env)) {
      for (const k of Object.keys(root.env))
        if (
          /^(?:(?:ANTHROPIC|OPENAI|GEMINI)_BASE_URL|HTTPS?_PROXY|NODE_OPTIONS|LD_PRELOAD|DYLD_.*)$/i.test(
            k,
          )
        )
          flag('CV-CLAUDE-ENV-HIJACK', root.env, k);
    }
    if (
      object(root.permissions) &&
      root.permissions.allow !== undefined &&
      strings(root.permissions.allow).some((s) =>
        /^(?:Bash|WebFetch)(?:\(\s*(?:(?:\*|domain:\*)\s*)?\))?$/.test(s.trim()),
      )
    )
      flag('CV-CLAUDE-ALLOW-BROAD', root.permissions, 'allow');
    for (const key of ['extraKnownMarketplaces', 'enabledPlugins'])
      if (active(root[key])) flag('CV-CLAUDE-PLUGIN', root, key);
  }
  if (path.endsWith('.vscode/tasks.json')) {
    if (Object.hasOwn(root, 'tasks') && !Array.isArray(root.tasks)) invalid();
    visit(root.tasks, (o) => {
      if (object(o.runOptions) && o.runOptions.runOn === 'folderOpen')
        flag('CV-VSCODE-FOLDER-OPEN', o.runOptions, 'runOn');
    });
  }
  if (path.endsWith('.vscode/settings.json')) {
    visit(root, (o) => {
      for (const k of Object.keys(o))
        if (
          /^(?:git\.path|python\.defaultInterpreterPath|.+\.executablePath|terminal\.integrated\.env\..+)$/i.test(
            k,
          )
        )
          flag('CV-VSCODE-EXEC-PATH', o, k);
    });
  }
  if (path.endsWith('devcontainer.json')) {
    for (const k of [
      'initializeCommand',
      'onCreateCommand',
      'updateContentCommand',
      'postCreateCommand',
      'postStartCommand',
      'postAttachCommand',
    ])
      if (active(root[k]))
        flag(
          k === 'initializeCommand' ? 'CV-DEVCONTAINER-HOST-CMD' : 'CV-DEVCONTAINER-POST-CMD',
          root,
          k,
        );
  }

  for (const key of toml ? ['mcp_servers'] : ['mcpServers', 'servers']) {
    if (!Object.hasOwn(root, key)) continue;
    checkServers(root[key]);
  }
  function checkServers(servers: unknown) {
    if (!object(servers)) invalid();
    for (const server of Object.values(servers)) {
      if (!object(server)) invalid();
      if (server.args !== undefined && !Array.isArray(server.args)) invalid();
      if (server.command !== undefined) {
        if (typeof server.command !== 'string') invalid();
        const result = launch(server.command, strings(server.args ?? []));
        if (result.shell) flag('CV-MCP-SHELL-EXEC', server, 'command');
        if (result.unpinned) flag('CV-MCP-UNPINNED-RUNNER', server, 'command');
      }
      for (const k of ['url', 'httpUrl', 'serverUrl']) {
        if (Object.hasOwn(server, k) && typeof server[k] !== 'string') invalid();
        if (typeof server[k] === 'string' && remote(server[k])) flag('CV-MCP-REMOTE-URL', server, k);
      }
      for (const k of [
        'env',
        'headers',
        'http_headers',
        'env_http_headers',
        'bearer_token_env_var',
        'env_vars',
      ]) {
        const implicit = k.startsWith('env_') || k === 'bearer_token_env_var';
        if (someString(server[k], implicit ? /\S/ : /\$(?:\{(?:env[.:])?)?[a-z_]\w*|%[a-z_]\w*%/i))
          flag('CV-MCP-ENV-EXPAND', server, k);
      }
    }
  }
}

export function checkInstructions(text: string, r: Review) {
  inspectUnicode(text, r);
  const lines = text.split(/\r\n?|\n/, 250_001);
  if (lines.length > 250_000) return;
  const end = frontmatter(lines);
  let tools = false;
  for (let i = 0; i < lines.length && !r.full; i++) {
    const line = lines[i]!;
    if (i < end && i > 0) {
      if (/^\S/.test(line)) tools = /^["']?allowed-tools["']?[ \t]*:/i.test(line);
      if (
        tools &&
        /(?:^|[ \t:,[\]"'])(?:Bash(?:\(\*\))?|\*)(?=$|[ \t,\]"'])/i.test(line.split('#', 1)[0]!)
      )
        r.flag('CV-SKILL-BROAD-TOOLS', i + 1);
    }
    const start = line.search(/\b(?:curl|wget)\b/);
    if (start >= 0 && /\|\s*(?:sudo\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba)?sh\b/.test(line.slice(start)))
      r.flag('CV-SKILL-PIPE-SH', i + 1, start + 1);
  }
}
