import { posix } from 'node:path';
import { invalid, Limit } from './config.js';
import type { Review } from './report.js';

export type GitFile = 'modules' | 'config' | 'attributes' | 'hook';

const executable =
  /^(?:core\.(?:fsmonitor|hookspath|sshcommand|pager|editor|askpass|gitproxy|alternaterefscommand)|filter\..+\.(?:clean|smudge|process)|diff\..+\.(?:textconv|command)|diff\.external|credential(?:\..+)?\.helper|gpg(?:\..+)?\.program|sequence\.editor|merge\..+\.driver|remote\..+\.(?:uploadpack|receivepack))$/;

function* logicalLines(text: string) {
  let buffer = '',
    start = 1,
    n = 0;
  const lines = text.replace(/^\ufeff/, '').split(/\r\n?|\n/, 250_001);
  if (lines.length > 250_000) throw new Limit('line count');
  for (const line of lines) {
    if (line.length + buffer.length > 65_536) throw new Limit('Git line length');
    n++;
    let slashes = 0;
    for (let i = line.length - 1; i >= 0 && line[i] === '\\'; i--) slashes++;
    if (slashes % 2) {
      if (n === lines.length) invalid();
      buffer += line.slice(0, -1);
    } else {
      yield { value: (buffer + line).trim(), line: start };
      buffer = '';
      start = n + 1;
    }
  }
  if (buffer) invalid();
}

function unquote(raw: string) {
  let quoted = false,
    value = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (!quoted && (c === ';' || c === '#')) break;
    if (c === '"') quoted = !quoted;
    else if (c === '\\') {
      const escaped = raw[++i];
      if (!escaped || !'ntb"\\'.includes(escaped)) invalid();
      value += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped === 'b' ? '\b' : escaped;
    } else value += c;
  }
  if (quoted) invalid();
  return value.trim();
}

export function checkGit(kind: GitFile, path: string, text: string, links: Set<string>, r: Review) {
  if (kind === 'hook') {
    r.flag('CV-GIT-HOOK-EXEC');
    return;
  }
  const paths = new Set<string>();
  const base = posix.dirname(path);
  function collision(target: string) {
    if (target.length > 4096) throw new Limit('submodule path');
    const normal = posix.normalize(target.replaceAll('\\', '/')).toLowerCase();
    if (paths.has(normal)) return true;
    paths.add(normal);
    let current = base;
    const parts = normal.split('/');
    if (parts.length > 64) throw new Limit('submodule path depth');
    for (const part of parts) {
      if (part === '.git') return true;
      current = posix.join(current, part);
      if (links.has(current)) return true;
    }
    return false;
  }

  let section = '';
  for (const { value, line } of logicalLines(text)) {
    if (r.full) return;
    if (!value || value.startsWith('#')) continue;
    if (kind === 'attributes') {
      const attrs = value.replace(/^(?:"(?:[^"\\]|\\.)*"|\S+)\s+/, '');
      if (attrs !== value && /(?:^|\s)(?:diff|filter)=[^\s]+/.test(attrs))
        r.flag('CV-GIT-ATTR-DRIVER', line);
      continue;
    }
    if (value.startsWith(';')) continue;
    if (value[0] === '[') {
      if (value.length > 4096) throw new Limit('Git section');
      const h = /^\[([\w.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\]\s*(?:[;#].*)?$/.exec(value) ?? invalid();
      section = h[1]!.toLowerCase() + (h[2] === undefined ? '' : '.' + h[2].toLowerCase());
      continue;
    }
    const m = /^([a-zA-Z][\w.-]*)(?:\s*=\s*(.*)|\s*[#;].*)?$/.exec(value) ?? invalid();
    const key = (section ? section + '.' : '') + m[1]!.toLowerCase();
    if (!section && !key.includes('.')) invalid();
    const v = unquote(m[2] ?? 'true');
    if (kind === 'modules') {
      if (
        /^submodule\..+\.(url|path)$/.test(key) &&
        (/^-|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(v) ||
          (key.endsWith('.path') && (/^(?:[\\/]|[a-z]:)/i.test(v) || collision(v))))
      )
        r.flag('CV-GIT-SUBMODULE-TRAP', line);
    } else if (
      executable.test(key) ||
      (/^protocol\..+\.allow$/.test(key) && v.toLowerCase() === 'always')
    ) {
      r.flag('CV-GIT-CONFIG-EXEC', line);
    } else if (/^include(?:if\..+)?\.path$/.test(key)) r.flag('CV-GIT-CONFIG-INCLUDE', line);
  }
}
