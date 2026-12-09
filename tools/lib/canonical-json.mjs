// Canonical JSON (SCHEMAS.md 1): UTF-8, keys sorted by code point, no whitespace, integers only, arrays in order.
import crypto from 'node:crypto';

export function canonical(x) {
  if (x === null || typeof x !== 'object') {
    if (typeof x === 'number' && !Number.isInteger(x)) throw new Error('canonical JSON allows integers only');
    return JSON.stringify(x);
  }
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  const keys = Object.keys(x).filter((k) => x[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
}
export const sha256 = (s) => crypto.createHash('sha256').update(s, typeof s === 'string' ? 'utf8' : undefined).digest('hex');
export const sha256Buf = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const hashCanonical = (x) => sha256(canonical(x));
export const eq = (a, b) => canonical(a) === canonical(b);
export const clone = (x) => JSON.parse(JSON.stringify(x));
/** Sort strings by their UTF-8 bytes (lock keys, SCHEMAS.md 1). */
export const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
