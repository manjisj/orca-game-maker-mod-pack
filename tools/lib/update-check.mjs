// v3.7 read-only release check (PLAN-r6 section 1). One GET to the fixed GitHub endpoint; nothing is downloaded, written or launched.
// The transport is injectable for tests only (embedded opts); there is no URL override.
import fs from 'node:fs';
import path from 'node:path';
export const RELEASE_API = 'https://api.github.com/repos/manjisj/orca-game-maker-mod-pack/releases/latest';
export const RELEASES_URL = 'https://github.com/manjisj/orca-game-maker-mod-pack/releases';
export const MAX_BODY = 262144;
const NUM = /^(0|[1-9]\d{0,15})$/, ID = /^[0-9A-Za-z-]+$/;
/** Strict SemVer 2.0.0 (length <= 64, numeric identifiers <= 16 digits, no leading zeroes except in build identifiers). */
export function parseVersion(s) {
  if (typeof s !== 'string' || s.length > 64) return null;
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(s);
  if (!m || ![m[1], m[2], m[3]].every((x) => NUM.test(x))) return null;
  const pre = m[4] === undefined ? [] : m[4].split('.');
  if (pre.some((p) => !p || !ID.test(p) || (/^\d+$/.test(p) && !NUM.test(p)))) return null;
  if (m[5] !== undefined && m[5].split('.').some((p) => !p || !ID.test(p))) return null;
  return { nums: [m[1], m[2], m[3]], pre };
}
const cmpNum = (a, b) => (a.length !== b.length ? (a.length < b.length ? -1 : 1) : a < b ? -1 : a > b ? 1 : 0);
/** -1, 0 or 1 by SemVer precedence (build ignored). Both arguments are parseVersion results. */
export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) { const c = cmpNum(a.nums[i], b.nums[i]); if (c) return c; }
  if (!a.pre.length || !b.pre.length) return a.pre.length === b.pre.length ? 0 : a.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    const c = nx && ny ? cmpNum(x, y) : nx ? -1 : ny ? 1 : x < y ? -1 : x > y ? 1 : 0;
    if (c) return c;
  }
  return 0;
}
/** Offer gate: only a published, non-pre-release tag exactly vN.N.N. */
export function classify(current, rel) {
  const cur = parseVersion(current);
  const tag = typeof rel?.tag_name === 'string' ? /^v(\d{1,16}\.\d{1,16}\.\d{1,16})$/.exec(rel.tag_name) : null;
  const latest = tag && parseVersion(tag[1]);
  if (!cur || !latest || rel.draft !== false || rel.prerelease !== false) return { state: 'unknown' };
  const url = typeof rel.html_url === 'string' && rel.html_url.startsWith(RELEASES_URL + '/') && !/[\s"'<>]/.test(rel.html_url) ? rel.html_url : RELEASES_URL;
  const c = compareVersions(latest, cur), v = tag[1];
  if (c === 0) return { state: 'current', latest: v, url };
  if (c < 0) return { state: 'ahead', latest: v, url };
  return { state: cmpNum(latest.nums[0], cur.nums[0]) > 0 ? 'major' : 'available', latest: v, url };
}
/** Standard install: this folder holds the release manifest of exactly this version (a regular file, not a link). Read-only; the caller checks .git first. */
export function isReleasePack(root, version) {
  try {
    const p = path.join(root, 'manifest.json'), st = fs.lstatSync(p);
    if (!st.isFile() || st.size > 65536) return false;
    const m = JSON.parse(fs.readFileSync(p, 'utf8'));
    return typeof version === 'string' && version.length > 0 && m.tool === 'gmmp-v3' && m.version === version && Array.isArray(m.files);
  } catch { return false; }
}
const failed = (reason, extra = {}) => ({ state: 'failed', reason, ...extra });
/** One bounded request. Never throws; every outcome is a state object. */
export async function checkLatest({ current, transport = globalThis.fetch, timeoutMs = 5000, signal } = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  const onAbort = () => ctl.abort();
  if (signal) { if (signal.aborted) ctl.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try {
    let res;
    try { res = await transport(RELEASE_API, { method: 'GET', redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': 'gmmp-v3', Accept: 'application/vnd.github+json' } }); }
    catch { return failed('network'); }
    // early returns read only the headers: cancel the body and abort the request so no connection outlives the call (L review finding 3)
    const bail = (x) => { try { const p = res.body?.cancel?.(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* not a stream */ } ctl.abort(); return x; };
    const hd = (k) => { try { return res.headers?.get?.(k) ?? null; } catch { return null; } };
    const st = res.status;
    if (st === 404) return bail(failed('no-release'));
    if (st === 429 || (st === 403 && hd('x-ratelimit-remaining') === '0')) {
      const r = hd('x-ratelimit-reset');
      return bail(failed('rate-limited', /^\d{1,12}$/.test(r || '') ? { resetAt: Number(r) } : {}));
    }
    if (st !== 200) return bail(failed('bad-response'));
    const chunks = []; let size = 0;
    try {
      for await (const c of res.body ?? []) {
        size += c.length;
        if (size > MAX_BODY) return bail(failed('bad-response'));
        chunks.push(Buffer.from(c));
      }
    } catch { return failed(ctl.signal.aborted && size <= MAX_BODY ? 'network' : 'bad-response'); }
    let rel;
    try { rel = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); } catch { return failed('bad-response'); }
    if (rel === null || typeof rel !== 'object' || Array.isArray(rel) || typeof rel.tag_name !== 'string' || typeof rel.draft !== 'boolean' || typeof rel.prerelease !== 'boolean') return failed('bad-response');
    return classify(current, rel);
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
}
