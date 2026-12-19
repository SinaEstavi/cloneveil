import { lstatSync, opendirSync, readlinkSync } from 'node:fs';
import { basename, join, posix, resolve, sep } from 'node:path';
import { checkInstructions, checkSettings } from './agents.js';
import { Limit } from './config.js';
import { DEFAULTS, FILE_CAP, readInput } from './files.js';
import { checkGit, type GitFile } from './git.js';
import { Review } from './report.js';
import { inspectUnicode } from './unicode/engine.js';

const instructions =
  /(?:^|\/)(?:(?:claude(?:\.local)?|agents|skill|gemini)\.md|\.claude\/(?:commands|agents)\/.+\.md|\.cursorrules|\.cursor\/rules\/.+|\.github\/copilot-instructions\.md)$/s;
const settings =
  /(?:^|\/)(?:\.claude\/settings(?:\.local)?\.json|\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/(?:tasks|settings|mcp)\.json|\.gemini\/settings\.json|\.codex\/config\.toml|\.devcontainer(?:\/[^/]+)?\/devcontainer\.json|\.devcontainer\.json)$/;
const sensitive =
  /(?:^|\/)(?:\.(?:claude|codex|cursor|gemini|vscode|devcontainer|github)|[^/]*\.git|skills)(?:\/|$)/;
const directoryLimit = 'symlinked review directory not inspected';

type Kind = GitFile | 'instructions' | 'settings' | 'text';
function classify(path: string, repos: Set<string>): Kind | undefined {
  const dir = posix.dirname(path);
  const name = posix.basename(path);
  const git = (p: string) => p.endsWith('.git') || repos.has(p);
  if (name === '.gitmodules') return 'modules';
  if (name === '.gitattributes') return 'attributes';
  if ((name === 'config' || name === 'config.worktree') && git(dir)) return 'config';
  if (posix.basename(dir) === 'hooks' && git(posix.dirname(dir)) && !name.endsWith('.sample'))
    return 'hook';
  if (settings.test(path)) return 'settings';
  if (instructions.test(path)) return 'instructions';
  return undefined;
}

function inspect(path: string, kind: Kind, read: () => string, links: Set<string>, r: Review) {
  r.at(path);
  try {
    const text = kind === 'hook' ? '' : read();
    if (kind === 'text') inspectUnicode(text, r);
    else if (kind === 'instructions') checkInstructions(text, r);
    else if (kind === 'settings') checkSettings(path.toLowerCase(), text, r);
    else checkGit(kind, path.toLowerCase(), text, links, r);
  } catch (e) {
    if (e instanceof Limit) r.flag('CV-LIMIT', 1, 1, e.message);
    else if (
      e instanceof SyntaxError ||
      (e as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
    )
      r.flag('CV-PARSE-ERROR');
    else throw e;
  }
}

export function scanText(text: string, path = '<text>') {
  const r = new Review();
  inspect(path, classify(path.toLowerCase(), new Set()) ?? 'text', () => text, new Set(), r);
  return r.finish();
}

export function scanMemory(files: Record<string, string>) {
  const r = new Review();
  for (const [path, text] of Object.entries(files)) {
    const kind = classify(path.toLowerCase(), new Set());
    if (kind) inspect(path, kind, () => text, new Set(), r);
  }
  return r.finish();
}

export interface ScanOptions {
  maxFiles?: number;
  maxFileBytes?: number;
}

const fold = (path: string) => path.normalize('NFC').toLowerCase();

// Resolve only against the inventory. A folded link can change the meaning of
// later ".." segments, so also keep the literal branch on an exact miss.
function linkResolver(
  root: string,
  links: Map<string, string>,
  files: Set<string>,
  directories: Map<string, string[]>,
) {
  const folded = Map.groupBy(links.keys(), fold);
  const names = Map.groupBy(links.size ? [...files, ...directories.keys()] : [], fold);
  const base = root.split(sep).join('/');
  const prefix = base.endsWith('/') ? base : base + '/';

  function inventoryName(entry: string) {
    if (files.has(entry) || directories.has(entry)) return entry;
    const matches = names.get(fold(entry));
    return matches?.length === 1 ? matches[0]! : entry;
  }

  return (path: string) => {
    const targets = new Set<string>();
    let escaped = false,
      limited = false,
      ambiguous = false,
      expansions = 0;
    function expand(link: string, rest: string[], valid: boolean, literal = false): void {
      let target = links.get(link)!;
      if (++expansions > 40 || target.length > 4096) {
        limited = true;
        return;
      }
      // A backslash can also be part of an on-disk POSIX filename.
      if (sep === '/' && !literal && target.includes('\\')) {
        expand(link, rest, valid, true);
        if (escaped || limited) return;
      }
      let dir = posix.dirname(link);
      if (dir === '.') dir = '';
      // Strip only the root prefix. Normalizing an absolute target first
      // would collapse symlink/.. before expanding the symlink.
      if (!literal && /^(?:[\\/]|[a-z]:)/i.test(target)) target = target.replaceAll('\\', '/');
      if (target.startsWith('/') || /^[a-z]:/i.test(target)) {
        if (target !== base && !target.startsWith(prefix)) {
          escaped = true;
          return;
        }
        dir = '';
        target = target.slice(prefix.length);
      }
      const parts = target.split(literal ? '/' : /[\\/]/).concat(rest);
      if (parts.length > 512) {
        limited = true;
        return;
      }
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        if (!part || part === '.') continue;
        if (part === '..') {
          if (!dir) {
            escaped = true;
            return;
          }
          dir = posix.dirname(dir);
          if (dir === '.') dir = '';
          continue;
        }
        const entry = dir ? dir + '/' + part : part;
        if (links.has(entry)) return expand(entry, parts.slice(i + 1), valid);
        for (const match of folded.get(fold(entry)) ?? []) {
          ambiguous = true;
          expand(match, parts.slice(i + 1), valid);
          if (escaped || limited) return;
        }
        // Retain the spelling for later exact lookups, even on a folded parent.
        dir = entry;
        if (valid && i + 1 < parts.length && !directories.has(inventoryName(dir))) valid = false;
      }
      const name = inventoryName(dir);
      if (valid && (files.has(name) || directories.has(name))) targets.add(name);
    }
    expand(path, [], true);
    return { targets, escaped, limited, ambiguous };
  };
}

export function scanDir(directory = '.', options: ScanOptions = {}) {
  const { maxFiles, maxFileBytes } = { ...DEFAULTS, ...options };
  if (
    ![maxFiles, maxFileBytes].every((n) => Number.isSafeInteger(n) && n > 0) ||
    maxFileBytes > FILE_CAP ||
    maxFiles > 100_000
  )
    throw RangeError('Invalid scan limits');
  const root = resolve(directory);
  if (!lstatSync(root).isDirectory()) throw Error('Expected a directory, symlinks refused');
  const r = new Review();
  const files = new Set<string>(),
    directories = new Map<string, string[]>(),
    repos = new Set<string>(),
    links = new Map<string, string>();
  if (basename(root).toLowerCase().endsWith('.git')) repos.add('.');
  let inventoryFull = false,
    entries = 0,
    scanned = 0,
    pathBytes = 0;
  function walk(dir: string, depth: number) {
    r.at(dir || '.');
    if (depth > 32) {
      r.flag('CV-LIMIT', 1, 1, 'directory depth');
      return;
    }
    const stream = opendirSync(join(root, dir));
    const names: string[] = [];
    try {
      for (let entry; (entry = stream.readSync());) {
        if (++entries > maxFiles * 2 + 64 || (pathBytes += dir.length + entry.name.length) > 8_388_608) {
          r.flag('CV-LIMIT', 1, 1, 'directory inventory');
          inventoryFull = true;
          return;
        }
        if (entry.name.includes('\ufffd')) {
          r.flag('CV-PARSE-ERROR', 1, 1, 'ambiguous filename');
          continue;
        }
        names.push(entry.name);
      }
    } finally {
      stream.closeSync();
    }
    directories.set(dir, names);
    const lower = new Set(names.map((n) => n.toLowerCase()));
    if (lower.has('head') && (lower.has('objects') || lower.has('refs') || lower.has('config')))
      repos.add(dir.toLowerCase() || '.');
    for (const name of names.sort()) {
      if (inventoryFull || r.full) return;
      const path = dir ? dir + '/' + name : name;
      const abs = join(root, path);
      const stat = lstatSync(abs);
      if (stat.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (files.size + links.size >= maxFiles) {
        r.at(path);
        r.flag('CV-LIMIT', 1, 1, 'file count');
        inventoryFull = true;
        return;
      }
      if (stat.isSymbolicLink()) links.set(path, readlinkSync(abs));
      else if (stat.isFile()) files.add(path);
      else {
        r.at(path);
        r.flag('CV-LIMIT', 1, 1, 'special file');
      }
    }
  }
  walk('', 0);
  const linkPaths = new Set([...links.keys()].map((s) => s.toLowerCase()));
  const resolveLink = linkResolver(root, links, files, directories);
  const active = new Set<string>();
  let bytes = 0,
    aliases = 0,
    stopped = false;

  function inspectFile(path: string, source: string, kind: Kind) {
    if (scanned >= maxFiles) {
      r.at(path);
      r.flag('CV-LIMIT', 1, 1, 'file count');
      stopped = true;
      return;
    }
    scanned++;
    inspect(
      path,
      kind,
      () => {
        const text = readInput(join(root, source), maxFileBytes);
        bytes += Buffer.byteLength(text);
        if (bytes > 64 * 1024 * 1024) throw new Limit('total bytes');
        return text;
      },
      linkPaths,
      r,
    );
    if (bytes > 64 * 1024 * 1024) stopped = true;
  }

  // Classify the visible path, but only open a regular file by its original
  // inventory name. Nested links resolve relative to their physical parent.
  function review(path: string, source: string, depth: number) {
    const lower = path.toLowerCase();
    const kind = directories.has(source) ? undefined : classify(lower, repos);
    const linked = links.has(source);
    const incomplete = kind ? 'symlinked review surface not inspected' : directoryLimit;
    let sources: Iterable<string> = [source];
    if (linked) {
      r.at(path);
      const directory =
        sensitive.test(lower) || (posix.basename(lower) === 'hooks' && repos.has(posix.dirname(lower)));
      const candidate = kind !== undefined || directory;
      const { targets, escaped, limited, ambiguous } = resolveLink(source);
      if (kind === 'hook') r.flag('CV-GIT-HOOK-EXEC');
      if (escaped || limited) {
        const severity = limited || ambiguous || candidate ? 'high' : 'medium';
        r.flag('CV-SYMLINK-ESCAPE', 1, 1, limited ? 'containment unverified' : '', severity);
        if (limited)
          r.flag('CV-LIMIT', 1, 1, candidate ? incomplete : 'symlink cycle or expansion limit');
        return;
      }
      if (!candidate) return;
      if (!targets.size) r.flag('CV-LIMIT', 1, 1, incomplete);
      sources = targets;
    }
    for (const target of sources) {
      if (stopped || r.full) return;
      r.at(path);
      if (files.has(target)) {
        if (kind && !(linked && kind === 'hook')) inspectFile(path, target, kind);
        if (
          linked &&
          !kind &&
          (sensitive.test(posix.basename(lower)) ||
            /(?:^|\/)(?:hooks|\.claude\/(?:commands|agents)|\.cursor\/rules)$/.test(lower))
        )
          r.flag('CV-LIMIT', 1, 1, incomplete);
        continue;
      }
      const children = directories.get(target);
      if (!children || kind || depth > 32 || active.has(target)) {
        r.flag('CV-LIMIT', 1, 1, incomplete);
        continue;
      }
      active.add(target);
      for (const name of children) {
        if (r.full || stopped) break;
        if (++aliases > maxFiles * 2 + 64 || (pathBytes += path.length + name.length) > 8_388_608) {
          r.at(path);
          r.flag('CV-LIMIT', 1, 1, directoryLimit);
          stopped = true;
          break;
        }
        review(path + '/' + name, target ? target + '/' + name : name, depth + 1);
      }
      active.delete(target);
    }
  }
  for (const path of links.keys()) {
    if (r.full || stopped) break;
    review(path, path, path.split('/').length);
  }
  for (const path of files) {
    if (r.full || stopped) break;
    const kind = classify(path.toLowerCase(), repos);
    if (kind) inspectFile(path, path, kind);
  }
  return { ...r.finish(), files: files.size + links.size, scanned, symlinks: links.size };
}
