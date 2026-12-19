import { lstatSync, opendirSync, readlinkSync } from 'node:fs';
import { basename, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { checkInstructions, checkSettings } from './agents.js';
import { Limit } from './config.js';
import { DEFAULTS, FILE_CAP, readInput } from './files.js';
import { checkGit, type GitFile } from './git.js';
import { Review } from './report.js';
import { inspectUnicode } from './unicode/engine.js';

const instructions =
  /(?:^|\/)(?:(?:claude|agents|skill|gemini)\.md|\.cursorrules|\.cursor\/rules\/.+|\.github\/copilot-instructions\.md)$/;
const settings =
  /(?:^|\/)(?:\.claude\/settings(?:\.local)?\.json|\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/(?:tasks|settings|mcp)\.json|\.gemini\/settings\.json|\.codex\/config\.toml|\.devcontainer(?:\/[^/]+)?\/devcontainer\.json|\.devcontainer\.json)$/;
const sensitive = /(?:^|\/)(?:\.(?:claude|codex|cursor|gemini|git)|skills)\//i;

type Kind = GitFile | 'instructions' | 'settings' | 'text';
function classify(path: string, repos: Set<string>): Kind | undefined {
  const dir = posix.dirname(path);
  const name = posix.basename(path);
  const git = (p: string) => p.endsWith('.git') || repos.has(p);
  if (name === '.gitmodules') return 'modules';
  if (name === '.gitattributes') return 'attributes';
  if (name === 'config' && git(dir)) return 'config';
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

// Resolve only against the link inventory. Never ask the OS for a referent.
function checkLink(path: string, root: string, links: Map<string, string>, r: Review) {
  r.at(path);
  const seen = new Set<string>();
  let pending = path.split('/').reverse();
  let dir = '';
  function escape() {
    r.flag('CV-SYMLINK-ESCAPE', 1, 1, '', sensitive.test(path) ? 'high' : 'medium');
  }
  while (pending.length) {
    const segment = pending.pop()!;
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!dir) return escape();
      dir = posix.dirname(dir);
      if (dir === '.') dir = '';
      continue;
    }
    const entry = dir ? dir + '/' + segment : segment;
    const target = links.get(entry);
    if (target === undefined) {
      dir = entry;
      if (!pending.length) return;
      continue;
    }
    if (seen.has(entry) || seen.size >= 40 || target.length > 4096) {
      r.flag('CV-LIMIT', 1, 1, 'symlink cycle or expansion limit');
      return;
    }
    seen.add(entry);
    if (isAbsolute(target)) dir = '';
    const targetPath = isAbsolute(target) ? relative(root, target) : target;
    if (isAbsolute(targetPath)) return escape();
    const parts = targetPath.split(sep);
    pending = pending.concat(parts.reverse());
    if (pending.length > 512) {
      r.flag('CV-LIMIT', 1, 1, 'symlink depth');
      return;
    }
  }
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
  const files: string[] = [],
    repos = new Set<string>(),
    links = new Map<string, string>();
  if (basename(root).toLowerCase().endsWith('.git')) repos.add('.');
  let stopped = false,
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
          stopped = true;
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
    const lower = new Set(names.map((n) => n.toLowerCase()));
    if (lower.has('head') && (lower.has('objects') || lower.has('refs') || lower.has('config')))
      repos.add(dir.toLowerCase() || '.');
    for (const name of names.sort()) {
      if (stopped || r.full) return;
      const path = dir ? dir + '/' + name : name;
      const abs = join(root, path);
      const stat = lstatSync(abs);
      if (stat.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (files.length + links.size >= maxFiles) {
        r.at(path);
        r.flag('CV-LIMIT', 1, 1, 'file count');
        stopped = true;
        return;
      }
      if (stat.isSymbolicLink()) links.set(path, readlinkSync(abs));
      else if (stat.isFile()) files.push(path);
      else {
        r.at(path);
        r.flag('CV-LIMIT', 1, 1, 'special file');
      }
    }
  }
  walk('', 0);
  const targets = new Set([...links.keys()].map((s) => s.toLowerCase()));
  for (const path of links.keys()) {
    if (r.full) break;
    checkLink(path, root, links, r);
    if (classify(path.toLowerCase(), repos) === 'hook') r.flag('CV-GIT-HOOK-EXEC');
  }
  let bytes = 0;
  for (const path of files) {
    if (r.full) break;
    const kind = classify(path.toLowerCase(), repos);
    if (!kind) continue;
    scanned++;
    inspect(
      path,
      kind,
      () => {
        const text = readInput(join(root, path), maxFileBytes);
        bytes += Buffer.byteLength(text);
        if (bytes > 64 * 1024 * 1024) throw new Limit('total bytes');
        return text;
      },
      targets,
      r,
    );
    if (bytes > 64 * 1024 * 1024) break;
  }
  return { ...r.finish(), files: files.length + links.size, scanned, symlinks: links.size };
}
