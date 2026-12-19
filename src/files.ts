import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { Limit } from './config.js';

export const DEFAULTS = { maxFiles: 5000, maxFileBytes: 1_048_576 } as const;
export const FILE_CAP = 16 * 1024 * 1024;

export function decode(bytes: Uint8Array) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

// Refuse links and special files. Bound the actual read even if a file grows.
export function readInput(path: string | null, limit = FILE_CAP) {
  const data: Buffer[] = [];
  let size = 0;
  if (path !== null && !lstatSync(path).isFile()) throw Error('Expected a regular file');
  const fd =
    path === null ? 0 : openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (path !== null) {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw Error('Expected a regular file');
      if (stat.size > limit) throw new Limit('file bytes');
    }
    while (size <= limit) {
      const chunk = Buffer.allocUnsafe(Math.min(65536, limit - size + 1));
      let filled = 0;
      while (filled < chunk.length) {
        const n = readSync(fd, chunk, filled, chunk.length - filled, null);
        if (!n) break;
        filled += n;
      }
      size += filled;
      if (size > limit) throw new Limit('file bytes');
      if (filled) data.push(chunk.subarray(0, filled));
      if (filled < chunk.length) break;
    }
    return decode(Buffer.concat(data, size));
  } finally {
    if (path !== null) closeSync(fd);
  }
}
