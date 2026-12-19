export type Dict = Record<string, unknown>;
export function object(value: unknown): value is Dict {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export class Limit extends Error {}
export function invalid(): never {
  throw SyntaxError('Invalid or unsupported configuration');
}

type Position = [line: number, column: number];
type Fields = Map<string, Position>;
export const positions = new WeakMap<object, Fields>();

// Replace comments and trailing commas with whitespace. Keep source offsets
// for key locations, then let JSON.parse validate the entire document.
export function jsonc(text: string): Dict {
  const src = text.replace(/^\ufeff/, ' ').replace(/\r\n?/g, '\n');
  const frames: (Fields | undefined)[] = [];
  const objects: Fields[] = [];
  const output: string[] = [];
  let line = 1,
    start = 0,
    pending = -1,
    last = '',
    tokens = 0;
  const token = /"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[ \t\n]+|[^\s"/{}[\],:]+|[\s\S]/gy;
  for (let m; (m = token.exec(src));) {
    if (++tokens > 200_000) throw new Limit('JSON tokens');
    const s = m[0],
      ch = s[0]!;
    if (ch === '/' || /^[ \t\n]/.test(s)) {
      if (s === '/') invalid();
      output.push(' ');
      for (let i = 0; i < s.length; i++)
        if (s[i] === '\n') {
          line++;
          start = m.index + i + 1;
        }
      continue;
    }
    if (ch === '"' && s.length === 1) invalid();
    if (s === '}' || s === ']') {
      if (pending >= 0) output[pending] = ' ';
      frames.pop();
    }
    pending = -1;
    if (s === '{' || s === '[') {
      if (frames.length >= 64) throw new Limit('JSON depth');
      const fields = s === '{' ? new Map<string, Position>() : undefined;
      if (fields) objects.push(fields);
      frames.push(fields);
    } else if (s === ',') {
      if (['{', '[', ',', ':'].includes(last)) invalid();
      pending = output.length;
    } else if (ch === '"' && (last === '{' || last === ',')) {
      const fields = frames.at(-1);
      if (fields) {
        const key: string = JSON.parse(s);
        if (fields.has(key)) invalid();
        fields.set(key, [line, m.index - start + 1]);
      }
    }
    output.push(s);
    last = s;
  }
  const root: unknown = JSON.parse(output.join(''));
  if (!object(root)) invalid();
  let index = 0;
  function bind(value: unknown) {
    if (Array.isArray(value)) value.forEach(bind);
    else if (object(value)) {
      const fields = objects[index++]!;
      positions.set(value, fields);
      for (const key of fields.keys()) bind(value[key]);
    }
  }
  bind(root);
  return root;
}

// A bounded projection for Codex settings. All tables have a null prototype.
// Only strings, booleans, decimal integers, arrays and inline tables are accepted.
export function codexToml(text: string): Dict {
  const src = text.replace(/^\ufeff/, ' ').replace(/\r\n?/g, '\n');
  const token = /[ \t]+|#[^\n]*|\n|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[a-zA-Z0-9_+-]+|[.=[\]{},]/y;
  let at = 0,
    line = 1,
    start = 0,
    s: string = '',
    column = 1,
    count = 0;
  const next = (): string => {
    if (++count > 100_000) throw new Limit('TOML tokens');
    while (at < src.length) {
      token.lastIndex = at;
      const m = token.exec(src) ?? invalid();
      column = at - start + 1;
      at = token.lastIndex;
      if (m[0] === '\n') {
        line++;
        start = at;
      }
      if (!/^[# \t]/.test(m[0])) return (s = m[0]);
    }
    return (s = '');
  };
  const is = (t: string) => s === t;
  function take(t: string) {
    if (s !== t) invalid();
    next();
  }
  function string(t: string): string {
    return t.startsWith("'") ? t.slice(1, -1) : JSON.parse(t);
  }
  function table(): Dict {
    const obj = Object.create(null) as Dict;
    positions.set(obj, new Map());
    return obj;
  }
  function field(root: Dict, section: boolean, depth = 0): Dict {
    let obj = root;
    while (true) {
      if (++depth > 64) throw new Limit('TOML depth');
      const pos: Position = [line, column];
      const name = /^["']/.test(s) ? string(s) : /^[a-zA-Z0-9_-]+$/.test(s) ? s : invalid();
      next();
      const fields = positions.get(obj)!;
      if (s !== '.' && !section) {
        take('=');
        if (fields.has(name)) invalid();
        fields.set(name, pos);
        obj[name] = value(depth);
        return obj;
      }
      if (!fields.has(name)) {
        fields.set(name, pos);
        obj[name] = table();
      }
      const child = obj[name];
      if (!object(child)) invalid();
      if (s !== '.') return child;
      next();
      obj = child;
    }
  }
  function value(depth: number): unknown {
    if (depth > 64) throw new Limit('TOML depth');
    if (s === '[' || s === '{') {
      const array: unknown[] = [],
        map = table();
      const close = s === '[' ? ']' : '}';
      next();
      while (true) {
        while (is('\n')) next();
        if (is(close)) break;
        if (close === ']') array.push(value(depth + 1));
        else field(map, false, depth);
        while (is('\n')) next();
        if (is(close)) break;
        take(',');
      }
      next();
      return close === ']' ? array : map;
    }
    const t = s;
    next();
    if (/^["']/.test(t)) return string(t);
    if (/^(?:true|false|-?\d+)$/.test(t)) return JSON.parse(t);
    return invalid();
  }
  const root = table(),
    declared = new Set<Dict>();
  let current = root;
  next();
  while (s) {
    if (s === '\n') {
      next();
      continue;
    }
    if (s === '[') {
      next();
      current = field(root, true);
      take(']');
      if (declared.has(current)) invalid();
      declared.add(current);
    } else field(current, false);
    if (s && !is('\n')) invalid();
  }
  return root;
}
