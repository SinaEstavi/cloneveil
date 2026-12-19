import { Review, sortFindings, type Finding } from '../report.js';
import { emoji, unified, joiningLetter, mark, virama } from './tables.js';

function has(ranges: readonly number[], cp: number) {
  let lo = 0,
    hi = ranges.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cp < ranges[2 * mid]!) hi = mid;
    else if (cp > ranges[2 * mid + 1]!) lo = mid + 1;
    else return true;
  }
  return false;
}

const tag = (n: number) => n >= 0xe0000 && n <= 0xe007f;
const vs = (n: number) => (n >= 0xfe00 && n <= 0xfe0f) || (n >= 0xe0100 && n <= 0xe01ef);
const hex = (n: number) => 'U+' + n.toString(16).toUpperCase().padStart(4, '0');
const byte = (n: number) => (tag(n) ? n - 0xe0000 : n < 0x10000 ? n - 0xfe00 : n - 0xe0100 + 16);
const invisible =
  /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufe00-\ufe0f\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

function previous(s: string, i: number) {
  if (!i) return -1;
  const n = s.charCodeAt(i - 1);
  return n >= 0xdc00 && n <= 0xdfff && i >= 2 ? s.codePointAt(i - 2)! : n;
}

function joined(s: string, i: number) {
  let left = previous(s, i);
  if (has(virama, left)) return true;
  for (let p = i; has(mark, left) && !vs(left);) {
    p -= left > 0xffff ? 2 : 1;
    left = previous(s, p);
  }
  let right = s.codePointAt(i + 1) ?? -1;
  for (let p = i + 1; has(mark, right) && !vs(right);) {
    p += right > 0xffff ? 2 : 1;
    right = s.codePointAt(p) ?? -1;
  }
  return has(joiningLetter, left) && has(joiningLetter, right);
}

// Preserve only joins inside recognised sequences, never a free-standing ZWJ.
function emojiJoins(s: string) {
  const indices = new Set<number>();
  if (s.includes('\u200d')) {
    for (const match of s.matchAll(/\p{RGI_Emoji_ZWJ_Sequence}/gv)) {
      for (let i = 0; i < match[0].length; i++)
        if (match[0][i] === '\u200d') indices.add(match.index + i);
    }
  }
  return indices;
}

export function frontmatter(lines: string[]) {
  if (!/^\ufeff?---[ \t]*$/.test(lines[0]!)) return 0;
  const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line));
  return end < 0 ? lines.length : end;
}

type Counts = Map<number, number>;
// Include the complete run in diff identity even when two bounded previews match.
const runs = new WeakMap<Finding, string>();

export function inspectUnicode(text: string, review: Review, counts?: Counts) {
  const lines = text.split(/\r\n?|\n/, 250_001);
  if (lines.length > 250_000) {
    review.flag('CV-LIMIT', 1, 1, 'line count');
    return;
  }
  const yaml = frontmatter(lines);
  let fence = '';
  for (let row = 0; row < lines.length && !review.full; row++) {
    const s = lines[row]!;
    const tick = /^\s*(`{3,}|~{3,})/.exec(s)?.[1];
    const code = !!fence || !!tick || row < yaml || /^(?: {4}|\t)/.test(s);
    if (tick && !fence) fence = tick;
    else if (tick?.startsWith(fence)) fence = '';
    const joins = emojiJoins(s);
    const stack: { index: number; code: boolean }[] = [];
    const line = row + 1;
    let delimiter = 0,
      cursor = 0;
    invisible.lastIndex = 0;
    for (let m; !review.full && (m = invisible.exec(s));) {
      const i = m.index,
        cp = m[0].codePointAt(0)!;
      const col = i + 1,
        label = hex(cp);
      const count = (n: number) => counts?.set(n, (counts.get(n) ?? 0) + 1);
      count(cp);
      if (tag(cp) || vs(cp)) {
        const same = tag(cp) ? tag : vs;
        let preview = String.fromCharCode(byte(cp)),
          length = 1;
        let end = invisible.lastIndex;
        const base = previous(s, i);
        while (end < s.length && same(s.codePointAt(end)!)) {
          const next = s.codePointAt(end)!;
          count(next);
          if (++length <= 64) preview += String.fromCharCode(byte(next));
          end += next > 0xffff ? 2 : 1;
          if (base === 0x1f3f4 && length === 6 && next === 0xe007f) break;
        }
        invisible.lastIndex = end;
        const flag = tag(cp) && base === 0x1f3f4 && /^(?:gbeng|gbsct|gbwls)\x7f$/.test(preview);
        const variant =
          length === 1 &&
          (((cp === 0xfe0e || cp === 0xfe0f) && has(emoji, base)) ||
            (cp >= 0xe0100 && has(unified, base)));
        if (flag || variant) review.preserved += length;
        else {
          if (vs(cp)) {
            const decoded = Buffer.from(preview, 'latin1').toString('utf8');
            if (!decoded.includes('\ufffd')) preview = decoded;
          }
          review.flag(
            tag(cp) ? 'CV-UNI-TAG-SMUGGLE' : 'CV-UNI-VS-SMUGGLE',
            line,
            col,
            label + ' × ' + length + ' · ' + preview + (length > 64 ? '…' : ''),
          );
          runs.set(review.findings.at(-1)!, s.slice(i, end));
        }
      } else if (cp >= 0x202a && cp <= 0x202e) {
        review.flag('CV-UNI-BIDI-OVERRIDE', line, col, label);
      } else if (cp >= 0x2066 && cp <= 0x2069) {
        while (cursor < i) {
          if (s[cursor] !== '`') {
            cursor++;
            continue;
          }
          const start = cursor;
          while (s[cursor] === '`') cursor++;
          const length = cursor - start;
          if (!delimiter) delimiter = length;
          else if (length === delimiter) delimiter = 0;
        }
        const inline = delimiter > 0;
        if (cp !== 0x2069) {
          if (stack.length >= 256) {
            review.flag('CV-LIMIT', line, col, 'isolate depth');
            break;
          }
          stack.push({ index: i, code: inline || code });
        } else {
          const start = stack.pop();
          if (!start || start.code || inline || code)
            review.flag(
              'CV-UNI-BIDI-ISOLATE',
              line,
              (start?.index ?? i) + 1,
              hex(s.charCodeAt(start?.index ?? i)),
            );
          else review.preserved += 2;
        }
      } else if (
        cp === 0x061c ||
        cp === 0x200e ||
        cp === 0x200f ||
        (cp === 0xfeff && row === 0 && i === 0) ||
        ((cp === 0x200c || cp === 0x200d) && (joins.has(i) || joined(s, i))) ||
        (cp === 0xad && (!i || i + 1 === s.length || /\s/.test(s[i - 1]! + s[i + 1]!)))
      ) {
        review.preserved++;
      } else review.flag('CV-UNI-ZERO-WIDTH', line, col, label);
    }
    for (const open of stack)
      review.flag('CV-UNI-BIDI-ISOLATE', line, open.index + 1, hex(s.charCodeAt(open.index)));
  }
}

function inventory(text: string, path: string) {
  const review = new Review();
  review.at(path);
  const counts: Counts = new Map();
  inspectUnicode(text, review, counts);
  return { report: review.finish(), counts };
}

export function scanUnicode(text: string, path = '<text>') {
  const review = new Review();
  review.at(path);
  inspectUnicode(text, review);
  return review.finish();
}

export function diffUnicode(before: string, after: string, path = '<after>') {
  const a = inventory(before, path),
    b = inventory(after, path);
  const changes = Array.from(new Set([...a.counts.keys(), ...b.counts.keys()]))
    .sort((x, y) => x - y)
    .map((n) => {
      const old = a.counts.get(n) ?? 0,
        current = b.counts.get(n) ?? 0;
      return {
        codePoint: hex(n),
        added: Math.max(0, current - old),
        removed: Math.max(0, old - current),
        preserved: Math.min(old, current),
      };
    });
  const key = (f: Finding) => f.ruleId + ':' + (runs.get(f) ?? f.message);
  const seen = new Map<string, number>();
  for (const f of a.report.findings) seen.set(key(f), (seen.get(key(f)) ?? 0) + 1);
  const introduced = b.report.findings.filter((f) => {
    const n = seen.get(key(f)) ?? 0;
    if (!n || f.ruleId === 'CV-LIMIT') return true;
    seen.set(key(f), n - 1);
    return false;
  });
  const incomplete = a.report.findings.filter((f) => f.ruleId === 'CV-LIMIT');
  return { ...b.report, changes, introduced, findings: sortFindings([...incomplete, ...introduced]) };
}
